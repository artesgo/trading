// Backend half of the export mechanism: writes the payload the frontend
// built into the system Downloads folder and returns where it landed.
// Import is frontend-only (file input + localStorage), so nothing here.

use tauri::Manager;

#[tauri::command]
pub fn save_export(app: tauri::AppHandle, name: String, body: String) -> Result<String, String> {
    // name comes from the frontend: keep the write inside the download dir
    if name.is_empty() || name.contains('/') || name.contains('\\') || name.contains("..") {
        return Err("invalid file name".into());
    }
    let path = app.path().download_dir().map_err(|e| e.to_string())?.join(name);
    std::fs::write(&path, body).map_err(|e| e.to_string())?;
    Ok(path.to_string_lossy().into_owned())
}