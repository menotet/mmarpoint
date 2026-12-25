#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;
mod pdf;
mod portable;
mod present;
mod sync;

fn main() {
    if let Err(message) = portable::init() {
        portable::show_error(&message);
        std::process::exit(1);
    }
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .register_uri_scheme_protocol("docimg", |_ctx, request| files::serve_image(&request))
        .manage(sync::Watched::default())
        .on_window_event(present::on_window_event)
        .setup(|app| {
            portable::open_main(app)?;
            // End-to-end tests send their own input; keep the real mouse out of it.
            #[cfg(debug_assertions)]
            if std::env::var_os("MMARPOINT_TEST_PICK").is_some() {
                use tauri::Manager;
                if let Some(window) = app.get_webview_window("main") {
                    window.set_ignore_cursor_events(true)?;
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            files::startup_file,
            files::pick_path,
            files::open_document,
            files::save_document,
            files::write_export,
            files::import_image,
            files::import_image_bytes,
            files::image_data_url,
            files::read_theme,
            pdf::export_pdf,
            portable::write_settings,
            present::open_audience,
            present::close_audience,
            sync::watch_document,
            sync::open_in_vscode,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start mmarpoint");
}
