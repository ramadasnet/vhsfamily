use serde::{Deserialize, Serialize};
use std::collections::BTreeMap;
use std::path::PathBuf;

/// What the frontend sees; paths and ids are plain strings over IPC.
#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Profile {
    #[serde(default)]
    pub id: String,
    pub name: String,
    pub email: Option<String>,
    pub family_name: String,
    pub role: String,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Settings {
    pub site_url: String,
    /// "ntsc" (720x480 @ 29.97) or "pal" (720x576 @ 25).
    pub standard: String,
}

impl Default for Settings {
    fn default() -> Self {
        Self {
            site_url: DEFAULT_SITE_URL.into(),
            standard: "ntsc".into(),
        }
    }
}

/// Override with VHS_SITE_URL; the packaged default points at production.
pub const DEFAULT_SITE_URL: &str = "https://vhsfamily.com";

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CaptureDevice {
    /// Display name reported by DirectShow (or the simulated source).
    pub name: String,
    /// "video" | "audio" | "simulated"
    pub kind: String,
    /// Driver profile key used to pick capture flags ("elgato", "easycap", "generic", "simulated").
    pub profile: String,
}

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug)]
#[serde(rename_all = "lowercase")]
pub enum JobStatus {
    Queued,
    Encoding,
    Uploading,
    Done,
    Failed,
    Cancelled,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: String,
    /// Groups the segments of one ripping session into one album.
    pub batch_id: String,
    pub album_name: String,
    /// User id the job was queued under; uploads only run for that account
    /// (empty = created before owner stamping, treated as a wildcard).
    #[serde(default)]
    pub owner: String,
    /// Filled once the album row exists; siblings of the batch reuse it.
    pub album_id: Option<String>,
    pub title: String,
    /// Raw capture the segment is cut from (deleted when the batch completes).
    pub master: PathBuf,
    /// Segment boundaries in seconds inside the master.
    pub start: f64,
    pub end: f64,
    /// Whether the source was interlaced (real captures) and needs deinterlacing.
    pub deinterlace: bool,
    /// Encoded mp4 written under captures/ and uploaded to R2.
    pub file: PathBuf,
    /// Poster frame extracted from the segment.
    pub poster: Option<PathBuf>,
    pub status: JobStatus,
    pub error: Option<String>,
    pub encoded: bool,
    /// Server upload bookkeeping.
    pub video_id: Option<String>,
    pub upload_id: Option<String>,
    pub part_size: u64,
    /// partNumber -> etag of every confirmed part.
    pub parts: BTreeMap<u32, String>,
    pub bytes_done: u64,
    pub size_bytes: u64,
    pub duration_sec: f64,
    pub width: u32,
    pub height: u32,
    pub created_at: i64,
}

/// Slim view of a job pushed to the frontend.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct JobView {
    pub id: String,
    pub album_name: String,
    pub title: String,
    pub status: JobStatus,
    pub error: Option<String>,
    pub progress: f64,
    pub size_bytes: u64,
}

impl From<&Job> for JobView {
    fn from(j: &Job) -> Self {
        let progress = match j.status {
            JobStatus::Queued => 0.0,
            JobStatus::Encoding => 0.05,
            JobStatus::Uploading => {
                if j.size_bytes == 0 {
                    0.1
                } else {
                    0.1 + 0.9 * (j.bytes_done as f64 / j.size_bytes as f64)
                }
            }
            JobStatus::Done => 1.0,
            JobStatus::Failed | JobStatus::Cancelled => 0.0,
        };
        Self {
            id: j.id.clone(),
            album_name: j.album_name.clone(),
            title: j.title.clone(),
            status: j.status,
            error: j.error.clone(),
            progress,
            size_bytes: j.size_bytes,
        }
    }
}

/// Snapshot of everything the UI renders, returned by `app_state`.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct AppStateView {
    pub site_url: String,
    pub standard: String,
    pub me: Option<Profile>,
    pub ffmpeg: String,
    pub capture: Option<CaptureView>,
    pub jobs: Vec<JobView>,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct CaptureView {
    pub device: String,
    pub output: String,
    pub elapsed_sec: f64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProbeResult {
    pub duration_sec: f64,
    pub width: u32,
    pub height: u32,
}

#[derive(Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct SegmentSpec {
    pub title: String,
    pub start: f64,
    pub end: f64,
}
