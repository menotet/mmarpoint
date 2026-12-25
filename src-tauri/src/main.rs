#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod files;
mod pdf;

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .register_uri_scheme_protocol("docimg", |_ctx, request| files::serve_image(&request))
        .invoke_handler(tauri::generate_handler![
            files::startup_file,
            files::pick_path,
            files::open_document,
            files::save_document,
            files::write_export,
            files::import_image,
            files::import_image_bytes,
            files::image_data_url,
            pdf::export_pdf,
        ])
        .run(tauri::generate_context!())
        .expect("failed to start mmarpoint");
}
