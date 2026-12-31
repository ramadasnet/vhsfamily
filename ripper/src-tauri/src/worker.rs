use crate::ffmpeg;
use crate::model::{Job, JobStatus, JobView};
use crate::{emit_jobs, App};
use anyhow::{anyhow, bail, Result};
use std::io::{Read, Seek, SeekFrom};
use std::sync::Arc;
use std::time::Duration;
use tauri::Emitter;

/// A job the worker can run under this account: an active status and an
/// owner matching `me` (empty owner is a legacy wildcard). Foreign jobs
/// wait for their original owner instead of crossing into another family.
pub fn is_runnable(j: &Job, me: Option<&String>) -> bool {
    matches!(j.status, JobStatus::Queued | JobStatus::Encoding | JobStatus::Uploading)
        && (j.owner.is_empty() || Some(&j.owner) == me)
}

/// Background queue: one task processes jobs sequentially so parts arrive in
/// order and resuming after a restart only needs the persisted etags.
pub fn spawn_worker(app: Arc<App>) {
    tauri::async_runtime::spawn(async move {
        loop {
            let next = {
                let s = app.store.lock().unwrap();
                let me = s.profile.as_ref().map(|p| p.id.clone());
                s.jobs
                    .iter()
                    .find(|j| is_runnable(j, me.as_ref()))
                    .map(|j| j.id.clone())
            };
            match next {
                Some(id) => {
                    if let Err(e) = process_job(&app, &id).await {
                        fail_job(&app, &id, &e.to_string());
                        if is_auth_error(&e) {
                            let _ = app.handle.emit("auth-expired", ());
                        }
                    }
                    emit_jobs(&app);
                }
                None => {
                    let _ = tokio::time::timeout(Duration::from_secs(30), app.queue.notified()).await;
                }
            }
        }
    });
}

fn is_auth_error(e: &anyhow::Error) -> bool {
    let msg = e.to_string();
    msg.contains("(HTTP 401") || msg.contains("Invalid or expired app token")
}

fn fail_job(app: &App, id: &str, msg: &str) {
    let mut store = app.store.lock().unwrap();
    if let Some(j) = store.jobs.iter_mut().find(|j| j.id == id) {
        if j.status != JobStatus::Cancelled {
            j.status = JobStatus::Failed;
            j.error = Some(msg.to_string());
        }
    }
    let _ = store.save_jobs();
}

/// True when the job was cancelled from the UI between steps.
fn is_cancelled(app: &App, id: &str) -> bool {
    app.store
        .lock()
        .unwrap()
        .jobs
        .iter()
        .find(|j| j.id == id)
        .map(|j| j.status == JobStatus::Cancelled)
        .unwrap_or(true)
}

/// Mutates a job and persists it. The job may have been removed mid-flight
/// (cancel + clear finished), so a missing job yields None instead of
/// panicking while holding the store mutex.
fn update_job<R>(app: &App, id: &str, f: impl FnOnce(&mut Job) -> R) -> Option<R> {
    let mut store = app.store.lock().unwrap();
    let job = store.jobs.iter_mut().find(|j| j.id == id)?;
    let out = f(job);
    let _ = store.save_jobs();
    Some(out)
}

async fn process_job(app: &Arc<App>, id: &str) -> Result<()> {
    // ------------------------------------------------------------------
    // Step 1: cut the segment out of the master capture (skippable on resume).
    // ------------------------------------------------------------------
    let encoded = {
        let s = app.store.lock().unwrap();
        s.jobs.iter().find(|j| j.id == id).map(|j| j.encoded).unwrap_or(true)
    };
    if !encoded {
        update_job(app, id, |j| j.status = JobStatus::Encoding);
        emit_jobs(app);
        encode_segment(app, id).await?;
        if is_cancelled(app, id) {
            return Ok(());
        }
    }

    // ------------------------------------------------------------------
    // Step 2: register the video and push all missing parts.
    // ------------------------------------------------------------------
    update_job(app, id, |j| {
        if j.status != JobStatus::Cancelled {
            j.status = JobStatus::Uploading;
        }
    });
    emit_jobs(app);
    upload(app, id).await?;
    if is_cancelled(app, id) {
        return Ok(());
    }

    // ------------------------------------------------------------------
    // Step 3: poster, cleanup, done.
    // ------------------------------------------------------------------
    let Some((poster, file)) = update_job(app, id, |j| (j.poster.clone(), j.file.clone())) else {
        return Ok(());
    };
    if let (Some(video_id), Some(p)) = (video_id(app, id), poster.clone()) {
        let api = app.api()?;
        if p.exists() {
            api.upload_poster(&video_id, &p).await.ok(); // posters are best-effort
        }
    }
    let _ = std::fs::remove_file(&file);
    if let Some(p) = poster {
        let _ = std::fs::remove_file(p);
    }
    update_job(app, id, |j| j.status = JobStatus::Done);
    emit_jobs(app);
    cleanup_master_if_batch_done(app, id);
    maybe_notify_batch_done(app, id);
    Ok(())
}

fn video_id(app: &App, id: &str) -> Option<String> {
    app.store
        .lock()
        .unwrap()
        .jobs
        .iter()
        .find(|j| j.id == id)
        .and_then(|j| j.video_id.clone())
}

/// Whether an encoded clip has the length that was asked for. Only frame and
/// container rounding is allowed (0.1 s, up to 1 s on long clips): a wrong
/// "no" keeps the master on disk, a wrong "yes" loses the tape.
pub(crate) fn is_whole(expected_sec: f64, actual_sec: f64) -> bool {
    actual_sec > 0.0 && expected_sec - actual_sec <= (expected_sec * 0.05).clamp(0.1, 1.0)
}

/// Cuts + re-encodes one segment; runs ffmpeg on a blocking thread.
async fn encode_segment(app: &Arc<App>, id: &str) -> Result<()> {
    let (master, start, end, deinterlace, out, poster_out) = {
        let s = app.store.lock().unwrap();
        let Some(j) = s.jobs.iter().find(|j| j.id == id) else {
            return Ok(());
        };
        (j.master.clone(), j.start, j.end, j.deinterlace, j.file.clone(), j.poster.clone().unwrap_or_else(|| j.file.with_extension("jpg")))
    };
    if !master.exists() {
        bail!("Master capture was deleted before this segment could be encoded");
    }
    if is_cancelled(app, id) {
        return Ok(());
    }

    let ff = app.ffmpeg()?;
    let ff2 = ff.clone();
    let app2 = app.clone();
    let id2 = id.to_string();
    let out2 = out.clone();
    tokio::task::spawn_blocking(move || {
        let args = ffmpeg::segment_args(&master, start, end, deinterlace, &out2);
        let (mut child, stdout) = ffmpeg::spawn(&ff2.ffmpeg, &args)?;
        if let Some(stderr) = child.stderr.take() {
            ffmpeg::drain_stderr(stderr, std::sync::Arc::new(std::sync::Mutex::new(Vec::new())));
        }
        ffmpeg::read_progress(stdout, move |secs| {
            let frac = (secs / (end - start).max(0.1)).min(0.99);
            let _ = app2.handle.emit(
                "job-progress",
                serde_json::json!({ "id": id2, "status": "encoding", "progress": 0.05 + 0.05 * frac }),
            );
        });
        let status = child.wait()?;
        if !status.success() {
            bail!("ffmpeg exited with {status} while cutting the segment");
        }
        Ok::<_, anyhow::Error>(())
    })
    .await??;

    // The master is deleted below, so the clip must be readable and whole first.
    let meta = std::fs::metadata(&out)?;
    let probed = ffmpeg::probe(&ff.ffprobe, &out)?;
    if !is_whole(end - start, probed.duration_sec) {
        bail!("The clip came out too short; the recording was kept, try again");
    }
    update_job(app, id, |j| {
        j.encoded = true;
        j.size_bytes = meta.len();
        j.poster = Some(poster_out.clone());
        j.duration_sec = probed.duration_sec;
        j.width = probed.width;
        j.height = probed.height;
    });
    emit_jobs(app);

    // Free the big master file as soon as no queued job still needs it.
    let all_encoded = {
        let s = app.store.lock().unwrap();
        let batch = s.jobs.iter().find(|j| j.id == id).map(|j| j.batch_id.clone());
        s.jobs
            .iter()
            .filter(|j| Some(j.batch_id.clone()) == batch && j.status != JobStatus::Cancelled)
            .all(|j| j.encoded)
    };
    if all_encoded {
        if let Some(master) = update_job(app, id, |j| j.master.clone()) {
            let _ = std::fs::remove_file(master);
        }
    }

    ffmpeg::poster(&ff.ffmpeg, &out, &poster_out).await.ok();
    Ok(())
}

/// Pushes every missing part, then completes the multipart upload.
/// Resumable: confirmed (partNumber -> etag) pairs survive restarts.
async fn upload(app: &Arc<App>, id: &str) -> Result<()> {
    let api = app.api()?;

    // Ensure the server upload exists (re-init once if it was aborted remotely).
    let mut reinitialized = false;
    loop {
        let needs_init = {
            let s = app.store.lock().unwrap();
            s.jobs.iter().find(|j| j.id == id).map(|j| j.video_id.is_none()).unwrap_or(true)
        };
        if needs_init {
            let init = do_init(app, id, &api).await?;
            update_job(app, id, |j| {
                j.video_id = Some(init.video_id.clone());
                j.upload_id = Some(init.upload_id.clone());
                j.part_size = init.part_size.max(5 * 1024 * 1024);
            });
        }

        match push_parts(app, id, &api).await {
            Ok(()) => break,
            Err(e) if e.to_string().contains("no longer active") && !reinitialized => {
                reinitialized = true;
                update_job(app, id, |j| {
                    j.video_id = None;
                    j.upload_id = None;
                    j.parts.clear();
                    j.bytes_done = 0;
                });
            }
            Err(e) => return Err(e),
        }
    }

    let Some((video_id, parts)) = update_job(app, id, |j| {
        (
            j.video_id.clone().unwrap_or_default(),
            j.parts.iter().map(|(n, e)| (*n, e.clone())).collect::<Vec<_>>(),
        )
    }) else {
        return Ok(());
    };
    api.upload_complete(&video_id, &parts).await?;
    Ok(())
}

/// POST /api/upload/init for one job. The album comes from the job's own
/// album_id or any same-owner batch-mate's — so segments adopted into the
/// account later still land in the tape's album — and the resolved id is
/// persisted so following siblings reuse it.
async fn do_init(app: &Arc<App>, id: &str, api: &crate::api::Api) -> Result<crate::api::UploadInit> {
    let (album_id, album_name, title, size, dur, w, h, filename) = {
        let s = app.store.lock().unwrap();
        let Some(j) = s.jobs.iter().find(|j| j.id == id) else {
            bail!("job was removed");
        };
        let album_id = j.album_id.clone().or_else(|| {
            s.jobs
                .iter()
                .find(|k| k.batch_id == j.batch_id && k.owner == j.owner && k.album_id.is_some())
                .and_then(|k| k.album_id.clone())
        });
        (
            album_id,
            j.album_name.clone(),
            j.title.clone(),
            j.size_bytes,
            j.duration_sec,
            j.width,
            j.height,
            j.file.file_name().unwrap_or_default().to_string_lossy().to_string(),
        )
    };
    let init = api
        .upload_init(&filename, &title, size, album_id.as_deref(), &album_name, dur, w, h)
        .await?;
    update_job(app, id, |j| j.album_id = Some(init.album_id.clone()));
    Ok(init)
}

async fn push_parts(app: &Arc<App>, id: &str, api: &crate::api::Api) -> Result<()> {
    let (video_id, file, part_size, size_bytes) = {
        let s = app.store.lock().unwrap();
        let Some(j) = s.jobs.iter().find(|j| j.id == id) else {
            return Ok(());
        };
        (
            j.video_id.clone().ok_or_else(|| anyhow!("missing video id"))?,
            j.file.clone(),
            j.part_size.max(5 * 1024 * 1024),
            j.size_bytes,
        )
    };
    let total_parts = size_bytes.div_ceil(part_size) as u32;
    if total_parts == 0 {
        bail!("empty segment file");
    }
    let mut f = std::fs::File::open(&file)?;

    for part_number in 1..=total_parts {
        if is_cancelled(app, id) {
            return Ok(());
        }
        if app
            .store
            .lock()
            .unwrap()
            .jobs
            .iter()
            .find(|j| j.id == id)
            .map(|j| j.parts.contains_key(&part_number))
            .unwrap_or(true)
        {
            continue;
        }

        f.seek(SeekFrom::Start((part_number as u64 - 1) * part_size))?;
        let want = std::cmp::min(part_size, size_bytes - (part_number as u64 - 1) * part_size) as usize;
        let mut buf = vec![0u8; want];
        f.read_exact(&mut buf)?;

        let part = api.upload_part(&video_id, part_number, buf).await?;
        if part.part_number != part_number {
            bail!("server returned mismatched part number");
        }
        let view = update_job(app, id, |j| {
            j.parts.insert(part.part_number, part.etag.clone());
            j.bytes_done = j
                .parts
                .keys()
                .map(|n| std::cmp::min(part_size, size_bytes - (*n as u64 - 1) * part_size))
                .sum();
            JobView::from(&*j)
        });
        if let Some(view) = view {
            let _ = app.handle.emit("job-progress", &view);
        }
        app.update_tray_tooltip();
    }
    Ok(())
}

/// Deletes the master capture once no batch job still needs it — i.e. every
/// sibling is either encoded or cancelled. A failed-but-unencoded job keeps
/// the master so a retry can still cut it.
fn cleanup_master_if_batch_done(app: &Arc<App>, id: &str) {
    let s = app.store.lock().unwrap();
    let Some(job) = s.jobs.iter().find(|j| j.id == id) else { return };
    let batch = job.batch_id.clone();
    let master = job.master.clone();
    let needed = s
        .jobs
        .iter()
        .any(|j| j.batch_id == batch && !j.encoded && j.status != JobStatus::Cancelled);
    if !needed {
        let _ = std::fs::remove_file(master);
    }
}

/// Desktop notification once the completed job's batch fully finishes.
fn maybe_notify_batch_done(app: &Arc<App>, id: &str) {
    use tauri_plugin_notification::NotificationExt;
    let album = {
        let s = app.store.lock().unwrap();
        let Some(job) = s.jobs.iter().find(|j| j.id == id) else { return };
        let batch = &job.batch_id;
        let done_count = s
            .jobs
            .iter()
            .filter(|j| &j.batch_id == batch && j.status == JobStatus::Done)
            .count();
        let all_resolved = s
            .jobs
            .iter()
            .filter(|j| &j.batch_id == batch)
            .all(|j| matches!(j.status, JobStatus::Done | JobStatus::Cancelled | JobStatus::Failed));
        (all_resolved && done_count > 0).then(|| job.album_name.clone())
    };
    if let Some(album) = album {
        let body = if crate::is_pt() {
            format!("O álbum \"{album}\" terminou de ser enviado.")
        } else {
            format!("Album \"{album}\" finished uploading.")
        };
        let _ = app
            .handle
            .notification()
            .builder()
            .title("VHS Family - Ripper")
            .body(body)
            .show();
    }
}

/// Total bytes uploaded so far across active jobs, for the tray tooltip.
pub fn queue_summary(app: &App) -> (usize, usize) {
    let s = app.store.lock().unwrap();
    let done = s.jobs.iter().filter(|j| j.status == JobStatus::Done).count();
    let total = s.jobs.iter().filter(|j| j.status != JobStatus::Cancelled).count();
    (done, total)
}

#[cfg(test)]
mod tests {
    use super::is_whole;

    #[test]
    fn short_clips_do_not_release_the_master() {
        assert!(is_whole(3600.0, 3599.2));
        assert!(is_whole(1.0, 0.95));
        assert!(!is_whole(3600.0, 3598.0));
        assert!(!is_whole(3600.0, 1800.0));
        assert!(!is_whole(2.0, 1.5));
        assert!(!is_whole(1.0, 0.0));
    }
}
