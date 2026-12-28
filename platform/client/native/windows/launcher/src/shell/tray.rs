use super::{Action, CALLBACK, Workspace, wide};
use std::{ptr::null, sync::mpsc::Sender};
use windows_sys::Win32::{
    Foundation::{HWND, POINT},
    UI::{Shell::*, WindowsAndMessaging::*},
};

const OPEN: i32 = 1;
const DEVICES: i32 = 2;
const CHECK: i32 = 3;
const QUIT: i32 = 4;

pub struct Tray {
    hwnd: HWND,
    pub name: String,
    version: String,
    updates: bool,
    tx: Sender<Action>,
    added: bool,
    menu: String,
    tip: String,
    confirming: bool,
}

fn write_text(buffer: &mut [u16], text: &str) {
    let mut at = 0;
    for ch in text.chars() {
        if at + ch.len_utf16() >= buffer.len() {
            break;
        }
        at += ch.encode_utf16(&mut buffer[at..]).len();
    }
    buffer[at] = 0;
}

impl Tray {
    pub fn new(
        hwnd: HWND,
        name: String,
        version: String,
        updates: bool,
        tx: Sender<Action>,
    ) -> Self {
        Self {
            hwnd,
            name,
            version,
            updates,
            tx,
            added: false,
            menu: if updates {
                "检查更新"
            } else {
                "此服务器未启用更新"
            }
            .to_owned(),
            tip: String::new(),
            confirming: false,
        }
    }

    fn data(&self) -> NOTIFYICONDATAW {
        NOTIFYICONDATAW {
            cbSize: size_of::<NOTIFYICONDATAW>() as u32,
            hWnd: self.hwnd,
            uID: 1,
            ..Default::default()
        }
    }

    pub fn refresh(&mut self, icon: HICON) {
        let mut data = self.data();
        data.hIcon = icon;
        data.uFlags = NIF_MESSAGE | NIF_ICON | NIF_TIP;
        data.uCallbackMessage = CALLBACK;
        let mut tip = format!("{} v{}", self.name, self.version);
        if !self.tip.is_empty() {
            tip.push('\n');
            tip.push_str(&self.tip);
        }
        write_text(&mut data.szTip, &tip);
        self.added = unsafe {
            (self.added && Shell_NotifyIconW(NIM_MODIFY, &data) != 0)
                || Shell_NotifyIconW(NIM_ADD, &data) != 0
        };
    }

    pub fn ensure(&mut self, icon: HICON) {
        if !self.added {
            self.refresh(icon);
        }
    }

    pub fn status(&mut self, menu: String, tip: String, confirming: bool, icon: HICON) {
        if !self.updates {
            return;
        }
        self.menu = menu;
        self.confirming = confirming;
        if tip != self.tip {
            self.tip = tip;
            self.refresh(icon);
        }
    }

    pub fn notice(&self, text: &str) {
        let mut data = self.data();
        data.uFlags = NIF_INFO;
        data.dwInfoFlags = NIIF_INFO;
        data.Anonymous.uTimeout = 5000;
        write_text(&mut data.szInfoTitle, &self.name);
        write_text(&mut data.szInfo, text);
        unsafe {
            Shell_NotifyIconW(NIM_MODIFY, &data);
        }
    }

    fn popup(&self) -> HMENU {
        let menu = unsafe { CreatePopupMenu() };
        if menu.is_null() {
            return menu;
        }
        let item = |id: i32, text: &str, enabled: bool| {
            let flags = if text.is_empty() {
                MF_SEPARATOR
            } else if enabled {
                MF_STRING
            } else {
                MF_GRAYED
            };
            unsafe {
                AppendMenuW(
                    menu,
                    flags,
                    id as usize,
                    wide(text.replace('&', "&&")).as_ptr(),
                );
            }
        };
        item(0, &format!("{}   v{}", self.name, self.version), false);
        item(0, "", false);
        item(OPEN, "打开工作区", true);
        item(DEVICES, "管理登录设备…", true);
        item(0, "", false);
        item(CHECK, &self.menu, self.updates);
        item(0, "", false);
        item(QUIT, "退出客户端", !self.confirming);
        unsafe {
            SetMenuDefaultItem(menu, OPEN as u32, 0);
        }
        menu
    }

    pub fn click(&self, app: &Workspace, message: u32) {
        let command = match message {
            WM_LBUTTONUP => OPEN,
            WM_RBUTTONUP => unsafe {
                let mut point = POINT::default();
                if GetCursorPos(&mut point) == 0 {
                    return;
                }
                let menu = self.popup();
                if menu.is_null() {
                    return;
                }
                SetForegroundWindow(self.hwnd);
                let selected = TrackPopupMenu(
                    menu,
                    TPM_RETURNCMD | TPM_RIGHTBUTTON | TPM_NONOTIFY,
                    point.x,
                    point.y,
                    0,
                    self.hwnd,
                    null(),
                );
                DestroyMenu(menu);
                PostMessageW(self.hwnd, WM_NULL, 0, 0);
                selected
            },
            _ => return,
        };
        self.select(app, command);
    }

    fn select(&self, app: &Workspace, command: i32) {
        match command {
            OPEN if !app.show() => self.notice("工作区尚未就绪，请稍后重试。"),
            DEVICES => {
                let _ = self.tx.send(Action::Devices);
            }
            CHECK if self.updates => {
                let _ = self.tx.send(Action::Check);
            }
            QUIT if !self.confirming && !app.quit() => {
                self.notice("请返回工作区处理未保存的内容后退出。");
            }
            _ => {}
        }
    }
}

impl Drop for Tray {
    fn drop(&mut self) {
        if self.added {
            unsafe {
                Shell_NotifyIconW(NIM_DELETE, &self.data());
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::{ptr::null_mut, sync::mpsc::channel};

    #[test]
    fn native_menu_tracks_update_state_and_routes_actions() {
        let app = Workspace::open(std::process::id(), &std::env::current_exe().unwrap()).unwrap();
        for updates in [false, true] {
            let (tx, rx) = channel();
            let mut tray = Tray::new(null_mut(), "A&B".into(), "0.0.0".into(), updates, tx);
            tray.status("正在确认发布状态…".into(), String::new(), true, null_mut());
            let menu = tray.popup();
            assert!(!menu.is_null());
            unsafe {
                assert_eq!(GetMenuItemCount(menu), 8);
                assert_eq!(GetMenuDefaultItem(menu, 0, 0), OPEN as u32);
                let enabled =
                    |id: i32| GetMenuState(menu, id as u32, MF_BYCOMMAND) & MF_GRAYED == 0;
                assert!(enabled(DEVICES));
                assert_eq!(enabled(CHECK), updates);
                assert_eq!(enabled(QUIT), !updates);
                let mut text = [0; 64];
                let len = GetMenuStringW(menu, CHECK as u32, text.as_mut_ptr(), 64, MF_BYCOMMAND);
                assert_eq!(
                    String::from_utf16_lossy(&text[..len as usize]),
                    if updates {
                        "正在确认发布状态…"
                    } else {
                        "此服务器未启用更新"
                    }
                );
                DestroyMenu(menu);
            }
            tray.select(&app, DEVICES);
            tray.select(&app, CHECK);
            assert!(matches!(rx.try_recv(), Ok(Action::Devices)));
            assert_eq!(matches!(rx.try_recv(), Ok(Action::Check)), updates);
        }
    }
}
