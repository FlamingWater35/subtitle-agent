use std::{
    collections::HashMap,
    path::{Path, PathBuf},
    sync::{Arc, Mutex, RwLock},
    time::{SystemTime, UNIX_EPOCH},
};

use serde::{Deserialize, Serialize};

use crate::media_server::ServerInfo;
use crate::rag::RagDb;

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|value| value.as_millis() as i64)
        .unwrap_or_default()
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileRef {
    pub r#ref: String,
    pub name: String,
    pub path: Option<String>,
    pub size: u64,
    pub mime_type: String,
    pub last_modified: i64,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecentProject {
    pub id: String,
    pub name: String,
    pub path: Option<String>,
    pub last_opened_at: i64,
    pub format: String,
    pub duration_ms: f64,
    pub line_count: u32,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ReadTextResult {
    pub text: String,
    pub encoding: String,
    pub had_bom: bool,
    pub warnings: Vec<String>,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveResult {
    pub saved: bool,
    pub path: Option<String>,
    pub name: String,
}

#[derive(Clone, Debug)]
pub struct MediaEntry {
    pub path: PathBuf,
    pub mime: String,
}

#[derive(Default)]
pub struct MediaRegistry {
    pub media: RwLock<HashMap<String, MediaEntry>>,
    pub fonts: RwLock<HashMap<String, PathBuf>>,
}

impl MediaRegistry {
    pub fn insert_media(&self, id: String, path: PathBuf, mime: String) {
        if let Ok(mut media) = self.media.write() {
            media.insert(id, MediaEntry { path, mime });
        }
    }

    pub fn media(&self, id: &str) -> Option<MediaEntry> {
        self.media.read().ok()?.get(id).cloned()
    }

    pub fn insert_font(&self, name: String, path: PathBuf) -> String {
        let safe: String = name
            .chars()
            .map(|c| {
                if c.is_ascii_alphanumeric() || c == '.' || c == '-' || c == '_' {
                    c
                } else {
                    '_'
                }
            })
            .collect();
        let key = format!("{}-{}", uuid::Uuid::new_v4(), safe);
        if let Ok(mut fonts) = self.fonts.write() {
            fonts.insert(key.clone(), path);
        }
        key
    }

    pub fn font(&self, key: &str) -> Option<PathBuf> {
        self.fonts.read().ok()?.get(key).cloned()
    }
}

pub struct AppState {
    pub files: Mutex<HashMap<String, PathBuf>>,
    pub recent: Mutex<Vec<RecentProject>>,
    pub rag: RagDb,
    pub registry: Arc<MediaRegistry>,
    pub server: ServerInfo,
    pub data_dir: PathBuf,
    pub cache_dir: PathBuf,
    pub recent_path: PathBuf,
}

impl AppState {
    pub fn new(
        data_dir: PathBuf,
        registry: Arc<MediaRegistry>,
        server: ServerInfo,
    ) -> anyhow::Result<Self> {
        std::fs::create_dir_all(&data_dir)?;
        std::fs::create_dir_all(data_dir.join("cache"))?;
        std::fs::create_dir_all(data_dir.join("projects"))?;
        let recent_path = data_dir.join("recent.json");
        let cache_dir = data_dir.join("cache");
        let recent: Vec<RecentProject> = std::fs::read_to_string(&recent_path)
            .ok()
            .and_then(|text| serde_json::from_str(&text).ok())
            .unwrap_or_default();
        let rag = RagDb::open(data_dir.join("rag.sqlite"))?;
        Ok(Self {
            files: Mutex::new(HashMap::new()),
            recent: Mutex::new(recent),
            rag,
            registry,
            server,
            data_dir,
            cache_dir,
            recent_path,
        })
    }

    pub fn remember_file(&self, path: &Path) -> anyhow::Result<FileRef> {
        let canonical = std::fs::canonicalize(path)?;
        let metadata = std::fs::metadata(&canonical)?;
        let id = uuid::Uuid::new_v4().to_string();
        self.files
            .lock()
            .map_err(|_| anyhow::anyhow!("File registry is unavailable."))?
            .insert(id.clone(), canonical.clone());
        Ok(FileRef {
            r#ref: id,
            name: canonical
                .file_name()
                .and_then(|name| name.to_str())
                .unwrap_or("Untitled")
                .to_string(),
            path: Some(canonical.to_string_lossy().to_string()),
            size: metadata.len(),
            mime_type: mime_guess::from_path(&canonical)
                .first_or_octet_stream()
                .essence_str()
                .to_string(),
            last_modified: metadata
                .modified()
                .ok()
                .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
                .map(|duration| duration.as_millis() as i64)
                .unwrap_or_default(),
        })
    }

    pub fn path_of(&self, reference: &str) -> anyhow::Result<PathBuf> {
        self.files
            .lock()
            .map_err(|_| anyhow::anyhow!("File registry is unavailable."))?
            .get(reference)
            .cloned()
            .ok_or_else(|| anyhow::anyhow!("This file reference has expired. Pick the file again."))
    }

    pub fn persist_recent(&self) -> anyhow::Result<()> {
        let recent = self
            .recent
            .lock()
            .map_err(|_| anyhow::anyhow!("Recent projects are unavailable."))?;
        std::fs::write(&self.recent_path, serde_json::to_string_pretty(&*recent)?)?;
        Ok(())
    }
}
