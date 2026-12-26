mod export;
mod server;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let client = reqwest::Client::builder()
        .user_agent(server::UA)
        .cookie_store(true)
        .build()
        .expect("http client");
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(server::AppState { client, crumb: tokio::sync::OnceCell::new() })
        .invoke_handler(tauri::generate_handler![
            server::analyze,
            server::history,
            server::screen,
            export::save_export,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}