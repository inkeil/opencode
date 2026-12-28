//! Prism's Windows integration stays outside the upstream Rune workspace.
//! The tray owns its message pump. The login/update UI never blocks on Explorer.
mod links;
mod tray;
mod workspace;

pub use links::{LinkMode, registered, sync_links};

use std::{
    ffi::OsStr,
    io,
    os::windows::ffi::OsStrExt,
    path::{Path, PathBuf},
    ptr::{null, null_mut},
    sync::{
        Arc, OnceLock,
        mpsc::{self, Sender},
    },
    thread::{self, JoinHandle},
};
use tray::Tray;
use windows_sys::{
    Win32::{
        Foundation::{HWND, LPARAM, LRESULT, WPARAM},
        System::LibraryLoader::GetModuleHandleW,
        UI::WindowsAndMessaging::*,
    },
    core::w,
};
pub(crate) use workspace::{Icons, Workspace};

fn wide(text: impl AsRef<OsStr>) -> Vec<u16> {
    text.as_ref().encode_wide().chain([0]).collect()
}

#[derive(Clone, Copy, Debug)]
pub enum Action {
    Check,
    Devices,
}

enum Command {
    Brand(String, Option<PathBuf>),
    Status(String, String, bool),
    Notice(String),
    Stop,
}

pub struct Shell {
    app: Arc<Workspace>,
    sender: Sender<Command>,
    window: isize,
    thread: Option<JoinHandle<()>>,
}

impl Shell {
    /// A portable launch (None) only brands workspace windows. Some(false)
    /// retains the account and exit controls with update checks disabled.
    pub fn new(
        pid: u32,
        exe: &Path,
        name: &str,
        icon: Option<&Path>,
        version: &str,
        tray: Option<bool>,
        tx: Sender<Action>,
    ) -> io::Result<Self> {
        let app = Arc::new(Workspace::open(pid, exe)?);
        let (sender, receiver) = mpsc::channel();
        let (start, ready) = mpsc::sync_channel(1);
        let worker = app.clone();
        let path = icon.map(Path::to_owned);
        let name = name.to_owned();
        let version = version.to_owned();
        let thread = thread::Builder::new()
            .name("Prism shell".into())
            .spawn(move || {
                let hwnd = match window() {
                    Ok(hwnd) => hwnd,
                    Err(error) => {
                        let _ = start.send(Err(error));
                        return;
                    }
                };
                let _ = start.send(Ok(hwnd as isize));
                let mut icons = Icons::new(path);
                let mut tray = tray.map(|updates| Tray::new(hwnd, name, version, updates, tx));
                if let Some(item) = &mut tray {
                    item.refresh(icons.tray());
                }
                icons.apply(&worker);

                let mut msg = MSG::default();
                'pump: while unsafe { GetMessageW(&mut msg, null_mut(), 0, 0) } > 0 {
                    match msg.message {
                        WM_TIMER if msg.hwnd == hwnd && msg.wParam == 1 => {
                            unsafe {
                                SetTimer(hwnd, 1, 5000, None);
                            }
                            icons.apply(&worker);
                            if let Some(item) = &mut tray {
                                item.ensure(icons.tray());
                            }
                        }
                        RECREATE => {
                            if let Some(item) = &mut tray {
                                item.refresh(icons.tray());
                            }
                        }
                        CLICK => {
                            if let Some(item) = &tray {
                                item.click(&worker, msg.lParam as u32);
                            }
                        }
                        _ => unsafe {
                            DispatchMessageW(&msg);
                        },
                    }
                    // TrackPopupMenu runs a nested loop that can consume wake-ups.
                    // The commands themselves always remain in our private channel.
                    for command in receiver.try_iter() {
                        match command {
                            Command::Stop => break 'pump,
                            Command::Brand(name, path) => {
                                icons.change(path);
                                if let Some(item) = &mut tray {
                                    item.name = name;
                                    item.refresh(icons.tray());
                                }
                                icons.apply(&worker);
                            }
                            Command::Status(menu, tip, confirming) => {
                                if let Some(item) = &mut tray {
                                    item.status(menu, tip, confirming, icons.tray());
                                }
                            }
                            Command::Notice(text) => {
                                if let Some(item) = &tray {
                                    item.notice(&text);
                                }
                            }
                        }
                    }
                }
                drop(tray);
                unsafe {
                    DestroyWindow(hwnd);
                }
            })?;
        let window = ready.recv().map_err(io::Error::other)??;
        Ok(Self {
            app,
            sender,
            window,
            thread: Some(thread),
        })
    }

    fn send(&self, command: Command) {
        if self.sender.send(command).is_ok() {
            unsafe {
                PostMessageW(self.window as HWND, WM_NULL, 0, 0);
            }
        }
    }

    pub fn brand(&self, name: &str, icon: Option<&Path>) {
        self.send(Command::Brand(name.to_owned(), icon.map(Path::to_owned)));
    }

    pub fn status(&self, menu: &str, tip: &str, confirming: bool) {
        self.send(Command::Status(menu.to_owned(), tip.to_owned(), confirming));
    }

    pub fn notice(&self, text: &str) {
        self.send(Command::Notice(text.to_owned()));
    }

    pub fn close(&self) -> bool {
        self.app.close_main()
    }
}

impl Drop for Shell {
    fn drop(&mut self) {
        if self.sender.send(Command::Stop).is_ok() {
            // Also dismiss a menu still open when the workspace exits.
            unsafe {
                PostMessageW(self.window as HWND, WM_CANCELMODE, 0, 0);
            }
        }
        if let Some(thread) = self.thread.take() {
            let _ = thread.join();
        }
    }
}

pub fn close(pid: u32, exe: &Path) -> bool {
    Workspace::open(pid, exe).is_ok_and(|app| app.close_main())
}

const CALLBACK: u32 = WM_APP + 1;
const CLICK: u32 = WM_APP + 2;
const RECREATE: u32 = WM_APP + 3;
static TASKBAR: OnceLock<u32> = OnceLock::new();

// Keep reentrant window callbacks free of mutable state, including during a menu.
unsafe extern "system" fn window_proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    if msg == CALLBACK || (msg != 0 && TASKBAR.get() == Some(&msg)) {
        unsafe {
            PostMessageW(hwnd, if msg == CALLBACK { CLICK } else { RECREATE }, 0, l);
        }
        return 0;
    }
    if msg == WM_CLOSE {
        return 0;
    }
    unsafe { DefWindowProcW(hwnd, msg, w, l) }
}

fn window() -> io::Result<HWND> {
    const CLASS: *const u16 = w!("Prism.Workspace.Shell");
    static REGISTERED: OnceLock<bool> = OnceLock::new();
    unsafe {
        let instance = GetModuleHandleW(null());
        TASKBAR.get_or_init(|| RegisterWindowMessageW(w!("TaskbarCreated")));
        if !REGISTERED.get_or_init(|| {
            RegisterClassW(&WNDCLASSW {
                hInstance: instance,
                lpszClassName: CLASS,
                lpfnWndProc: Some(window_proc),
                ..Default::default()
            }) != 0
        }) {
            return Err(io::Error::last_os_error());
        }
        // A message-only HWND would miss Explorer's TaskbarCreated broadcast.
        let hwnd = CreateWindowExW(
            WS_EX_TOOLWINDOW,
            CLASS,
            null(),
            WS_POPUP,
            0,
            0,
            0,
            0,
            null_mut(),
            null_mut(),
            instance,
            null(),
        );
        if hwnd.is_null() {
            return Err(io::Error::last_os_error());
        }
        if SetTimer(hwnd, 1, 1000, None) == 0 {
            let error = io::Error::last_os_error();
            DestroyWindow(hwnd);
            return Err(error);
        }
        Ok(hwnd)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn verifies_image_before_starting_the_workspace_monitor() -> io::Result<()> {
        let pid = std::process::id();
        let exe = std::env::current_exe()?;
        assert!(!close(pid, &exe.with_file_name("other.exe")));
        for _ in 0..2 {
            let (tx, _rx) = mpsc::channel();
            let shell = Shell::new(pid, &exe, "Prism", None, "0.0.0", None, tx)?;
            shell.brand("验证", None);
            shell.status("检查更新", "就绪", false);
        }
        Ok(())
    }
}
