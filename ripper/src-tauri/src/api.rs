use anyhow::{anyhow, bail, Result};
use serde::de::DeserializeOwned;
use serde::Deserialize;
use serde_json::{json, Value};
use std::path::Path;
use std::time::Duration;

/// Thin async wrapper over the vhsfamily API. Every call takes the app's
/// bearer token; errors surface the server's `statusMessage` when present.
#[derive(Clone)]
pub struct Api {
    http: reqwest::Client,
    base: String,
    token: String,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UploadInit {
    pub video_id: String,
    pub upload_id: String,
    #[allow(dead_code)]
    pub object_key: String,
    pub part_size: u64,
    pub album_id: String,
}

#[derive(Deserialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct UploadedPart {
    pub part_number: u32,
    pub etag: String,
}

/// Pulls a human-readable message out of a Nitro error response.
async fn error_message(resp: reqwest::Response) -> String {
    let status = resp.status().as_u16();
    let body = resp.text().await.unwrap_or_default();
    if let Ok(v) = serde_json::from_str::<Value>(&body) {
        for key in ["statusMessage", "message"] {
            if let Some(m) = v.get(key).and_then(|m| m.as_str()) {
                return format!("{m} (HTTP {status})");
            }
        }
    }
    format!("HTTP {status}")
}

fn is_inactive_upload(msg: &str) -> bool {
    msg.contains("no longer active") || msg.contains("409")
}

impl Api {
    pub fn new(base: &str, token: &str) -> Self {
        let http = reqwest::Client::builder()
            .user_agent("vhs-ripper/0.1")
            .connect_timeout(Duration::from_secs(15))
            .timeout(Duration::from_secs(600))
            .build()
            .expect("reqwest client");
        Self {
            http,
            base: base.trim_end_matches('/').to_string(),
            token: token.to_string(),
        }
    }

    async fn check(resp: reqwest::Response) -> Result<reqwest::Response> {
        if resp.status().is_success() {
            Ok(resp)
        } else {
            Err(anyhow!(error_message(resp).await))
        }
    }

    /// POST JSON and decode the response.
    pub async fn post<B: serde::Serialize, T: DeserializeOwned>(&self, path: &str, body: &B) -> Result<T> {
        let resp = self
            .http
            .post(format!("{}{}", self.base, path))
            .bearer_auth(&self.token)
            .json(body)
            .send()
            .await?;
        let resp = Self::check(resp).await?;
        Ok(resp.json().await?)
    }

    /// POST without a token (the login-code exchange is the only caller).
    pub async fn post_public<B: serde::Serialize, T: DeserializeOwned>(base: &str, path: &str, body: &B) -> Result<T> {
        let http = reqwest::Client::builder().timeout(Duration::from_secs(30)).build()?;
        let resp = http
            .post(format!("{}{}", base.trim_end_matches('/'), path))
            .json(body)
            .send()
            .await?;
        let resp = Self::check(resp).await?;
        Ok(resp.json().await?)
    }

    /// Validates the stored token and returns the user's profile payload.
    pub async fn me(&self) -> Result<Value> {
        let resp = self
            .http
            .get(format!("{}/api/me", self.base))
            .bearer_auth(&self.token)
            .send()
            .await?;
        let resp = Self::check(resp).await?;
        Ok(resp.json().await?)
    }

    /// Registers the video + opens the R2 multipart upload.
    pub async fn upload_init(
        &self,
        filename: &str,
        title: &str,
        size_bytes: u64,
        album_id: Option<&str>,
        album_name: &str,
        duration_sec: f64,
        width: u32,
        height: u32,
    ) -> Result<UploadInit> {
        let mut body = json!({
            "filename": filename,
            "mimeType": "video/mp4",
            "sizeBytes": size_bytes,
            "title": title,
            "durationSec": duration_sec,
            "source": "vhs_ripper",
        });
        if let Some(id) = album_id {
            body["albumId"] = json!(id);
        } else {
            body["newAlbum"] = json!({ "name": album_name });
        }
        if width > 0 && height > 0 {
            body["width"] = json!(width);
            body["height"] = json!(height);
        }
        self.post("/api/upload/init", &body).await
    }

    /// Sends one raw part; retries transient failures with backoff.
    pub async fn upload_part(&self, video_id: &str, part_number: u32, bytes: Vec<u8>) -> Result<UploadedPart> {
        let url = format!("{}/api/upload/part?videoId={}&partNumber={}", self.base, video_id, part_number);
        let mut delay = Duration::from_secs(1);
        let mut last_err = anyhow!("upload failed");
        for _ in 0..6 {
            let resp = self
                .http
                .put(&url)
                .bearer_auth(&self.token)
                .header("content-length", bytes.len().to_string())
                .body(bytes.clone())
                .send()
                .await;
            match resp {
                Ok(r) if r.status().is_success() => return Ok(r.json().await?),
                Ok(r) => {
                    let msg = error_message(r).await;
                    // A dead upload id must surface immediately so the job can re-init.
                    if is_inactive_upload(&msg) || msg.contains("(HTTP 4") && !msg.contains("(HTTP 429") {
                        bail!(msg);
                    }
                    last_err = anyhow!(msg);
                }
                Err(e) => last_err = e.into(),
            }
            tokio::time::sleep(delay).await;
            delay = (delay * 2).min(Duration::from_secs(30));
        }
        Err(last_err)
    }

    pub async fn upload_complete(&self, video_id: &str, parts: &[(u32, String)]) -> Result<()> {
        let parts: Vec<Value> = parts
            .iter()
            .map(|(n, e)| json!({ "partNumber": n, "etag": e }))
            .collect();
        let _: Value = self.post("/api/upload/complete", &json!({ "videoId": video_id, "parts": parts })).await?;
        Ok(())
    }

    pub async fn upload_abort(&self, video_id: &str) -> Result<()> {
        let _: Value = self
            .post("/api/upload/abort", &json!({ "videoId": video_id }))
            .await
            .or_else(|e| {
                // A 404/409 means the placeholder is already gone — nothing to abort.
                if e.to_string().contains("(HTTP 4") {
                    Ok(Value::Null)
                } else {
                    Err(e)
                }
            })?;
        Ok(())
    }

    /// Uploads the JPEG poster frame extracted after encoding.
    pub async fn upload_poster(&self, video_id: &str, poster: &Path) -> Result<()> {
        let bytes = tokio::fs::read(poster).await?;
        let part = reqwest::multipart::Part::bytes(bytes)
            .file_name("poster.jpg")
            .mime_str("image/jpeg")?;
        let resp = self
            .http
            .post(format!("{}/api/upload/poster?videoId={}", self.base, video_id))
            .bearer_auth(&self.token)
            .multipart(reqwest::multipart::Form::new().part("file", part))
            .send()
            .await?;
        Self::check(resp).await?;
        Ok(())
    }
}
