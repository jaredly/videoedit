mod commands;
mod media;

use media::{
    export::{prune_preview_cache, remove_abandoned_export_files},
    registry::AppState,
};
use tauri::Manager;

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .manage(AppState::default())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_notification::init())
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            commands::media::open_media,
            commands::media::prepare_preview,
            commands::media::choose_export_path,
            commands::media::start_export,
            commands::media::list_annotation_fonts,
            commands::media::list_export_profiles,
            commands::media::cancel_export,
            commands::project::open_project,
            commands::project::save_project,
        ])
        .setup(|app| {
            if let Ok(cache_dir) = app.path().app_cache_dir() {
                let previews = cache_dir.join("previews");
                if std::fs::create_dir_all(&previews).is_ok() {
                    let _ = remove_abandoned_export_files(&previews);
                    let _ = prune_preview_cache(
                        &previews,
                        std::time::Duration::from_secs(30 * 24 * 60 * 60),
                    );
                }
            }
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("error while building VideoEdit");

    app.run(|app_handle, event| match event {
        tauri::RunEvent::ExitRequested { api, code, .. } => {
            let active = app_handle
                .state::<AppState>()
                .registry
                .lock()
                .map(|registry| {
                    registry.cancel_all();
                    registry.has_active_exports()
                })
                .unwrap_or(false);
            if active && code.is_none() {
                api.prevent_exit();
                let app_handle = app_handle.clone();
                std::thread::spawn(move || {
                    for _ in 0..50 {
                        let active = app_handle
                            .state::<AppState>()
                            .registry
                            .lock()
                            .map(|registry| registry.has_active_exports())
                            .unwrap_or(false);
                        if !active {
                            break;
                        }
                        std::thread::sleep(std::time::Duration::from_millis(100));
                    }
                    app_handle.exit(0);
                });
            }
        }
        tauri::RunEvent::Exit => {
            if let Ok(registry) = app_handle.state::<AppState>().registry.lock() {
                registry.cancel_all();
            }
        }
        _ => {}
    });
}
