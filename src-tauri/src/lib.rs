mod clipboard;
mod cover;
mod download;
mod library;
mod loudness;
mod lyrics;
mod matcher;
mod musicbrainz;
mod qobuz;
mod resolve;
mod search;
mod streaming;
mod tags;
mod transfer;
mod updater;

use tauri::Manager;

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
        .plugin(tauri_plugin_global_shortcut::Builder::new().build())
        .register_asynchronous_uri_scheme_protocol("cover", library::cover_protocol)
        // El mini reproductor no tiene sentido sin la ventana principal (es la que suena):
        // si se cierra la principal, se cierra también (y la de Qobuz) y la app termina.
        .on_window_event(|window, event| {
            if window.label() == "main" && matches!(event, tauri::WindowEvent::Destroyed) {
                if let Some(mini) = window.app_handle().get_webview_window("mini") {
                    let _ = mini.close();
                }
                if let Some(qobuz) = window.app_handle().get_webview_window(qobuz::WINDOW) {
                    let _ = qobuz.close();
                }
            }
        })
        .manage(download::Downloads::default())
        .manage(loudness::LoudnessCache::default())
        .invoke_handler(tauri::generate_handler![
            clipboard::clipboard_change,
            download::default_output_dir,
            download::start_download,
            download::cancel_download,
            resolve::resolve_url,
            resolve::search_music,
            search::search_songs,
            streaming::fetch_streaming,
            matcher::match_track,
            updater::ytdlp_version,
            updater::update_ytdlp,
            transfer::transfer_plan,
            transfer::transfer_start,
            transfer::transfer_cancel,
            transfer::transfer_open,
            library::library_cached,
            library::library_scan,
            library::library_tracks,
            library::library_existing,
            library::player_fallback,
            loudness::track_loudness,
            lyrics::track_lyrics,
            tags::cover_prepare,
            tags::missing_covers,
            tags::track_edit,
            tags::track_trash,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
