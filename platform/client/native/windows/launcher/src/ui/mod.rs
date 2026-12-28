//! One Rune event loop per window process. The host owns the browser, downloads,
//! workspace and tray. Closing an update window leaves its background job alive.
mod controls;
mod login;
mod model;
mod updates;
mod workspace;

pub use model::*;

use std::{
    path::Path,
    sync::{
        Arc,
        mpsc::{Receiver, Sender},
    },
};

use opencode_ui::{
    palette::{Pal, pal},
    popup::{self, Popup},
    widgets,
};
use rune::{AppSpec, Color, Cx, El, Key, KeyEvent, TextEdit, Tx, col};
use rune_knobs::Knobs;

use crate::shell::{Icons, Workspace};
use controls::{caption, header};

struct State {
    view: View,
    actions: Sender<Action>,
    address: TextEdit,
    editing: bool,
    remember: bool,
    logo: Option<rune::Image>,
    window: Option<(Workspace, Icons)>,
    popup: Popup<Self>,
    knobs: Knobs,
    clock: f64,
}

fn load_logo(path: Option<&Path>) -> Option<rune::Image> {
    let png = std::fs::read(path?).ok()?;
    let cache = rune::ImageCache::new(Arc::new(|| {}));
    let image = cache.load_scaled(png, 40.0, 3.0);
    image.wait().ok()?;
    Some(image)
}

impl State {
    fn new(view: View, actions: Sender<Action>) -> Self {
        Self {
            address: TextEdit::new(&view.origin),
            logo: load_logo(view.logo.as_deref()),
            window: None,
            view,
            actions,
            editing: false,
            remember: false,
            popup: Popup::default(),
            knobs: Knobs::default(),
            clock: 0.0,
        }
    }

    fn send(&self, action: Action) {
        let _ = self.actions.send(action);
    }

    fn interactive(&self) -> bool {
        !self.view.busy && self.view.progress.is_none()
    }

    fn receive(&mut self, next: View, tx: &mut Tx) {
        // A version check or an earlier keystroke can finish while typing. Only
        // reconcile the latest edit, without replacing the field and its caret.
        if self.editing && next.origin.trim() != self.address.text.trim() {
            return;
        }
        self.editing = false;
        if next.origin.trim() != self.address.text.trim() {
            self.address = TextEdit::new(&next.origin);
            self.remember = false;
        }
        if next.remember_allowed == Some(false)
            || self.view.session.is_some() && next.session.is_none()
        {
            self.remember = false;
        }
        if next.title != self.view.title {
            tx.set_title(next.title.clone());
        }
        if next.logo != self.view.logo {
            self.logo = load_logo(next.logo.as_deref());
        }
        if next.icon != self.view.icon
            && let Some((window, icons)) = &mut self.window
        {
            icons.change(next.icon.clone());
            icons.apply(window);
        }
        if self.popup.is_open()
            && (next.session != self.view.session || next.busy || next.confirm.is_some())
        {
            popup::dismiss(self, tx);
        }
        self.view = next;
    }

    fn key(&mut self, event: &KeyEvent, tx: &mut Tx) -> bool {
        if popup::key(self, event, tx) {
            return true;
        }
        if event.key != Key::Escape {
            return false;
        }
        if self.view.dialog.is_some() {
            tx.close_window();
        } else if self.view.confirm.is_some() {
            self.send(Action::Confirm(false));
        } else if self.view.remaining.is_some() && !self.view.busy {
            self.send(Action::Cancel);
        } else {
            return false;
        }
        true
    }
}

fn colors(s: &State, cx: &Cx<State>) -> Pal {
    let mut p = *pal(cx.system_dark());
    let accent = &s.view.accent;
    if accent.len() == 7
        && accent.starts_with('#')
        && let Some(fill) = rune::color::hex(accent)
    {
        p.q.submit = fill;
        p.q.submit_text = if fill.luminance() > 0.179 {
            Color::BLACK
        } else {
            Color::WHITE
        };
    }
    p
}

fn render(s: &State, cx: &mut Cx<State>) -> El {
    let _accent = opencode_ui::enter_system_accent(cx.core.system_accent);
    let p = colors(s, cx);
    let v = &s.view;
    let mut content = col()
        .w_full()
        .max_w(480.0)
        .grow(1.0)
        .justify_center()
        .gap(if v.session.is_some() { 12.0 } else { 18.0 })
        .child(header(s, &p));
    if let Some(dialog) = &v.dialog {
        content = content.child(updates::dialog(&p, dialog, v.progress, v.busy));
    } else if let Some(prompt) = &v.confirm {
        content = content.child(updates::confirm(&p, prompt));
    } else {
        if !v.announcement.is_empty() {
            content = content.child(
                col()
                    .key("announcement")
                    .max_h(94.0)
                    .scroll(rune::ScrollSpec {
                        stick_bottom: false,
                    })
                    .child(controls::notice(&p, &v.announcement)),
            );
        }
        let body = match &v.session {
            Some(session) => workspace::panel(s, &p, session),
            None => login::panel(s, &p),
        };
        content = content.child(body);
        if !v.feedback.is_empty() {
            let status = if v.error {
                caption(&v.feedback, p.danger).role("alert")
            } else if v.busy {
                widgets::status_row(&p, "busy", &v.feedback)
            } else {
                caption(&v.feedback, p.muted).role("status")
            };
            content = content.child(status);
        }
        if v.remaining.is_none() {
            content = content.child(updates::footer(s, &p));
        }
    }

    let body = col()
        .key("content")
        .role("main")
        .label(v.title.clone())
        .w_full()
        .h_full()
        .min_h(0.0)
        .scroll(rune::ScrollSpec {
            stick_bottom: false,
        })
        .items_center()
        .px(28.0)
        .py(24.0)
        .child(content);
    col()
        .w_full()
        .h_full()
        .fill(p.bg_base)
        .child(body)
        .children(popup::view(s, &p))
}

pub fn run(initial: View, rx: Receiver<View>, tx: Sender<Action>) {
    let mut waiting_for_browser = initial.remaining.is_some();
    let size = if initial.dialog.is_some() {
        (468.0, 292.0)
    } else {
        (468.0, 492.0)
    };
    let spec = AppSpec {
        min_size: Some((408.0, 268.0)),
        families: ("Inter, Microsoft YaHei UI, Microsoft YaHei", "ui-monospace"),
        on_key: Some(State::key),
        poll: Some(|s: &mut State, now, tx| {
            s.clock = now;
            popup::poll(s, tx)
        }),
        ..AppSpec::without_init(initial.title.clone(), size, render)
    };

    let app = spec
        .with_state(State::new(initial, tx))
        .cpu_first(rune::CpuFirst::Only)
        .centered()
        .tab_visits_controls(true)
        .on_close_request(|s, _| {
            // An authenticated command may be starting the workspace. Keep
            // its host alive to receive RESULT and WINDOW before closing.
            if s.view.dialog.is_none() && s.view.session.is_some() && s.view.busy {
                rune::CloseResponse::Defer
            } else {
                rune::CloseResponse::Close
            }
        })
        .on_close(|s, _| s.send(Action::Close));
    // Rune can submit a frame before its Win32 window is visible. Wait until
    // the launch turn has finished before looking for the current process's HWND.
    let ready = app.handle();
    let app = app.on_ready(move |_| {
        ready.update(|s, _| {
            if let Ok(exe) = std::env::current_exe()
                && let Ok(window) = Workspace::open(std::process::id(), &exe)
            {
                let mut icons = Icons::new(s.view.icon.clone());
                icons.apply(&window);
                s.window = Some((window, icons));
            }
        });
    });
    // AppHandle wakes Rune only when IPC has new data, even if the window is idle.
    let handle = app.handle();
    std::thread::spawn(move || {
        for view in rx {
            // Only a successful browser return should restore a minimized window.
            // A model change, profile refresh or update must never steal focus.
            let authorized = waiting_for_browser
                && view.remaining.is_none()
                && view.session.is_some()
                && view.dialog.is_none();
            waiting_for_browser = view.remaining.is_some();
            handle.update(move |s, tx| s.receive(view, tx));
            if authorized {
                handle.focus();
            }
        }
        handle.quit();
    });
    app.run();
}
