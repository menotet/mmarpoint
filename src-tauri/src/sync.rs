//! Notices when another program changes the open document.

use std::{
    path::PathBuf,
    sync::{Mutex, Once},
    thread,
    time::Duration,
};

use tauri::{AppHandle, Emitter, Manager};

use crate::files::stamp_of;

const INTERVAL: Duration = Duration::from_millis(120);

#[derive(Default)]
pub struct Watched(Mutex<Option<Target>>);

struct Target {
    path: PathBuf,
    reported: Option<String>,
    pending: Option<String>,
}

impl Target {
    /// Returns a stamp once it is new and has held still for one interval, so
    /// a file is not read while the other program is still writing it.
    fn observe(&mut self, now: Option<String>) -> Option<String> {
        let settled = now.is_some() && now == self.pending && now != self.reported;
        self.pending = now;
        if settled {
            self.reported = self.pending.clone();
            return self.reported.clone();
        }
        None
    }
}

/// Watch `path`, or nothing. Looking at the file, instead of asking the system
/// for notifications, also works on network drives and when editors replace it.
#[tauri::command]
pub fn watch_document(app: AppHandle, path: Option<String>) {
    static START: Once = Once::new();
    let state = app.state::<Watched>();
    let mut target = state.0.lock().unwrap();
    let path = path.map(PathBuf::from);
    if target.as_ref().map(|t| &t.path) != path.as_ref() {
        *target = path.map(|path| Target { path, reported: None, pending: None });
    }
    drop(target);
    let handle = app.clone();
    START.call_once(move || {
        thread::spawn(move || loop {
            thread::sleep(INTERVAL);
            let state = handle.state::<Watched>();
            let mut guard = state.0.lock().unwrap();
            let Some(target) = guard.as_mut() else { continue };
            let now = stamp_of(&target.path).ok();
            if let Some(stamp) = target.observe(now) {
                drop(guard);
                let _ = handle.emit("document-changed", stamp);
            }
        });
    });
}

/// Open the document in Visual Studio Code.
#[tauri::command]
pub async fn open_in_vscode(path: String) -> Result<(), String> {
    let exe = find_vscode().ok_or("VS Code が見つかりません。お使いのエディターでこのファイルを開いても同期できます。")?;
    std::process::Command::new(exe).arg(path).spawn().map(drop).map_err(|e| e.to_string())
}

fn find_vscode() -> Option<PathBuf> {
    // `code` on the PATH is a script in <install>/bin; start the program itself.
    let from_path = std::env::var_os("PATH").into_iter().flat_map(|p| std::env::split_paths(&p).collect::<Vec<_>>()).filter_map(|dir| {
        if cfg!(windows) {
            dir.join("code.cmd").is_file().then(|| dir.parent().map(|d| d.join("Code.exe"))).flatten()
        } else {
            Some(dir.join("code"))
        }
    });
    let installed = [("LOCALAPPDATA", "Programs/Microsoft VS Code/Code.exe"), ("ProgramFiles", "Microsoft VS Code/Code.exe")]
        .into_iter()
        .filter_map(|(var, rest)| std::env::var_os(var).map(|base| PathBuf::from(base).join(rest)));
    from_path.chain(installed).find(|p| p.is_file())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reports_each_settled_change_once() {
        let mut t = Target { path: PathBuf::new(), reported: None, pending: None };
        let s = |v: &str| Some(v.to_string());
        assert_eq!(t.observe(s("a")), None);
        assert_eq!(t.observe(s("a")), s("a"));
        assert_eq!(t.observe(s("a")), None);
        // Still being written.
        assert_eq!(t.observe(s("b")), None);
        assert_eq!(t.observe(s("c")), None);
        assert_eq!(t.observe(s("c")), s("c"));
        // Replaced: briefly missing.
        assert_eq!(t.observe(None), None);
        assert_eq!(t.observe(None), None);
        assert_eq!(t.observe(s("d")), None);
        assert_eq!(t.observe(s("d")), s("d"));
    }
}
