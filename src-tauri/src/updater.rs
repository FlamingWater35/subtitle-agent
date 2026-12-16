//! Runtime support and release-page opening for the in-app updater.

use serde::Serialize;
use tauri::AppHandle;

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppUpdateSupport {
    pub current_version: String,
    pub can_self_update: bool,
    pub portable: bool,
    pub platform: String,
}

fn platform_name() -> &'static str {
    #[cfg(target_os = "windows")]
    {
        "windows"
    }
    #[cfg(target_os = "linux")]
    {
        "linux"
    }
    #[cfg(target_os = "macos")]
    {
        "macos"
    }
    #[cfg(not(any(target_os = "windows", target_os = "linux", target_os = "macos")))]
    {
        "desktop"
    }
}

fn self_update_supported(platform: &str, portable: bool, appimage: bool, debug: bool) -> bool {
    if debug || portable {
        return false;
    }
    platform == "windows" || (platform == "linux" && appimage)
}

#[tauri::command]
pub fn app_update_support(app: AppHandle) -> AppUpdateSupport {
    let portable = std::env::var("SUBTITLE_AGENT_PORTABLE")
        .map(|value| value == "1")
        .unwrap_or(false);
    let appimage = std::env::var_os("APPIMAGE").is_some();
    let platform = platform_name();
    let can_self_update =
        self_update_supported(platform, portable, appimage, cfg!(debug_assertions));
    AppUpdateSupport {
        current_version: app.package_info().version.to_string(),
        can_self_update,
        portable,
        platform: platform.to_string(),
    }
}

#[tauri::command]
pub fn open_release_page(app: AppHandle, url: String) -> Result<(), String> {
    const RELEASE_PREFIX: &str = "https://github.com/FlamingWater35/subtitle-agent/releases";
    if !url.starts_with(RELEASE_PREFIX) {
        return Err("Only Subtitle Agent release pages can be opened.".to_string());
    }
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|error| format!("Could not open the release page: {error}"))
}

#[cfg(test)]
mod tests {
    use super::self_update_supported;

    #[test]
    fn supports_installed_windows_and_appimage_builds() {
        assert!(self_update_supported("windows", false, false, false));
        assert!(self_update_supported("linux", false, true, false));
        assert!(!self_update_supported("linux", false, false, false));
        assert!(!self_update_supported("macos", false, false, false));
    }

    #[test]
    fn disables_self_update_for_portable_dev_and_web() {
        assert!(!self_update_supported("windows", true, false, false));
        assert!(!self_update_supported("linux", true, true, false));
        assert!(!self_update_supported("windows", false, false, true));
        assert!(!self_update_supported("web", false, false, false));
    }
}
