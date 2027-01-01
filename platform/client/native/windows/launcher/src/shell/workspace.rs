//! Only act on top-level windows belonging to the verified workspace executable.
use super::wide;
use std::{
    ffi::OsString,
    io,
    os::windows::{
        ffi::OsStringExt,
        io::{AsRawHandle, FromRawHandle, OwnedHandle},
    },
    path::{Path, PathBuf},
    ptr::null_mut,
    sync::atomic::{AtomicPtr, Ordering::Relaxed},
};
use windows_sys::Win32::{
    Foundation::{HWND, LPARAM, WAIT_TIMEOUT},
    System::Threading::*,
    UI::{Shell::ExtractIconExW, WindowsAndMessaging::*},
};

pub struct Workspace {
    pid: u32,
    process: OwnedHandle,
    last: AtomicPtr<std::ffi::c_void>,
}

impl Workspace {
    pub fn open(pid: u32, exe: &Path) -> io::Result<Self> {
        let mut path = vec![0u16; 32768];
        let mut len = path.len() as u32;
        let process = unsafe {
            let handle = OpenProcess(
                PROCESS_QUERY_LIMITED_INFORMATION | PROCESS_SYNCHRONIZE,
                0,
                pid,
            );
            if handle.is_null() {
                return Err(io::Error::last_os_error());
            }
            let process = OwnedHandle::from_raw_handle(handle);
            if QueryFullProcessImageNameW(handle, 0, path.as_mut_ptr(), &mut len) == 0 {
                return Err(io::Error::last_os_error());
            }
            process
        };
        let actual = OsString::from_wide(&path[..len as usize]);
        if !actual.eq_ignore_ascii_case(exe.as_os_str()) {
            return Err(io::Error::new(
                io::ErrorKind::PermissionDenied,
                "工作区程序路径不匹配",
            ));
        }
        Ok(Self {
            pid,
            process,
            last: AtomicPtr::default(),
        })
    }

    fn alive(&self) -> bool {
        unsafe { WaitForSingleObject(self.process.as_raw_handle(), 0) == WAIT_TIMEOUT }
    }

    fn owns(&self, hwnd: HWND) -> bool {
        !hwnd.is_null()
            && self.alive()
            && self.pid == owner(hwnd)
            && unsafe { GetWindow(hwnd, GW_OWNER).is_null() }
    }

    fn visible(&self) -> Vec<HWND> {
        struct Search<'a>(&'a Workspace, Vec<HWND>);
        unsafe extern "system" fn visit(hwnd: HWND, data: LPARAM) -> i32 {
            // EnumWindows is synchronous. The stack search outlives every visit.
            let search = unsafe { &mut *(data as *mut Search<'_>) };
            if unsafe { IsWindowVisible(hwnd) != 0 } && search.0.owns(hwnd) {
                search.1.push(hwnd);
            }
            1
        }
        let mut search = Search(self, Vec::new());
        if self.alive() {
            unsafe {
                EnumWindows(Some(visit), (&raw mut search) as LPARAM);
            }
        }
        if let Some(first) = search.1.first() {
            self.last.store(*first, Relaxed);
        }
        search.1
    }

    pub fn show(&self) -> bool {
        let hwnd = self
            .visible()
            .first()
            .copied()
            .unwrap_or_else(|| self.last.load(Relaxed));
        if !self.owns(hwnd) {
            return false;
        }
        unsafe {
            if IsIconic(hwnd) != 0 {
                ShowWindowAsync(hwnd, SW_RESTORE);
            } else if IsWindowVisible(hwnd) == 0 {
                ShowWindowAsync(hwnd, SW_SHOW);
            }
            let popup = GetLastActivePopup(hwnd);
            let active = if IsWindowVisible(popup) != 0 && owner(popup) == self.pid {
                popup
            } else {
                hwnd
            };
            SetForegroundWindow(active);
        }
        true
    }

    // The host and update flow previously called Process.CloseMainWindow().
    // Only an explicit tray Quit requests closure of every workspace window.
    pub(super) fn close_main(&self) -> bool {
        let windows = self.visible();
        !windows.is_empty() && self.request_close(&windows[..1])
    }

    pub(super) fn quit(&self) -> bool {
        let mut windows = self.visible();
        if windows.is_empty() {
            windows.push(self.last.load(Relaxed));
        }
        self.request_close(&windows)
    }

    fn request_close(&self, windows: &[HWND]) -> bool {
        // A modal prompt may be asking about unsaved edits. Never force termination.
        windows.iter().all(|&hwnd| {
            self.owns(hwnd) && unsafe { GetWindowLongW(hwnd, GWL_STYLE) as u32 & WS_DISABLED == 0 }
        }) && windows
            .iter()
            .all(|&hwnd| self.owns(hwnd) && unsafe { PostMessageW(hwnd, WM_CLOSE, 0, 0) != 0 })
    }
}

fn owner(hwnd: HWND) -> u32 {
    let mut pid = 0;
    unsafe {
        GetWindowThreadProcessId(hwnd, &mut pid);
    }
    pid
}

struct Pair {
    small: HICON,
    large: HICON,
}

impl Drop for Pair {
    fn drop(&mut self) {
        for icon in [self.small, self.large] {
            if !icon.is_null() {
                unsafe {
                    DestroyIcon(icon);
                }
            }
        }
    }
}

impl Pair {
    fn load(path: Option<&Path>) -> Self {
        let mut pair = Self {
            small: null_mut(),
            large: null_mut(),
        };
        if let Some(path) = path {
            let path = wide(path);
            let load = |x, y| unsafe {
                LoadImageW(
                    null_mut(),
                    path.as_ptr(),
                    IMAGE_ICON,
                    GetSystemMetrics(x),
                    GetSystemMetrics(y),
                    LR_LOADFROMFILE,
                )
            };
            pair.small = load(SM_CXSMICON, SM_CYSMICON);
            pair.large = load(SM_CXICON, SM_CYICON);
            if !pair.small.is_null() && !pair.large.is_null() {
                return pair;
            }
            // Never use a half-loaded pair or overwrite its handles without freeing them.
            return Self::load(None);
        }
        if let Ok(exe) = std::env::current_exe() {
            unsafe {
                ExtractIconExW(wide(exe).as_ptr(), 0, &mut pair.large, &mut pair.small, 1);
            }
        }
        for icon in [&mut pair.small, &mut pair.large] {
            if icon.is_null() {
                *icon = unsafe { CopyIcon(LoadIconW(null_mut(), IDI_APPLICATION)) };
            }
        }
        pair
    }
}

pub struct Icons {
    path: Option<PathBuf>,
    current: Pair,
    retired: Vec<Pair>,
    known: Vec<HWND>,
}

impl Icons {
    pub fn new(path: Option<PathBuf>) -> Self {
        Self {
            current: Pair::load(path.as_deref()),
            path,
            retired: vec![],
            known: vec![],
        }
    }

    pub fn change(&mut self, path: Option<PathBuf>) {
        if self.path != path {
            self.path = path;
            let next = Pair::load(self.path.as_deref());
            self.retired
                .push(std::mem::replace(&mut self.current, next));
        }
    }

    pub fn tray(&self) -> HICON {
        self.current.small
    }

    pub fn apply(&mut self, app: &Workspace) {
        self.known.retain(|&hwnd| app.owns(hwnd));
        for hwnd in app.visible() {
            if !self.known.contains(&hwnd) {
                self.known.push(hwnd);
            }
        }
        // A workspace can create extra windows or temporarily stop responding.
        // Retire an HICON only once every live window has accepted both replacements.
        let mut replaced = true;
        for &hwnd in &self.known {
            for (kind, icon) in [
                (ICON_SMALL, self.current.small),
                (ICON_BIG, self.current.large),
            ] {
                let send = |message, param, result: &mut usize| unsafe {
                    SendMessageTimeoutW(
                        hwnd,
                        message,
                        kind as usize,
                        param,
                        SMTO_ABORTIFHUNG | SMTO_ERRORONEXIT,
                        200,
                        result,
                    ) != 0
                };
                let mut previous = 0;
                replaced &= !icon.is_null()
                    && app.owns(hwnd)
                    && send(WM_GETICON, 0, &mut previous)
                    && (previous == icon as usize
                        || send(WM_SETICON, icon as isize, &mut previous));
            }
        }
        if replaced {
            self.retired.clear();
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn hidden_test_window_receives_both_icons_and_only_a_normal_close() -> io::Result<()> {
        let app = Workspace::open(std::process::id(), &std::env::current_exe()?)?;
        let hwnd = super::super::window()?;
        let mut icons = Icons::new(None);
        icons.known.push(hwnd);
        icons.apply(&app);
        unsafe {
            for (kind, icon) in [
                (ICON_SMALL, icons.current.small),
                (ICON_BIG, icons.current.large),
            ] {
                assert!(!icon.is_null());
                assert_eq!(
                    SendMessageW(hwnd, WM_GETICON, kind as usize, 0),
                    icon as isize
                );
            }
            let style = GetWindowLongW(hwnd, GWL_STYLE);
            SetWindowLongW(hwnd, GWL_STYLE, style | WS_DISABLED as i32);
            assert!(!app.request_close(&[hwnd]));
            SetWindowLongW(hwnd, GWL_STYLE, style);
            assert!(app.request_close(&[hwnd]));
            let mut msg = MSG::default();
            assert_ne!(
                PeekMessageW(&mut msg, hwnd, WM_CLOSE, WM_CLOSE, PM_REMOVE),
                0
            );
            assert_ne!(DestroyWindow(hwnd), 0);
        }
        Ok(())
    }
}
