//! Document, image and dialog commands used by the editor UI.

use std::{
    fs, io,
    path::{Path, PathBuf},
    time::UNIX_EPOCH,
};

use base64::{engine::general_purpose::STANDARD as BASE64, Engine};
use serde::Serialize;
use tauri::{
    http::{Request, Response, StatusCode},
    AppHandle,
};
use tauri_plugin_dialog::DialogExt;

type Res<T> = Result<T, String>;

const IMAGE_TYPES: &[(&str, &str)] = &[
    ("png", "image/png"),
    ("jpg", "image/jpeg"),
    ("jpeg", "image/jpeg"),
    ("gif", "image/gif"),
    ("webp", "image/webp"),
    ("svg", "image/svg+xml"),
    ("avif", "image/avif"),
    ("bmp", "image/bmp"),
];

#[derive(Serialize)]
pub struct Document {
    path: String,
    text: String,
    crlf: bool,
    /// Identifies the on-disk state, to detect edits made by other programs.
    stamp: String,
}

fn describe(path: &Path, e: io::Error) -> String {
    format!("{}: {e}", path.display())
}

fn mime_of(path: &Path) -> Option<&'static str> {
    let ext = path.extension()?.to_str()?.to_ascii_lowercase();
    IMAGE_TYPES.iter().find(|(e, _)| *e == ext).map(|(_, m)| *m)
}

pub fn stamp_of(path: &Path) -> io::Result<String> {
    let meta = fs::metadata(path)?;
    let nanos = meta
        .modified()?
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    Ok(format!("{nanos}-{}", meta.len()))
}

/// Write through a sibling temp file so a crash never leaves a half-written deck.
pub fn write_atomic(path: &Path, data: &[u8]) -> io::Result<()> {
    let target = fs::canonicalize(path).unwrap_or_else(|_| path.to_path_buf());
    let mut tmp_name = target.file_name().unwrap_or_default().to_os_string();
    tmp_name.push(format!(".{}.tmp", std::process::id()));
    let tmp = target.with_file_name(tmp_name);
    fs::write(&tmp, data)
        .and_then(|_| fs::rename(&tmp, &target))
        .inspect_err(|_| {
            let _ = fs::remove_file(&tmp);
        })
}

/// The file passed on the command line (e.g. "Open with…").
#[tauri::command]
pub fn startup_file() -> Option<String> {
    let path = std::env::args_os().skip(1).map(PathBuf::from).find(|p| p.is_file())?;
    std::path::absolute(path).ok().map(|p| p.to_string_lossy().into_owned())
}

/// Native file dialog. `kind`: open | save | image | css | html | pdf.
#[tauri::command]
pub async fn pick_path(app: AppHandle, kind: String, name: Option<String>, dir: Option<String>) -> Res<Option<String>> {
    // Native dialogs cannot be driven by the end-to-end tests, so debug builds
    // let them choose `<folder>/out.<kind>` instead.
    #[cfg(debug_assertions)]
    if let Some(folder) = std::env::var_os("MMARPOINT_TEST_PICK") {
        return Ok(Some(Path::new(&folder).join(format!("out.{kind}")).to_string_lossy().into_owned()));
    }
    let images: Vec<&str> = IMAGE_TYPES.iter().map(|(e, _)| *e).collect();
    let mut dialog = app.dialog().file();
    dialog = match kind.as_str() {
        "open" | "save" => dialog.add_filter("Marp Markdown", &["md", "markdown"]),
        "image" => dialog.add_filter("画像", &images),
        "css" => dialog.add_filter("Marp テーマ", &["css"]),
        "html" => dialog.add_filter("HTML", &["html"]),
        "pdf" => dialog.add_filter("PDF", &["pdf"]),
        other => return Err(format!("unknown dialog: {other}")),
    };
    if let Some(name) = name {
        dialog = dialog.set_file_name(name);
    }
    if let Some(dir) = dir {
        dialog = dialog.set_directory(dir);
    }
    let picked = match kind.as_str() {
        "open" | "image" | "css" => dialog.blocking_pick_file(),
        _ => dialog.blocking_save_file(),
    };
    picked
        .map(|p| p.into_path().map(|p| p.to_string_lossy().into_owned()).map_err(|e| e.to_string()))
        .transpose()
}

#[tauri::command]
pub async fn open_document(path: String) -> Res<Document> {
    let p = Path::new(&path);
    let read = || -> io::Result<(String, Vec<u8>, bool)> {
        let stamp = stamp_of(p)?;
        let bytes = fs::read(p)?;
        let settled = stamp_of(p)? == stamp;
        Ok((stamp, bytes, settled))
    };
    // Read again if another program wrote to it meanwhile.
    let mut result = read();
    for _ in 0..5 {
        if matches!(result, Ok((_, _, true))) {
            break;
        }
        std::thread::sleep(std::time::Duration::from_millis(40));
        result = read();
    }
    let (stamp, bytes, _) = result.map_err(|e| describe(p, e))?;
    let text = String::from_utf8(bytes)
        .map_err(|_| format!("{}: UTF-8 のファイルではないため開けません", p.display()))?;
    let text = text.strip_prefix('\u{feff}').unwrap_or(&text);
    Ok(Document { crlf: text.contains("\r\n"), text: text.replace("\r\n", "\n"), path, stamp })
}

/// Saves and returns the new stamp. Returns "conflict" as the error when the
/// file changed on disk since `stamp` was taken.
#[tauri::command]
pub async fn save_document(path: String, text: String, crlf: bool, stamp: Option<String>) -> Res<String> {
    let p = Path::new(&path);
    if let (Some(expected), Ok(current)) = (stamp, stamp_of(p)) {
        if expected != current {
            return Err("conflict".into());
        }
    }
    let text = if crlf { text.replace('\n', "\r\n") } else { text };
    write_atomic(p, text.as_bytes()).map_err(|e| describe(p, e))?;
    stamp_of(p).map_err(|e| describe(p, e))
}

#[tauri::command]
pub async fn write_export(path: String, text: String) -> Res<()> {
    let p = Path::new(&path);
    write_atomic(p, text.as_bytes()).map_err(|e| describe(p, e))
}

#[tauri::command]
pub async fn read_theme(path: String) -> Res<String> {
    let p = Path::new(&path);
    if !p.extension().is_some_and(|e| e.eq_ignore_ascii_case("css")) {
        return Err("テーマには CSS ファイルを選んでください".into());
    }
    let text = fs::read_to_string(p).map_err(|e| describe(p, e))?;
    Ok(text.trim_start_matches('\u{feff}').to_string())
}

/// Store image data in `<deck folder>/images/` and return the relative path.
fn store_image(doc_path: &str, name: &str, data: &[u8]) -> Res<String> {
    let dir = Path::new(doc_path).parent().ok_or("保存先フォルダーがありません")?.join("images");
    fs::create_dir_all(&dir).map_err(|e| describe(&dir, e))?;
    let name: String = name
        .chars()
        .map(|c| if c.is_whitespace() || "()[]<>\"'%#?&\\/:*|".contains(c) { '_' } else { c })
        .collect();
    let (stem, ext) = name.rsplit_once('.').unwrap_or((&name, "png"));
    for n in 0..10_000 {
        let candidate = if n == 0 { format!("{stem}.{ext}") } else { format!("{stem}-{n}.{ext}") };
        let target = dir.join(&candidate);
        match fs::read(&target) {
            Ok(existing) if existing == data => return Ok(format!("images/{candidate}")),
            Ok(_) => continue,
            Err(e) if e.kind() == io::ErrorKind::NotFound => {
                write_atomic(&target, data).map_err(|e| describe(&target, e))?;
                return Ok(format!("images/{candidate}"));
            }
            Err(e) => return Err(describe(&target, e)),
        }
    }
    Err("画像のファイル名を決められませんでした".into())
}

#[tauri::command]
pub async fn import_image(doc_path: String, source: String) -> Res<String> {
    let src = Path::new(&source);
    mime_of(src).ok_or("対応していない画像形式です")?;
    // Images already beside the deck are referenced in place.
    if let Some(rel) = Path::new(&doc_path).parent().and_then(|d| src.strip_prefix(d).ok()) {
        let rel = rel.to_string_lossy().replace('\\', "/");
        if !rel.contains(|c: char| c.is_whitespace() || "()<>\"'%#?&".contains(c)) {
            return Ok(rel);
        }
    }
    let data = fs::read(src).map_err(|e| describe(src, e))?;
    store_image(&doc_path, &src.file_name().unwrap_or_default().to_string_lossy(), &data)
}

#[tauri::command]
pub async fn import_image_bytes(doc_path: String, name: String, base64: String) -> Res<String> {
    mime_of(Path::new(&name)).ok_or("対応していない画像形式です")?;
    let data = BASE64.decode(base64).map_err(|e| e.to_string())?;
    store_image(&doc_path, &name, &data)
}

/// Used by the HTML export to embed local images.
#[tauri::command]
pub async fn image_data_url(path: String) -> Res<String> {
    let p = Path::new(&path);
    let mime = mime_of(p).ok_or("対応していない画像形式です")?;
    let data = fs::read(p).map_err(|e| describe(p, e))?;
    Ok(format!("data:{mime};base64,{}", BASE64.encode(data)))
}

/// `docimg://` serves local files to the preview, restricted to image types.
pub fn serve_image(request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let raw = request.uri().path().trim_start_matches('/');
    let path = PathBuf::from(percent_encoding::percent_decode_str(raw).decode_utf8_lossy().into_owned());
    let reply = |status, mime: &str, body| {
        Response::builder()
            .status(status)
            .header("Content-Type", mime)
            .header("Cache-Control", "no-cache")
            .body(body)
            .unwrap()
    };
    match mime_of(&path).map(|mime| (mime, fs::read(&path))) {
        Some((mime, Ok(data))) => reply(StatusCode::OK, mime, data),
        _ => reply(StatusCode::NOT_FOUND, "text/plain", Vec::new()),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tauri::async_runtime::block_on;

    fn temp_dir(name: &str) -> PathBuf {
        let dir = std::env::temp_dir().join(format!("mmarpoint-{name}-{}", std::process::id()));
        fs::create_dir_all(&dir).unwrap();
        dir
    }

    fn s(p: &Path) -> String {
        p.to_string_lossy().into_owned()
    }

    #[test]
    fn keeps_crlf_and_detects_conflicts() {
        let dir = temp_dir("save");
        let file = dir.join("a.md");
        fs::write(&file, "\u{feff}# a\r\nb\r\n").unwrap();
        let doc = block_on(open_document(s(&file))).unwrap();
        assert_eq!(doc.text, "# a\nb\n");
        assert!(doc.crlf);
        let stamp = block_on(save_document(s(&file), "x\ny\n".into(), true, Some(doc.stamp.clone()))).unwrap();
        assert_eq!(fs::read(&file).unwrap(), b"x\r\ny\r\n");
        fs::write(&file, "changed elsewhere").unwrap();
        let err = block_on(save_document(s(&file), "z".into(), true, Some(stamp))).unwrap_err();
        assert_eq!(err, "conflict");
        assert_eq!(fs::read(&file).unwrap(), b"changed elsewhere");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn rejects_non_utf8() {
        let dir = temp_dir("sjis");
        let file = dir.join("a.md");
        fs::write(&file, [0x82u8, 0xa0]).unwrap();
        assert!(block_on(open_document(s(&file))).is_err());
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn images_are_stored_once_and_never_overwritten() {
        let dir = temp_dir("img");
        let doc = s(&dir.join("deck.md"));
        assert_eq!(store_image(&doc, "図 1.png", b"one").unwrap(), "images/図_1.png");
        assert_eq!(store_image(&doc, "図 1.png", b"one").unwrap(), "images/図_1.png");
        assert_eq!(store_image(&doc, "図 1.png", b"two").unwrap(), "images/図_1-1.png");
        assert_eq!(fs::read(dir.join("images/図_1.png")).unwrap(), b"one");
        let beside = dir.join("logo.png");
        fs::write(&beside, b"x").unwrap();
        assert_eq!(block_on(import_image(doc, s(&beside))).unwrap(), "logo.png");
        fs::remove_dir_all(dir).unwrap();
    }

    #[test]
    fn protocol_serves_only_images() {
        let dir = temp_dir("proto");
        fs::write(dir.join("a b.png"), b"png").unwrap();
        fs::write(dir.join("secret.txt"), b"no").unwrap();
        let get = |name: &str| {
            let full = s(&dir.join(name));
            let enc = percent_encoding::utf8_percent_encode(&full, percent_encoding::NON_ALPHANUMERIC).to_string();
            serve_image(&Request::builder().uri(format!("http://docimg.localhost/{enc}")).body(vec![]).unwrap())
        };
        assert_eq!(get("a b.png").body(), b"png");
        assert_eq!(get("secret.txt").status(), StatusCode::NOT_FOUND);
        fs::remove_dir_all(dir).unwrap();
    }
}
