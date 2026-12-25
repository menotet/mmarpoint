//! PDF export. The UI lays the slides out for `@media print`; WebView2 prints them.

use tauri::WebviewWindow;

#[cfg(windows)]
#[tauri::command]
pub async fn export_pdf(window: WebviewWindow, path: String, width: f64, height: f64) -> Result<(), String> {
    use std::{sync::mpsc, time::Duration};
    use webview2_com::{
        Microsoft::Web::WebView2::Win32::{
            ICoreWebView2Environment6, ICoreWebView2PrintSettings, ICoreWebView2_2, ICoreWebView2_7,
        },
        PrintToPdfCompletedHandler,
    };
    use windows::core::{Interface, HSTRING};

    const CSS_PX_PER_INCH: f64 = 96.0;
    let (tx, rx) = mpsc::channel::<Result<(), String>>();
    window
        .with_webview(move |webview| {
            let done = tx.clone();
            let start = || -> windows::core::Result<()> {
                unsafe {
                    let core = webview.controller().CoreWebView2()?;
                    let env: ICoreWebView2Environment6 = core.cast::<ICoreWebView2_2>()?.Environment()?.cast()?;
                    let settings: ICoreWebView2PrintSettings = env.CreatePrintSettings()?;
                    settings.SetPageWidth(width / CSS_PX_PER_INCH)?;
                    settings.SetPageHeight(height / CSS_PX_PER_INCH)?;
                    settings.SetMarginTop(0.0)?;
                    settings.SetMarginBottom(0.0)?;
                    settings.SetMarginLeft(0.0)?;
                    settings.SetMarginRight(0.0)?;
                    settings.SetShouldPrintBackgrounds(true)?;
                    settings.SetShouldPrintHeaderAndFooter(false)?;
                    let handler = PrintToPdfCompletedHandler::create(Box::new(move |result, ok| {
                        let _ = done.send(match result {
                            Err(e) => Err(e.to_string()),
                            Ok(()) if !ok => Err("PDF を書き込めませんでした(ファイルが開かれていないか確認してください)".into()),
                            Ok(()) => Ok(()),
                        });
                        Ok(())
                    }));
                    core.cast::<ICoreWebView2_7>()?.PrintToPdf(&HSTRING::from(path.as_str()), &settings, &handler)
                }
            };
            if let Err(e) = start() {
                let _ = tx.send(Err(e.to_string()));
            }
        })
        .map_err(|e| e.to_string())?;

    tauri::async_runtime::spawn_blocking(move || {
        rx.recv_timeout(Duration::from_secs(120)).unwrap_or_else(|_| Err("PDF の書き出しが時間切れになりました".into()))
    })
    .await
    .map_err(|e| e.to_string())?
}

#[cfg(not(windows))]
#[tauri::command]
pub async fn export_pdf(_window: WebviewWindow, _path: String, _width: f64, _height: f64) -> Result<(), String> {
    Err("PDF の直接書き出しは現在 Windows のみ対応です".into())
}
