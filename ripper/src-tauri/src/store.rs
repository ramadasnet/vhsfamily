use crate::model::{Job, Settings};
use anyhow::Result;
use std::fs;
use std::path::{Path, PathBuf};

/// Small JSON file persistence under the app data dir. Writes are atomic
/// (tmp + rename) so a crash mid-save never corrupts the queue.
pub struct Store {
    pub data_dir: PathBuf,
    pub settings: Settings,
    pub profile: Option<crate::model::Profile>,
    pub jobs: Vec<Job>,
}

fn read_json<T: serde::de::DeserializeOwned>(path: &Path) -> Option<T> {
    let text = fs::read_to_string(path).ok()?;
    serde_json::from_str(&text).ok()
}

fn write_json<T: serde::Serialize>(path: &Path, value: &T) -> Result<()> {
    let tmp = path.with_extension("tmp");
    fs::write(&tmp, serde_json::to_string_pretty(value)?)?;
    fs::rename(&tmp, path)?;
    Ok(())
}

impl Store {
    pub fn load(data_dir: PathBuf) -> Self {
        Self {
            settings: read_json(&data_dir.join("settings.json")).unwrap_or_default(),
            profile: read_json(&data_dir.join("profile.json")),
            jobs: read_json(&data_dir.join("jobs.json")).unwrap_or_default(),
            data_dir,
        }
    }

    pub fn save_settings(&self) -> Result<()> {
        write_json(&self.data_dir.join("settings.json"), &self.settings)
    }

    pub fn save_profile(&self) -> Result<()> {
        let path = self.data_dir.join("profile.json");
        match &self.profile {
            Some(p) => write_json(&path, p),
            None => {
                let _ = fs::remove_file(path);
                Ok(())
            }
        }
    }

    pub fn save_jobs(&self) -> Result<()> {
        write_json(&self.data_dir.join("jobs.json"), &self.jobs)
    }

    pub fn captures_dir(&self) -> PathBuf {
        self.data_dir.join("captures")
    }
}
