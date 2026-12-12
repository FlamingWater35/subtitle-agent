use keyring::Entry;

const SERVICE: &str = "studio.subtitleagent.app";

fn entry(reference: &str) -> Result<Entry, String> {
    if reference.trim().is_empty() {
        return Err("A key reference is required.".to_string());
    }
    Entry::new(SERVICE, reference).map_err(|error| format!("OS keyring unavailable: {error}"))
}

#[tauri::command]
pub fn secret_set(r#ref: String, value: String) -> Result<(), String> {
    entry(&r#ref)?
        .set_password(&value)
        .map_err(|error| format!("Could not save the key in the OS keyring: {error}"))
}

#[tauri::command]
pub fn secret_get(r#ref: String) -> Result<Option<String>, String> {
    match entry(&r#ref)?.get_password() {
        Ok(value) => Ok(Some(value)),
        Err(keyring::Error::NoEntry) => Ok(None),
        Err(error) => Err(format!(
            "Could not read the key from the OS keyring: {error}"
        )),
    }
}

#[tauri::command]
pub fn secret_delete(r#ref: String) -> Result<(), String> {
    match entry(&r#ref)?.delete_credential() {
        Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
        Err(error) => Err(format!("Could not delete the key: {error}")),
    }
}

#[tauri::command]
pub fn secret_available(r#ref: Option<String>) -> bool {
    let reference = r#ref.unwrap_or_else(|| "availability-probe".to_string());
    match entry(&reference) {
        Ok(entry) => !matches!(
            entry.get_password(),
            Err(keyring::Error::PlatformFailure(_))
                | Err(keyring::Error::NoStorageAccess(_))
                | Err(keyring::Error::BadEncoding(_))
        ),
        Err(_) => false,
    }
}
