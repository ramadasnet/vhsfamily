use crate::model::{CaptureDevice, ProbeResult};
use anyhow::{anyhow, bail, Context, Result};
use sha2::{Digest, Sha256};
use std::io::{BufRead, BufReader};
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};

/// ffmpeg is resolved from (in order): VHS_FFMPEG env var, the app-data bin
/// dir (where the on-demand download lands), the directory of the running
/// executable, and PATH. Same rules apply to ffprobe.
#[derive(Clone, Debug)]
pub struct Ffmpeg {
    pub ffmpeg: PathBuf,
    pub ffprobe: PathBuf,
}

fn from_env() -> Option<PathBuf> {
    std::env::var_os("VHS_FFMPEG").map(PathBuf::from).filter(|p| p.is_file())
}

fn tool_next_to(binary: &Path, name: &str) -> PathBuf {
    binary
        .parent()
        .unwrap_or_else(|| Path::new("."))
        .join(if cfg!(windows) { format!("{name}.exe") } else { name.to_string() })
}

fn on_path(name: &str) -> Option<PathBuf> {
    Command::new(name)
        .arg("-version")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .ok()
        .filter(|s| s.success())
        .map(|_| PathBuf::from(name))
}

pub fn locate(data_dir: &Path) -> Option<Ffmpeg> {
    let ffmpeg = from_env()
        .or_else(|| {
            let local = data_dir.join("bin").join(exe("ffmpeg"));
            local.is_file().then_some(local)
        })
        .or_else(|| {
            let side = std::env::current_exe().ok()?.parent()?.join(exe("ffmpeg"));
            side.is_file().then_some(side)
        })
        .or_else(|| on_path("ffmpeg"))?;

    let ffprobe = [
        tool_next_to(&ffmpeg, "ffprobe"),
        data_dir.join("bin").join(exe("ffprobe")),
    ]
    .into_iter()
    .find(|p| p.is_file())
    .or_else(|| on_path("ffprobe"))?;

    Some(Ffmpeg { ffmpeg, ffprobe })
}

fn exe(name: &str) -> String {
    if cfg!(windows) {
        format!("{name}.exe")
    } else {
        name.to_string()
    }
}

/// Pinned build: the app runs these binaries, so only this exact archive is
/// accepted. Update both constants together.
const FFMPEG_ZIP_URL: &str = "https://github.com/GyanD/codexffmpeg/releases/download/9.1/ffmpeg-9.1-essentials_build.zip";
const FFMPEG_ZIP_SHA256: &str = "b9bbbb3acece000cbeec994f856649354e52c773807841e78908374b24d658fd";

/// Downloads, verifies and unpacks ffmpeg + ffprobe into `<data_dir>/bin`.
/// `progress` receives (downloaded_bytes, total_bytes | None).
pub async fn download(data_dir: &Path, progress: impl Fn(u64, Option<u64>) + Send) -> Result<Ffmpeg> {
    let bin = data_dir.join("bin");
    tokio::fs::create_dir_all(&bin).await?;
    let zip_path = data_dir.join("ffmpeg-download.zip");

    let client = reqwest::Client::new();
    let resp = client.get(FFMPEG_ZIP_URL).send().await?.error_for_status()?;
    let total = resp.content_length();
    let mut downloaded = 0u64;
    let mut file = tokio::fs::File::create(&zip_path).await?;
    let mut stream = resp.bytes_stream();
    let mut hash = Sha256::new();
    use futures::StreamExt;
    use tokio::io::AsyncWriteExt;
    while let Some(chunk) = stream.next().await {
        let chunk = chunk?;
        file.write_all(&chunk).await?;
        hash.update(&chunk);
        downloaded += chunk.len() as u64;
        progress(downloaded, total);
    }
    file.flush().await?;
    drop(file);
    let hash: String = hash.finalize().iter().map(|b| format!("{b:02x}")).collect();
    if hash != FFMPEG_ZIP_SHA256 {
        let _ = tokio::fs::remove_file(&zip_path).await;
        bail!("The ffmpeg download is damaged or was changed. Try again");
    }

    let zip_path2 = zip_path.clone();
    let bin2 = bin.clone();
    tokio::task::spawn_blocking(move || extract_bins(&zip_path2, &bin2)).await??;
    let _ = tokio::fs::remove_file(&zip_path).await;

    let tools = locate(data_dir).ok_or_else(|| anyhow!("ffmpeg download did not produce a runnable binary"))?;
    // Sanity check the binary actually runs before trusting it.
    let ok = Command::new(&tools.ffmpeg)
        .arg("-version")
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .map(|s| s.success())
        .unwrap_or(false);
    if !ok {
        bail!("Downloaded ffmpeg failed to start");
    }
    Ok(tools)
}

fn extract_bins(zip_path: &Path, bin: &Path) -> Result<()> {
    let file = std::fs::File::open(zip_path)?;
    let mut archive = zip::ZipArchive::new(file)?;
    for i in 0..archive.len() {
        let mut entry = archive.by_index(i)?;
        let Some(name) = entry.enclosed_name().map(|p| p.to_path_buf()) else {
            continue;
        };
        let leaf = name.file_name().and_then(|n| n.to_str()).unwrap_or_default();
        if leaf != "ffmpeg.exe" && leaf != "ffprobe.exe" {
            continue;
        }
        // Rename once complete: `locate` trusts any file with the final name.
        let part = bin.join(format!("{leaf}.part"));
        let mut out = std::fs::File::create(&part)?;
        std::io::copy(&mut entry, &mut out)?;
        out.sync_all()?;
        drop(out);
        std::fs::rename(&part, bin.join(leaf))?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Device enumeration (DirectShow)
// ---------------------------------------------------------------------------

/// The demo source lets the whole pipeline be exercised without hardware.
pub const SIMULATED_DEVICE: &str = "Demo tape (simulated)";

/// Parses `ffmpeg -list_devices true -f dshow -i dummy` output into
/// capture device names grouped by kind.
pub fn list_devices(ffmpeg: &Path) -> Result<Vec<CaptureDevice>> {
    let output = Command::new(ffmpeg)
        .args(["-hide_banner", "-list_devices", "true", "-f", "dshow", "-i", "dummy"])
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .output()
        .context("failed to run ffmpeg -list_devices")?;

    let stderr = String::from_utf8_lossy(&output.stderr);
    let mut devices = Vec::new();
    let mut lines = stderr.lines().peekable();
    while let Some(line) = lines.next() {
        let Some(name) = quoted(line) else { continue };
        let kind = if line.contains("(video)") {
            "video"
        } else if line.contains("(audio)") {
            "audio"
        } else {
            continue; // "(none)" placeholder groups
        };
        devices.push(CaptureDevice {
            profile: profile_for(&name).into(),
            name,
            kind: kind.into(),
        });
    }

    devices.push(CaptureDevice {
        name: SIMULATED_DEVICE.into(),
        kind: "simulated".into(),
        profile: "simulated".into(),
    });
    Ok(devices)
}

fn quoted(line: &str) -> Option<String> {
    let start = line.find('"')?;
    let end = line[start + 1..].find('"')? + start + 1;
    Some(line[start + 1..end].to_string())
}

/// Known USB capture dongles get a name so device-specific flags live in one place.
fn profile_for(name: &str) -> &'static str {
    let n = name.to_lowercase();
    if n.contains("elgato") {
        "elgato"
    } else if n.contains("easycap") || n.contains("stk1160") || n.contains("syntek") || n.contains("em28") || n.contains("empia") {
        "easycap"
    } else if n.contains("vidbox") || n.contains("hauppauge") || n.contains("roxio") || n.contains("startech") {
        "vidbox"
    } else {
        "generic"
    }
}

// ---------------------------------------------------------------------------
// Capture
// ---------------------------------------------------------------------------

fn base_args() -> Vec<String> {
    vec!["-hide_banner".into(), "-y".into(), "-progress".into(), "pipe:1".into()]
}

/// Builds the capture command. `standard` is "ntsc" or "pal".
pub fn capture_args(
    video: &str,
    audio: Option<&str>,
    standard: &str,
    simulated: bool,
    strict_format: bool,
    out: &Path,
) -> Vec<String> {
    let mut args = base_args();
    let (size, rate) = if standard == "pal" { ("720x576", "25") } else { ("720x480", "30000/1001") };
    if simulated {
        args.extend([
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            format!("testsrc2=size={size}:rate={rate}"),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "sine=frequency=432:sample_rate=44100".into(),
        ]);
    } else {
        args.extend(["-f".into(), "dshow".into()]);
        if strict_format {
            args.extend(["-video_size".into(), size.into(), "-framerate".into(), rate.into()]);
        }
        // Args go straight to ffmpeg's argv (no shell): the device spec must
        // not carry literal quotes.
        let input = match audio {
            Some(a) if !a.is_empty() => format!("video={video}:audio={a}"),
            _ => format!("video={video}"),
        };
        args.extend(["-i".into(), input]);
    }
    // Crash-safe mkv master; the h264 encode is cheap enough to run inline.
    args.extend([
        "-c:v".into(),
        "libx264".into(),
        "-preset".into(),
        "veryfast".into(),
        "-crf".into(),
        "18".into(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-c:a".into(),
        "aac".into(),
        "-b:a".into(),
        "160k".into(),
        out.to_string_lossy().to_string(),
    ]);
    args
}

/// Spawns ffmpeg with progress on stdout and stderr captured to `err` (bounded).
/// Returns the child plus a receiver that yields the last stderr lines on exit.
pub fn spawn(ffmpeg: &Path, args: &[String]) -> Result<(Child, std::process::ChildStdout)> {
    let mut cmd = Command::new(ffmpeg);
    cmd.args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());
    let mut child = cmd.spawn().context("failed to spawn ffmpeg")?;
    let stdout = child.stdout.take().unwrap();
    Ok((child, stdout))
}

/// Reads `key=value` progress lines from ffmpeg's stdout; returns the latest
/// `out_time` in seconds whenever it changes. Blocking — run on a thread.
pub fn read_progress(stdout: std::process::ChildStdout, mut on_time: impl FnMut(f64)) {
    for line in BufReader::new(stdout).lines() {
        let Ok(line) = line else { break };
        if let Some(v) = line.strip_prefix("out_time_us=").or_else(|| line.strip_prefix("out_time_ms=")) {
            if let Ok(us) = v.trim().parse::<f64>() {
                on_time(us / 1_000_000.0);
            }
        }
    }
}

/// Collects the tail of an ffmpeg stderr stream (for error reporting).
pub fn drain_stderr(stderr: std::process::ChildStderr, sink: std::sync::Arc<std::sync::Mutex<Vec<String>>>) {
    std::thread::spawn(move || {
        for line in BufReader::new(stderr).lines().map_while(Result::ok) {
            let mut guard = sink.lock().unwrap();
            guard.push(line);
            if guard.len() > 80 {
                guard.remove(0);
            }
        }
    });
}

// ---------------------------------------------------------------------------
// Probing, splitting, posters
// ---------------------------------------------------------------------------

pub fn probe(ffprobe: &Path, path: &Path) -> Result<ProbeResult> {
    let out = Command::new(ffprobe)
        .args([
            "-v",
            "error",
            "-select_streams",
            "v:0",
            "-show_entries",
            "stream=width,height:format=duration",
            "-of",
            "json",
            path.to_string_lossy().as_ref(),
        ])
        .output()
        .context("ffprobe failed to start")?;
    if !out.status.success() {
        bail!("ffprobe: {}", String::from_utf8_lossy(&out.stderr).trim());
    }
    let json: serde_json::Value = serde_json::from_slice(&out.stdout)?;
    let duration = json["format"]["duration"]
        .as_str()
        .and_then(|s| s.parse::<f64>().ok())
        .or_else(|| last_timestamp(ffprobe, path))
        .unwrap_or(0.0);
    let stream = &json["streams"][0];
    Ok(ProbeResult {
        duration_sec: duration,
        width: stream["width"].as_u64().unwrap_or(0) as u32,
        height: stream["height"].as_u64().unwrap_or(0) as u32,
    })
}

/// A capture that was killed has no duration in its header, so read it from
/// the packets instead. Slow on long tapes: only a fallback.
fn last_timestamp(ffprobe: &Path, path: &Path) -> Option<f64> {
    let out = Command::new(ffprobe)
        .args(["-v", "quiet", "-select_streams", "v:0", "-show_entries", "packet=pts_time", "-of", "csv=p=0"])
        .arg(path)
        .output()
        .ok()?;
    String::from_utf8_lossy(&out.stdout)
        .lines()
        .filter_map(|line| line.trim_end_matches(',').parse::<f64>().ok())
        .reduce(f64::max)
}

/// ffmpeg args that cut [start, end) out of master and re-encode to mp4.
/// Input seeking is frame-accurate when re-encoding, so cuts stay exact while
/// remaining fast (decode starts at the previous keyframe only).
pub fn segment_args(master: &Path, start: f64, end: f64, deinterlace: bool, out: &Path) -> Vec<String> {
    let mut args = base_args();
    args.extend([
        "-ss".into(),
        format!("{start:.3}"),
        "-i".into(),
        master.to_string_lossy().to_string(),
        "-to".into(),
        format!("{:.3}", end - start),
        "-c:v".into(),
        "libx264".into(),
        "-preset".into(),
        "medium".into(),
        "-crf".into(),
        "19".into(),
        "-pix_fmt".into(),
        "yuv420p".into(),
        "-c:a".into(),
        "aac".into(),
        "-b:a".into(),
        "160k".into(),
        "-movflags".into(),
        "+faststart".into(),
    ]);
    if deinterlace {
        args.extend(["-vf".into(), "bwdif".into()]);
    }
    args.push(out.to_string_lossy().to_string());
    args
}

/// Extracts a single JPEG frame ~20% into the segment for the album grid.
pub async fn poster(ffmpeg: &Path, input: &Path, out: &Path) -> Result<()> {
    let status = tokio::process::Command::new(ffmpeg)
        .args([
            "-hide_banner",
            "-y",
            "-ss",
            "0.5",
            "-i",
            &input.to_string_lossy(),
            "-frames:v",
            "1",
            "-vf",
            "scale=640:-2",
            "-q:v",
            "4",
            &out.to_string_lossy(),
        ])
        .stdout(Stdio::null())
        .stderr(Stdio::null())
        .status()
        .await?;
    if !status.success() {
        bail!("poster extraction failed");
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("vhs-ripper-{name}-{}", uuid::Uuid::new_v4().simple()));
        std::fs::create_dir_all(&dir).unwrap();
        dir
    }

    #[test]
    fn extracts_only_the_tools_into_bin() {
        use std::io::Write;
        let dir = temp_dir("extract");
        let zip_path = dir.join("tools.zip");
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&zip_path).unwrap());
        for name in ["build/bin/ffmpeg.exe", "build/bin/ffprobe.exe", "build/bin/ffplay.exe", "../../ffmpeg.exe"] {
            zip.start_file(name, zip::write::SimpleFileOptions::default()).unwrap();
            zip.write_all(name.as_bytes()).unwrap();
        }
        zip.finish().unwrap();

        let bin = dir.join("bin");
        std::fs::create_dir_all(&bin).unwrap();
        extract_bins(&zip_path, &bin).unwrap();

        let mut names: Vec<_> = std::fs::read_dir(&bin).unwrap().map(|e| e.unwrap().file_name()).collect();
        names.sort();
        assert_eq!(names, ["ffmpeg.exe", "ffprobe.exe"]);
        assert_eq!(std::fs::read_to_string(bin.join("ffmpeg.exe")).unwrap(), "build/bin/ffmpeg.exe");
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// Needs ffmpeg on PATH (or VHS_FFMPEG): `cargo test -- --ignored`.
    #[test]
    #[ignore]
    fn a_killed_capture_can_still_be_probed_and_cut() {
        let dir = temp_dir("killed");
        let tools = locate(&dir).expect("ffmpeg");
        let master = dir.join("tape.mkv");
        let mut args = capture_args(SIMULATED_DEVICE, None, "ntsc", true, true, &master);
        args.insert(0, "-re".into());
        let (mut child, _stdout) = spawn(&tools.ffmpeg, &args).unwrap();
        std::thread::sleep(std::time::Duration::from_secs(12));
        child.kill().unwrap();
        child.wait().unwrap();

        let tape = probe(&tools.ffprobe, &master).unwrap();
        assert!(tape.duration_sec > 3.0, "{tape:?}");
        let clip = dir.join("clip.mp4");
        for (start, end) in [(1.0, 3.0), (0.5, 1.0), (0.0, tape.duration_sec), (2.0, tape.duration_sec)] {
            let args = segment_args(&master, start, end, true, &clip);
            assert!(Command::new(&tools.ffmpeg).args(&args).output().unwrap().status.success());
            let clip = probe(&tools.ffprobe, &clip).unwrap();
            assert!(crate::worker::is_whole(end - start, clip.duration_sec), "{start}-{end}: {clip:?}");
            assert!(clip.duration_sec < end - start + 0.2, "{start}-{end}: {clip:?}");
        }
        std::fs::remove_dir_all(dir).unwrap();
    }

    /// Downloads the real 120 MB archive; only meaningful on Windows.
    #[cfg(windows)]
    #[tokio::test]
    #[ignore]
    async fn pinned_ffmpeg_downloads_and_runs() {
        let dir = temp_dir("download");
        let tools = download(&dir, |_, _| {}).await.unwrap();
        assert!(tools.ffmpeg.starts_with(dir.join("bin")));
        assert!(!dir.join("ffmpeg-download.zip").exists());
        std::fs::remove_dir_all(dir).unwrap();
    }
}
