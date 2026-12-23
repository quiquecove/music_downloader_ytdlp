mod cover;
mod download;
mod library;
mod matcher;
mod musicbrainz;
mod resolve;
mod streaming;
mod transfer;
mod updater;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .manage(transfer::Transfer::default())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_clipboard_manager::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .register_asynchronous_uri_scheme_protocol("cover", library::cover_protocol)
        .manage(download::Downloads::default())
        .invoke_handler(tauri::generate_handler![
            download::default_output_dir,
            download::start_download,
            download::cancel_download,
            resolve::resolve_url,
            resolve::search_music,
            streaming::fetch_streaming,
            matcher::match_track,
            updater::ytdlp_version,
            updater::update_ytdlp,
            transfer::transfer_plan,
            transfer::transfer_start,
            transfer::transfer_cancel,
            transfer::transfer_open,
            library::library_scan,
            library::library_tracks,
            library::player_fallback,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
