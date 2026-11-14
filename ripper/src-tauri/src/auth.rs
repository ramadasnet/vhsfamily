use crate::model::Profile;
use anyhow::Result;
use serde::Deserialize;
use std::path::{Path, PathBuf};

/// The bearer token is already a sealed (encrypted) blob issued by the server,
/// so it lives in a plain file next to the other app state.
fn token_path(data_dir: &Path) -> PathBuf {
    data_dir.join("app-token")
}

pub fn load_token(data_dir: &Path) -> Option<String> {
    std::fs::read_to_string(token_path(data_dir))
        .ok()
        .map(|t| t.trim().to_string())
        .filter(|t| !t.is_empty())
}

pub fn save_token(data_dir: &Path, token: &str) -> Result<()> {
    std::fs::write(token_path(data_dir), token)?;
    Ok(())
}

pub fn clear_token(data_dir: &Path) {
    let _ = std::fs::remove_file(token_path(data_dir));
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct AppTokenResponse {
    token: String,
    user: UserInfo,
    family: FamilyInfo,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct UserInfo {
    id: String,
    name: String,
    email: Option<String>,
    role: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FamilyInfo {
    name: String,
}

/// Trades the one-time code from the vhsfamily:// deep link for a token.
pub async fn exchange_code(site_url: &str, code: &str) -> Result<(String, Profile)> {
    let resp: AppTokenResponse =
        crate::api::Api::post_public(site_url, "/api/auth/app/token", &serde_json::json!({ "code": code })).await?;
    let profile = Profile {
        id: resp.user.id,
        name: resp.user.name,
        email: resp.user.email,
        family_name: resp.family.name,
        role: resp.user.role,
    };
    Ok((resp.token, profile))
}
