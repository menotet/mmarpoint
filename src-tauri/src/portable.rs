//! Everything the program remembers is kept in the `config` folder beside it,
//! which is created when missing. The user's profile (AppData) is not used.

use std::{
    fs, io,
    path::{Path, PathBuf},
    sync::OnceLock,
};

use tauri::{App, WebviewWindowBuilder};

static DIR: OnceLock<PathBuf> = OnceLock::new();

/// Find or create the folder. Must succeed before any window is opened.
pub fn init() -> Result<(), String> {
    let dir = location().map_err(|e| e.to_string())?;
    prepare(&dir).map_err(|e| {
        format!("設定を保存するフォルダーに書き込めません。\n{}\n({e})\n\nmmarpoint のフォルダーを、デスクトップやドキュメントなど書き込める場所へ移してから起動してください。", dir.display())
    })?;
    let _ = DIR.set(dir);
    Ok(())
}

fn location() -> io::Result<PathBuf> {
    // End-to-end tests run several copies of one program side by side.
    #[cfg(debug_assertions)]
    if let Some(dir) = std::env::var_os("MMARPOINT_TEST_PICK") {
        return Ok(Path::new(&dir).join("config"));
    }
    Ok(std::env::current_exe()?.with_file_name("config"))
}

fn prepare(dir: &Path) -> io::Result<()> {
    fs::create_dir_all(dir)?;
    let probe = dir.join(format!(".write-test-{}", std::process::id()));
    fs::write(&probe, b"")?;
    fs::remove_file(probe)
}

fn config_dir() -> &'static Path {
    DIR.get().expect("portable::init runs first")
}

pub fn webview_dir() -> PathBuf {
    config_dir().join("webview")
}

/// Create the main window. The page needs the settings before its first line
/// runs, so they are handed over by a script.
pub fn open_main(app: &App) -> tauri::Result<()> {
    let text = fs::read_to_string(config_dir().join("settings.json")).unwrap_or_default();
    let literal = serde_json::to_string(text.trim_start_matches('\u{feff}'))?;
    WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?
        .data_directory(webview_dir())
        .initialization_script(format!("window.__MMARPOINT_SETTINGS__ = {literal}"))
        .build()?;
    Ok(())
}

#[tauri::command]
pub async fn write_settings(text: String) -> Result<(), String> {
    let path = config_dir().join("settings.json");
    crate::files::write_atomic(&path, text.as_bytes()).map_err(|e| format!("{}: {e}", path.display()))
}

/// Tell the user why the program cannot start; there is no window yet.
pub fn show_error(message: &str) {
    #[cfg(windows)]
    unsafe {
        use windows::{
            core::{w, HSTRING},
            Win32::UI::WindowsAndMessaging::{MessageBoxW, MB_ICONERROR, MB_OK},
        };
        MessageBoxW(None, &HSTRING::from(message), w!("mmarpoint"), MB_OK | MB_ICONERROR);
    }
    #[cfg(not(windows))]
    eprintln!("{message}");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn creates_the_folder_or_reports_why_not() {
        let dir = std::env::temp_dir().join(format!("mmarpoint-portable-{}", std::process::id()));
        prepare(&dir.join("config")).unwrap();
        assert_eq!(fs::read_dir(dir.join("config")).unwrap().count(), 0);
        prepare(&dir.join("config")).unwrap();
        fs::write(dir.join("file"), b"").unwrap();
        assert!(prepare(&dir.join("file")).is_err());
        fs::remove_dir_all(dir).unwrap();
    }
}
