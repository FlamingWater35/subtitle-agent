use std::{
    fs::OpenOptions,
    io::Write,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};

/// Writes an append-only startup log without pulling in a logging framework.
///
/// Desktop release builds use the Windows subsystem, so a failed setup leaves no
/// console output. This file is the difference between "it closed" and a diagnosis.
pub fn log_path() -> PathBuf {
    if let Ok(path) = std::env::var("SUBTITLE_AGENT_LOG") {
        return PathBuf::from(path);
    }
    if let Ok(dir) = std::env::var("SUBTITLE_AGENT_DATA_DIR") {
        return PathBuf::from(dir).join("logs").join("startup.log");
    }
    let base = std::env::var_os("LOCALAPPDATA")
        .or_else(|| std::env::var_os("XDG_STATE_HOME"))
        .map(PathBuf::from)
        .unwrap_or_else(std::env::temp_dir);
    base.join("SubtitleAgent").join("logs").join("startup.log")
}

pub fn log(message: impl AsRef<str>) {
    let path = log_path();
    if let Some(parent) = path.parent() {
        let _ = std::fs::create_dir_all(parent);
    }
    let Ok(mut file) = OpenOptions::new().create(true).append(true).open(path) else {
        return;
    };
    let millis = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|duration| duration.as_millis())
        .unwrap_or_default();
    let _ = writeln!(file, "[{millis}] {}", message.as_ref());
}

pub fn install_panic_hook() {
    std::panic::set_hook(Box::new(|info| {
        log(format!("panic: {info}"));
    }));
}
