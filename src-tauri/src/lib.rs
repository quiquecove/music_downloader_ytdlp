mod download;
mod resolve;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(download::Downloads::default())
        .invoke_handler(tauri::generate_handler![
            download::default_output_dir,
            download::start_download,
            download::cancel_download,
            resolve::resolve_url,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
