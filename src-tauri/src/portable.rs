//! Portable use: with a `config` folder beside the program, everything it
//! remembers is kept in there instead of the user's profile.

use std::{
    fs,
    path::{Path, PathBuf},
    sync::OnceLock,
};

use tauri::{App, WebviewWindowBuilder};

/// The `config` folder, if there is one that can be written to.
pub fn config_dir() -> Option<&'static Path> {
    static DIR: OnceLock<Option<PathBuf>> = OnceLock::new();
    DIR.get_or_init(|| usable(std::env::current_exe().ok()?.parent()?.join("config"))).as_deref()
}

fn usable(dir: PathBuf) -> Option<PathBuf> {
    // WebView2 cannot start with a read-only data folder.
    let probe = dir.join(format!(".write-test-{}", std::process::id()));
    fs::write(&probe, b"").ok()?;
    let _ = fs::remove_file(probe);
    Some(dir)
}

pub fn webview_dir() -> Option<PathBuf> {
    config_dir().map(|d| d.join("webview"))
}

/// Create the main window. The page needs the settings before its first line
/// runs, so they are handed over by a script.
pub fn open_main(app: &App) -> tauri::Result<()> {
    let mut window = WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?;
    if let Some(dir) = config_dir() {
        let text = fs::read_to_string(dir.join("settings.json")).unwrap_or_default();
        let literal = serde_json::to_string(text.trim_start_matches('\u{feff}'))?;
        window = window
            .data_directory(dir.join("webview"))
            .initialization_script(format!("window.__MMARPOINT_SETTINGS__ = {literal}"));
    }
    window.build()?;
    Ok(())
}

#[tauri::command]
pub async fn write_settings(text: String) -> Result<(), String> {
    let dir = config_dir().ok_or("config フォルダーがありません")?;
    let path = dir.join("settings.json");
    crate::files::write_atomic(&path, text.as_bytes()).map_err(|e| format!("{}: {e}", path.display()))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_existing_folder_counts() {
        let dir = std::env::temp_dir().join(format!("mmarpoint-portable-{}", std::process::id()));
        assert_eq!(usable(dir.join("config")), None);
        fs::create_dir_all(dir.join("config")).unwrap();
        assert_eq!(usable(dir.join("config")), Some(dir.join("config")));
        assert_eq!(fs::read_dir(dir.join("config")).unwrap().count(), 0);
        fs::remove_dir_all(dir).unwrap();
    }
}
