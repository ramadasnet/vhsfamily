mod api;
mod auth;
mod ffmpeg;
mod model;
mod store;
mod worker;

use api::Api;
use anyhow::{anyhow, Result};
use ffmpeg::Ffmpeg;
use model::{
    AppStateView, CaptureDevice, CaptureView, Job, JobStatus, JobView, ProbeResult, Profile, SegmentSpec,
};
use std::path::PathBuf;
use std::process::Child;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Instant;
use store::Store;
use tauri::menu::{Menu, MenuItem};
use tauri::tray::TrayIconBuilder;
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_deep_link::DeepLinkExt;
use tokio::sync::Notify;
use uuid::Uuid;

/// UI language: Brazilian Portuguese when the OS locale is pt*, else English.
pub fn is_pt() -> bool {
    sys_locale::get_locale()
        .map(|l| l.to_lowercase().starts_with("pt"))
        .unwrap_or(false)
}

/// Central state shared by commands, the capture monitor and the upload worker.
pub struct App {
    pub handle: AppHandle,
    pub store: Mutex<Store>,
    pub token: Mutex<Option<String>>,
    pub capture: Mutex<Option<Capture>>,
    pub ffmpeg: Mutex<Option<Ffmpeg>>,
    pub ffmpeg_downloading: AtomicBool,
    /// Random `state` of the sign-in the user started. The site echoes it in
    /// the deep link, so a vhsfamily:// link from anywhere else can't sign the
    /// app into another account.
    pub pending_login: Mutex<Option<String>>,
    pub queue: Notify,
}

/// An in-flight rip: a monitor thread polls the ffmpeg child and emits
/// `capture-ended` when it exits (graceful `q`, error or kill).
pub struct Capture {
    pub device: String,
    pub audio: Option<String>,
    pub standard: String,
    pub simulated: bool,
    pub output: PathBuf,
    pub elapsed: Arc<Mutex<f64>>,
    pub started: Instant,
    pub child: Arc<Mutex<Child>>,
    /// strict_format dshow flags were requested; one fallback retry is allowed.
    pub strict: bool,
    pub retried: bool,
    pub stderr_tail: std::sync::Arc<std::sync::Mutex<Vec<String>>>,
}

impl App {
    fn api(&self) -> Result<Api> {
        let token = self
            .token
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| anyhow!("Sign in first"))?;
        let base = self.store.lock().unwrap().settings.site_url.clone();
        Ok(Api::new(&base, &token))
    }

    fn ffmpeg(&self) -> Result<Ffmpeg> {
        self.ffmpeg
            .lock()
            .unwrap()
            .clone()
            .ok_or_else(|| anyhow!("ffmpeg is not installed yet"))
    }

    /// Summary shown in the tray tooltip while uploads run.
    fn update_tray_tooltip(&self) {
        let (done, total) = worker::queue_summary(self);
        let tip = if total > 0 && done < total {
            if is_pt() {
                format!("VHS Family - Ripper — enviando {done}/{total} vídeos")
            } else {
                format!("VHS Family - Ripper — uploading {done}/{total} videos")
            }
        } else {
            "VHS Family - Ripper".to_string()
        };
        if let Some(tray) = self.handle.tray_by_id("tray") {
            let _ = tray.set_tooltip(Some(tip));
        }
    }
}

pub fn emit_jobs(app: &App) {
    let jobs: Vec<JobView> = app.store.lock().unwrap().jobs.iter().map(JobView::from).collect();
    let _ = app.handle.emit("jobs-changed", jobs);
}

fn emit_auth(app: &App) {
    let profile = app.store.lock().unwrap().profile.clone();
    let _ = app.handle.emit("auth-changed", profile);
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

#[tauri::command]
fn app_state(app: State<'_, Arc<App>>) -> AppStateView {
    let store = app.store.lock().unwrap();
    let ffmpeg = if app.ffmpeg_downloading.load(Ordering::Relaxed) {
        "downloading"
    } else if app.ffmpeg.lock().unwrap().is_some() {
        "ready"
    } else {
        "missing"
    };
    let capture = app.capture.lock().unwrap().as_ref().map(|c| CaptureView {
        device: c.device.clone(),
        output: c.output.to_string_lossy().to_string(),
        elapsed_sec: *c.elapsed.lock().unwrap(),
    });
    AppStateView {
        site_url: store.settings.site_url.clone(),
        standard: store.settings.standard.clone(),
        me: store.profile.clone(),
        ffmpeg: ffmpeg.into(),
        capture,
        jobs: store.jobs.iter().map(JobView::from).collect(),
    }
}

#[tauri::command]
fn set_site_url(url: String, app: State<'_, Arc<App>>) -> Result<(), String> {
    let url = url.trim().trim_end_matches('/').to_string();
    if !url.starts_with("https://") && !url.starts_with("http://") {
        return Err("Enter a full URL starting with https://".into());
    }
    if let Some(rest) = url.strip_prefix("http://") {
        let host = rest.split(['/', ':', '?']).next().unwrap_or_default();
        if host != "localhost" && host != "127.0.0.1" && host != "[::1]" {
            return Err("Use https:// for remote servers; http:// is only allowed for localhost".into());
        }
    }
    let mut store = app.store.lock().unwrap();
    if store.settings.site_url != url {
        store.settings.site_url = url;
        store.profile = None;
        *app.token.lock().unwrap() = None;
        auth::clear_token(&store.data_dir);
        let _ = store.save_profile();
    }
    store.save_settings().map_err(|e| e.to_string())
}

/// Opens the system browser at /auth/app; the app-token comes back through
/// the vhsfamily:// deep link (or the user pastes the code manually).
#[tauri::command]
fn start_login(app: State<'_, Arc<App>>) -> Result<(), String> {
    let site = app.store.lock().unwrap().settings.site_url.clone();
    let login_state = Uuid::new_v4().simple().to_string();
    *app.pending_login.lock().unwrap() = Some(login_state.clone());
    open::that(format!("{site}/auth/app?state={login_state}")).map_err(|e| e.to_string())
}

#[tauri::command]
async fn submit_login_code(code: String, app: State<'_, Arc<App>>) -> Result<Profile, String> {
    finish_login(&app, code.trim()).await.map_err(|e| e.to_string())
}

#[tauri::command]
fn logout(app: State<'_, Arc<App>>) -> Result<(), String> {
    auth::clear_token(&app.store.lock().unwrap().data_dir);
    *app.token.lock().unwrap() = None;
    {
        let mut store = app.store.lock().unwrap();
        store.profile = None;
        store.save_profile().map_err(|e| e.to_string())?;
    }
    emit_auth(&app);
    Ok(())
}

#[tauri::command]
fn list_devices(app: State<'_, Arc<App>>) -> Result<Vec<CaptureDevice>, String> {
    let ff = app.ffmpeg().map_err(|e| e.to_string())?;
    ffmpeg::list_devices(&ff.ffmpeg).map_err(|e| e.to_string())
}

#[tauri::command]
fn set_standard(standard: String, app: State<'_, Arc<App>>) -> Result<(), String> {
    if standard != "ntsc" && standard != "pal" {
        return Err("standard must be ntsc or pal".into());
    }
    let mut store = app.store.lock().unwrap();
    store.settings.standard = standard;
    store.save_settings().map_err(|e| e.to_string())
}

/// Locates ffmpeg, downloading the essentials build on first run.
#[tauri::command]
async fn ensure_ffmpeg(app: State<'_, Arc<App>>) -> Result<String, String> {
    if app.ffmpeg.lock().unwrap().is_some() {
        return Ok("ready".into());
    }
    if app
        .ffmpeg_downloading
        .compare_exchange(false, true, Ordering::SeqCst, Ordering::SeqCst)
        .is_err()
    {
        return Ok("downloading".into());
    }
    let app2 = app.inner().clone();
    let result = async {
        let dir = app2.store.lock().unwrap().data_dir.clone();
        let app3 = app2.clone();
        let tools = ffmpeg::download(&dir, move |done, total| {
            let _ = app3
                .handle
                .emit("ffmpeg-progress", serde_json::json!({ "done": done, "total": total }));
        })
        .await?;
        *app2.ffmpeg.lock().unwrap() = Some(tools);
        let _ = app2.handle.emit("ffmpeg-status", "ready");
        Ok::<_, anyhow::Error>(())
    }
    .await;
    app.ffmpeg_downloading.store(false, Ordering::SeqCst);
    match result {
        Ok(()) => Ok("ready".into()),
        Err(e) => {
            let _ = app.handle.emit("ffmpeg-status", format!("error:{e}"));
            Err(e.to_string())
        }
    }
}

#[tauri::command]
fn start_capture(
    video: String,
    audio: Option<String>,
    standard: String,
    simulated: bool,
    app: State<'_, Arc<App>>,
) -> Result<CaptureView, String> {
    if app.capture.lock().unwrap().is_some() {
        return Err("A capture is already running".into());
    }
    let ff = app.ffmpeg().map_err(|e| e.to_string())?;
    let dir = app.store.lock().unwrap().captures_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let output = dir.join(format!("tape-{}.mkv", Uuid::new_v4().simple()));
    let audio = audio.filter(|a| !a.is_empty());

    let stderr_tail = std::sync::Arc::new(std::sync::Mutex::new(Vec::<String>::new()));
    let elapsed = Arc::new(Mutex::new(0.0));

    let args = ffmpeg::capture_args(&video, audio.as_deref(), &standard, simulated, true, &output);
    let (mut child, stdout) = ffmpeg::spawn(&ff.ffmpeg, &args).map_err(|e| e.to_string())?;
    if let Some(stderr) = child.stderr.take() {
        ffmpeg::drain_stderr(stderr, stderr_tail.clone());
    }
    spawn_progress_reader(stdout, elapsed.clone(), app.handle.clone());

    *app.capture.lock().unwrap() = Some(Capture {
        device: video.clone(),
        audio,
        standard,
        simulated,
        output: output.clone(),
        elapsed,
        started: Instant::now(),
        child: Arc::new(Mutex::new(child)),
        strict: true,
        retried: false,
        stderr_tail,
    });
    start_monitor(app.inner().clone());
    Ok(CaptureView {
        device: video,
        output: output.to_string_lossy().to_string(),
        elapsed_sec: 0.0,
    })
}

/// Forwards ffmpeg's -progress timestamps to the UI ~once a second.
fn spawn_progress_reader(stdout: std::process::ChildStdout, elapsed: Arc<Mutex<f64>>, handle: AppHandle) {
    std::thread::spawn(move || {
        ffmpeg::read_progress(stdout, |secs| {
            *elapsed.lock().unwrap() = secs;
            let _ = handle.emit("capture-progress", serde_json::json!({ "elapsedSec": secs }));
        });
    });
}

/// Polls the capture child; on a fast strict-mode failure retries once with
/// the device's default format, otherwise emits `capture-ended` and clears
/// the capture slot.
fn start_monitor(app: Arc<App>) {
    std::thread::spawn(move || loop {
        std::thread::sleep(std::time::Duration::from_millis(150));
        let mut slot = app.capture.lock().unwrap();
        let Some(c) = slot.as_mut() else { return };
        let Some(status) = c.child.lock().unwrap().try_wait().ok().flatten() else {
            continue;
        };

        // Device rejected the requested format: retry once letting it choose.
        // Only when the master is still a stub — a real recording that died
        // mid-way (e.g. disk full) must never be truncated by the retry.
        let stub = std::fs::metadata(&c.output).map(|m| m.len() < 1024 * 1024).unwrap_or(true);
        if !status.success() && c.strict && !c.retried && stub {
            c.retried = true;
            c.strict = false;
            if let Ok(ff) = app.ffmpeg() {
                let args = ffmpeg::capture_args(&c.device, c.audio.as_deref(), &c.standard, c.simulated, false, &c.output);
                if let Ok((mut child, stdout)) = ffmpeg::spawn(&ff.ffmpeg, &args) {
                    if let Some(stderr) = child.stderr.take() {
                        ffmpeg::drain_stderr(stderr, c.stderr_tail.clone());
                    }
                    spawn_progress_reader(stdout, c.elapsed.clone(), app.handle.clone());
                    *c.child.lock().unwrap() = child;
                    continue;
                }
            }
        }

        // A capture that broke off (device unplugged, disk full) still holds
        // everything recorded so far: hand it over with the error if it plays.
        // Probing a long tape can take a while, so it runs without the lock but
        // with the slot still filled: no new capture can start meanwhile.
        let output = c.output.clone();
        drop(slot);
        let ok = output.exists()
            && (status.success()
                || app
                    .ffmpeg()
                    .and_then(|ff| ffmpeg::probe(&ff.ffprobe, &output))
                    .is_ok_and(|p| p.duration_sec > 0.0));
        // Empty when `stop_capture` handed this recording over first.
        let Some(c) = app.capture.lock().unwrap().take_if(|c| c.output == output) else {
            return;
        };
        let tail = c.stderr_tail.lock().unwrap().join("\n");
        let _ = app.handle.emit(
            "capture-ended",
            serde_json::json!({
                "ok": ok,
                "output": c.output.to_string_lossy(),
                "simulated": c.simulated,
                "error": if status.success() { String::new() } else { tail },
            }),
        );
        return;
    });
}

/// Sends `q` so ffmpeg closes the mkv cleanly; kills it after a grace period.
#[tauri::command]
async fn stop_capture(app: State<'_, Arc<App>>) -> Result<String, String> {
    use std::io::Write;
    let (child, output) = {
        let slot = app.capture.lock().unwrap();
        let c = slot.as_ref().ok_or("No capture running")?;
        (c.child.clone(), c.output.clone())
    };
    {
        let mut c = child.lock().unwrap();
        if let Some(stdin) = c.stdin.as_mut() {
            let _ = stdin.write_all(b"q");
        }
    }
    for _ in 0..40 {
        if child.lock().unwrap().try_wait().ok().flatten().is_some() {
            break;
        }
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    }
    if child.lock().unwrap().try_wait().ok().flatten().is_none() {
        let _ = child.lock().unwrap().kill();
    }
    // The monitor usually wins the slot cleanup; take whatever is left.
    let output = app
        .capture
        .lock()
        .unwrap()
        .take()
        .map(|c| c.output)
        .unwrap_or(output);
    if output.exists() {
        Ok(output.to_string_lossy().to_string())
    } else {
        Err("Capture produced no file".into())
    }
}

#[tauri::command]
async fn probe(path: String, app: State<'_, Arc<App>>) -> Result<ProbeResult, String> {
    let ff = app.ffmpeg().map_err(|e| e.to_string())?;
    let path = PathBuf::from(path);
    tokio::task::spawn_blocking(move || ffmpeg::probe(&ff.ffprobe, &path))
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| e.to_string())
}

/// Creates one upload job per segment and wakes the worker.
#[tauri::command]
fn queue_segments(
    album_name: String,
    master: String,
    segments: Vec<SegmentSpec>,
    deinterlace: bool,
    app: State<'_, Arc<App>>,
) -> Result<Vec<JobView>, String> {
    let album_name = album_name.trim().to_string();
    if album_name.is_empty() {
        return Err("Give the album a name".into());
    }
    if segments.is_empty() {
        return Err("Add at least one segment".into());
    }
    let master = PathBuf::from(master);
    if !master.exists() {
        return Err("The captured file no longer exists".into());
    }
    for (i, seg) in segments.iter().enumerate() {
        if seg.end <= seg.start {
            return Err(format!("Segment {} ends before it starts", i + 1));
        }
    }
    let owner = {
        let store = app.store.lock().unwrap();
        let Some(p) = store.profile.clone() else {
            return Err("Sign in first".into());
        };
        p.id
    };
    let dir = app.store.lock().unwrap().captures_dir();
    let batch_id = Uuid::new_v4().simple().to_string();
    let now = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap()
        .as_secs() as i64;

    let mut created = Vec::new();
    {
        let mut store = app.store.lock().unwrap();
        for (i, seg) in segments.iter().enumerate() {
            let id = Uuid::new_v4().simple().to_string();
            store.jobs.push(Job {
                id: id.clone(),
                batch_id: batch_id.clone(),
                album_name: album_name.clone(),
                owner: owner.clone(),
                album_id: None,
                title: if seg.title.trim().is_empty() {
                    format!("Video {}", i + 1)
                } else {
                    seg.title.trim().to_string()
                },
                master: master.clone(),
                start: seg.start,
                end: seg.end,
                deinterlace,
                file: dir.join(format!("seg-{id}.mp4")),
                poster: None,
                status: JobStatus::Queued,
                error: None,
                encoded: false,
                video_id: None,
                upload_id: None,
                part_size: 0,
                parts: Default::default(),
                bytes_done: 0,
                size_bytes: 0,
                duration_sec: seg.end - seg.start,
                width: 0,
                height: 0,
                created_at: now,
            });
            created.push(JobView::from(store.jobs.last().unwrap()));
        }
        store.save_jobs().map_err(|e| e.to_string())?;
    }
    app.queue.notify_one();
    emit_jobs(&app);
    Ok(created)
}

#[tauri::command]
fn retry_job(id: String, app: State<'_, Arc<App>>) -> Result<(), String> {
    {
        let mut store = app.store.lock().unwrap();
        // Retrying adopts the job into the currently signed-in account.
        let owner = store.profile.as_ref().map(|p| p.id.clone());
        let Some(job) = store.jobs.iter_mut().find(|j| j.id == id) else {
            return Err("Job not found".into());
        };
        job.status = if job.encoded { JobStatus::Uploading } else { JobStatus::Queued };
        job.error = None;
        if let Some(o) = owner {
            if job.owner != o {
                // Adopting a job queued under another account: its video,
                // album and upload ids belong to the old family, so drop
                // them and let the job re-initialize under the new one.
                job.owner = o;
                job.album_id = None;
                job.video_id = None;
                job.upload_id = None;
                job.parts.clear();
                job.bytes_done = 0;
            }
        }
        store.save_jobs().map_err(|e| e.to_string())?;
    }
    app.queue.notify_one();
    emit_jobs(&app);
    Ok(())
}

/// Cancels a job: tells the server to drop the upload and deletes local files.
#[tauri::command]
async fn cancel_job(id: String, app: State<'_, Arc<App>>) -> Result<(), String> {
    let (video_id, file) = {
        let mut store = app.store.lock().unwrap();
        let Some(job) = store.jobs.iter_mut().find(|j| j.id == id) else {
            return Err("Job not found".into());
        };
        job.status = JobStatus::Cancelled;
        let snapshot = (job.video_id.clone(), job.file.clone());
        // Free the master when no sibling still needs it for encoding.
        let batch = job.batch_id.clone();
        let master = job.master.clone();
        let needed = store
            .jobs
            .iter()
            .any(|j| j.batch_id == batch && !j.encoded && j.status != JobStatus::Cancelled);
        if !needed {
            let _ = std::fs::remove_file(master);
        }
        let _ = store.save_jobs();
        snapshot
    };
    let app2 = app.inner().clone();
    if let Some(video_id) = video_id {
        tauri::async_runtime::spawn(async move {
            if let Ok(api) = app2.api() {
                let _ = api.upload_abort(&video_id).await;
            }
        });
    }
    let _ = std::fs::remove_file(file);
    emit_jobs(&app);
    Ok(())
}

#[tauri::command]
fn clear_finished(app: State<'_, Arc<App>>) -> Result<(), String> {
    let mut store = app.store.lock().unwrap();
    // A batch's album id only lives on job rows; before dropping finished
    // rows, hand it to a surviving same-owner sibling so a later retry
    // still lands in the tape's album instead of creating a new one.
    let carriers: Vec<(String, String, String)> = store
        .jobs
        .iter()
        .filter(|j| matches!(j.status, JobStatus::Done | JobStatus::Cancelled))
        .filter_map(|j| j.album_id.clone().map(|a| (j.batch_id.clone(), j.owner.clone(), a)))
        .collect();
    for (batch, owner, album) in carriers {
        for j in store.jobs.iter_mut().filter(|j| {
            j.batch_id == batch
                && j.owner == owner
                && j.album_id.is_none()
                && !matches!(j.status, JobStatus::Done | JobStatus::Cancelled)
        }) {
            j.album_id = Some(album.clone());
        }
    }
    store
        .jobs
        .retain(|j| !matches!(j.status, JobStatus::Done | JobStatus::Cancelled));
    store.save_jobs().map_err(|e| e.to_string())?;
    drop(store);
    emit_jobs(&app);
    Ok(())
}

#[tauri::command]
fn hide_window(app: State<'_, Arc<App>>) {
    if let Some(w) = app.handle.get_webview_window("main") {
        let _ = w.hide();
    }
}

/// Exchanges a login code for a token and stores it.
async fn finish_login(app: &App, code: &str) -> Result<Profile> {
    let site = app.store.lock().unwrap().settings.site_url.clone();
    let (token, profile) = auth::exchange_code(&site, code).await?;
    auth::save_token(&app.store.lock().unwrap().data_dir, &token)?;
    *app.token.lock().unwrap() = Some(token);
    {
        let mut store = app.store.lock().unwrap();
        store.profile = Some(profile.clone());
        store.save_profile()?;
    }
    emit_auth(app);
    Ok(profile)
}

/// Validates a token found in the credential store at boot.
async fn restore_session(app: Arc<App>) {
    let Some(token) = auth::load_token(&app.store.lock().unwrap().data_dir) else {
        return;
    };
    *app.token.lock().unwrap() = Some(token.clone());
    let base = app.store.lock().unwrap().settings.site_url.clone();
    match Api::new(&base, &token).me().await {
        Ok(me) => {
            let profile = Profile {
                id: me["user"]["id"].as_str().unwrap_or_default().to_string(),
                name: me["user"]["name"].as_str().unwrap_or("User").to_string(),
                email: me["user"]["email"].as_str().map(String::from),
                family_name: me["family"]["name"].as_str().unwrap_or("Family").to_string(),
                role: me["user"]["role"].as_str().unwrap_or("member").to_string(),
            };
            let mut store = app.store.lock().unwrap();
            store.profile = Some(profile);
            let _ = store.save_profile();
            drop(store);
            emit_auth(&app);
        }
        Err(e) => {
            if e.to_string().contains("(HTTP 401") {
                auth::clear_token(&app.store.lock().unwrap().data_dir);
                *app.token.lock().unwrap() = None;
                let mut store = app.store.lock().unwrap();
                store.profile = None;
                let _ = store.save_profile();
                drop(store);
                emit_auth(&app);
            }
            // Network errors keep the saved profile; the app stays signed in.
        }
    }
}

// ---------------------------------------------------------------------------
// App wiring: tray, deep link, single instance, window close-to-tray
// ---------------------------------------------------------------------------

/// Reads the code and state out of `vhsfamily://auth?code=…&state=…`.
fn parse_auth_url(raw: &str) -> Option<(String, String)> {
    let url = tauri::Url::parse(raw).ok().filter(|u| u.scheme() == "vhsfamily")?;
    let param = |name: &str| url.query_pairs().find(|(k, v)| k == name && !v.is_empty()).map(|(_, v)| v.into_owned());
    Some((param("code")?, param("state")?))
}

/// Feeds a sign-in URL (from deep link or forwarded argv) into the token
/// exchange, if it answers the sign-in the user started here.
fn handle_auth_url(app: &AppHandle, raw: &str) {
    let Some((code, login_state)) = parse_auth_url(raw) else {
        return;
    };
    let Some(state) = app.try_state::<Arc<App>>() else {
        return;
    };
    let state = state.inner().clone();
    if state.pending_login.lock().unwrap().take_if(|pending| *pending == login_state).is_none() {
        return;
    }
    tauri::async_runtime::spawn(async move {
        if let Err(e) = finish_login(&state, &code).await {
            let _ = state.handle.emit("auth-error", e.to_string());
        }
    });
}

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(w) = app.get_webview_window("main") {
                let _ = w.show();
                let _ = w.set_focus();
            }
            // A second instance carries the deep-link URL in its argv.
            for arg in args {
                handle_auth_url(app, &arg);
            }
        }))
        .plugin(tauri_plugin_deep_link::init())
        .plugin(tauri_plugin_notification::init())
        .invoke_handler(tauri::generate_handler![
            app_state,
            set_site_url,
            start_login,
            submit_login_code,
            logout,
            list_devices,
            set_standard,
            ensure_ffmpeg,
            start_capture,
            stop_capture,
            probe,
            queue_segments,
            retry_job,
            cancel_job,
            clear_finished,
            hide_window,
        ])
        .setup(|app| {
            let data_dir = app.path().app_data_dir()?;
            std::fs::create_dir_all(&data_dir)?;
            let state = Arc::new(App {
                handle: app.handle().clone(),
                store: Mutex::new(Store::load(data_dir.clone())),
                token: Mutex::new(auth::load_token(&data_dir)),
                capture: Mutex::new(None),
                ffmpeg: Mutex::new(ffmpeg::locate(&data_dir)),
                ffmpeg_downloading: AtomicBool::new(false),
                pending_login: Mutex::new(None),
                queue: Notify::new(),
            });
            app.manage(state.clone());

            // Resolve ffmpeg in the background so the UI can react.
            {
                let state = state.clone();
                std::thread::spawn(move || {
                    if state.ffmpeg.lock().unwrap().is_none() {
                        let dir = state.store.lock().unwrap().data_dir.clone();
                        if let Some(tools) = ffmpeg::locate(&dir) {
                            *state.ffmpeg.lock().unwrap() = Some(tools);
                            let _ = state.handle.emit("ffmpeg-status", "ready");
                        }
                    }
                });
            }

            worker::spawn_worker(state.clone());
            tauri::async_runtime::spawn(restore_session(state.clone()));

            // Deep link: vhsfamily://auth?code=... completes the login.
            {
                let handle = app.handle().clone();
                app.deep_link().on_open_url(move |event| {
                    for url in event.urls() {
                        handle_auth_url(&handle, url.as_str());
                    }
                });
                #[cfg(debug_assertions)]
                let _ = app.deep_link().register_all();
            }

            // Tray: Show / Quit. Closing the window hides to the tray while a
            // capture or upload is running, exits otherwise.
            let (show_label, quit_label) = if is_pt() {
                ("Mostrar VHS Family - Ripper", "Sair")
            } else {
                ("Show VHS Family - Ripper", "Quit")
            };
            let show = MenuItem::with_id(app, "show", show_label, true, None::<&str>)?;
            let quit = MenuItem::with_id(app, "quit", quit_label, true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show, &quit])?;
            TrayIconBuilder::with_id("tray")
                .icon(app.default_window_icon().unwrap().clone())
                .menu(&menu)
                .tooltip("VHS Family - Ripper")
                .on_menu_event(|app, event| match event.id().as_ref() {
                    "show" => {
                        if let Some(w) = app.get_webview_window("main") {
                            let _ = w.show();
                            let _ = w.set_focus();
                        }
                    }
                    "quit" => app.exit(0),
                    _ => {}
                })
                .build(app)?;

            if let Some(window) = app.get_webview_window("main") {
                let handle = app.handle().clone();
                window.on_window_event(move |event| {
                    if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                        api.prevent_close();
                        let busy = {
                            let state = handle.state::<Arc<App>>();
                            let s = state.store.lock().unwrap();
                            // Only jobs this account can actually run keep
                            // the app alive; foreign jobs wait for their owner.
                            let me = s.profile.as_ref().map(|p| p.id.clone());
                            let active_jobs = s.jobs.iter().any(|j| worker::is_runnable(j, me.as_ref()));
                            active_jobs || state.capture.lock().unwrap().is_some()
                        };
                        let win = handle.get_webview_window("main").unwrap();
                        if busy {
                            let _ = win.hide();
                            use tauri_plugin_notification::NotificationExt;
                            let body = if is_pt() {
                                "Continuo trabalhando em segundo plano. Estou na bandeja."
                            } else {
                                "Still working in the background. Find me in the tray."
                            };
                            let _ = handle
                                .notification()
                                .builder()
                                .title("VHS Family - Ripper")
                                .body(body)
                                .show();
                        } else {
                            handle.exit(0);
                        }
                    }
                });
            }
            Ok(())
        })
        .run(tauri::generate_context!())
        .expect("error while running VHS Ripper");
}

#[cfg(test)]
mod tests {
    use super::parse_auth_url;

    #[test]
    fn auth_links_need_a_code_and_the_state() {
        assert_eq!(parse_auth_url("vhsfamily://auth?code=a%2Bb&state=s1"), Some(("a+b".into(), "s1".into())));
        assert_eq!(parse_auth_url("vhsfamily://auth?code=a"), None);
        assert_eq!(parse_auth_url("vhsfamily://auth?state=s1"), None);
        assert_eq!(parse_auth_url("https://vhsfamily.com/auth?code=a&state=s1"), None);
    }
}
