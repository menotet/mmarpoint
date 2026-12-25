//! The audience's window of the presenter view.

use tauri::{window::Color, AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder, Window, WindowEvent};

const LABEL: &str = "audience";

/// Open the audience's window. Returns whether it fills a second screen; with
/// one screen it is an ordinary window, e.g. to share in an online meeting.
#[tauri::command]
pub async fn open_audience(app: AppHandle) -> Result<bool, String> {
    open(&app).map_err(|e| e.to_string())
}

fn open(app: &AppHandle) -> tauri::Result<bool> {
    // The previous one may still be closing.
    for _ in 0..40 {
        if app.get_webview_window(LABEL).is_none() {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(25));
    }
    let testing = cfg!(debug_assertions) && std::env::var_os("MMARPOINT_TEST_PICK").is_some();
    let main = app.get_webview_window("main");
    let mut screen = None;
    if let (Some(main), false) = (&main, testing) {
        let here = main.current_monitor()?.map(|m| *m.position());
        screen = main.available_monitors()?.into_iter().find(|m| Some(*m.position()) != here);
    }
    let mut window = WebviewWindowBuilder::new(app, LABEL, WebviewUrl::App("audience.html".into()))
        .title("mmarpoint - 発表画面")
        .inner_size(960.0, 540.0)
        .background_color(Color(0, 0, 0, 255))
        .visible(false)
        .focused(false);
    // Windows of one program must share their data folder.
    if let Some(dir) = crate::portable::webview_dir() {
        window = window.data_directory(dir);
    }
    let window = window.build()?;
    if testing {
        window.set_ignore_cursor_events(true)?;
    }
    if let Some(screen) = &screen {
        window.set_position(*screen.position())?;
        window.set_fullscreen(true)?;
    }
    window.show()?;
    if let Some(main) = main {
        main.set_focus()?;
    }
    Ok(screen.is_some())
}

#[tauri::command]
pub async fn close_audience(app: AppHandle) -> Result<(), String> {
    app.get_webview_window(LABEL).map_or(Ok(()), |w| w.destroy()).map_err(|e| e.to_string())
}

/// The two windows end together.
pub fn on_window_event(window: &Window, event: &WindowEvent) {
    if !matches!(event, WindowEvent::Destroyed) {
        return;
    }
    let app = window.app_handle();
    if window.label() == LABEL {
        let _ = app.emit_to("main", "audience-closed", ());
    } else if let Some(audience) = app.get_webview_window(LABEL) {
        let _ = audience.destroy();
    }
}
