//! Compiled into the Windows workspace copy only. Read the launcher's small
//! public snapshot while Settings > About is visible, without network access.
use super::{
    BODY, El, NEXT_ABOUT_WAKE_KEY, Ordering, Pal, SettingsHost, TextStyle, Tx, WakeKey, col, el,
    text,
};
use opencode_ui::prism_identity::{self, Display};
use std::{cell::Cell, sync::Arc};

#[derive(Clone)]
pub(super) struct Watch {
    wake: WakeKey,
    next: Cell<f64>,
    revision: u64,
    display: Option<Arc<Display>>,
}


impl Default for Watch {
    fn default() -> Self {
        Self {
            wake: WakeKey::new(NEXT_ABOUT_WAKE_KEY.fetch_add(2, Ordering::Relaxed)),
            next: Cell::new(0.0),
            revision: 0,
            display: None,
        }
    }
}


pub(super) fn poll(s: &mut dyn SettingsHost, now: f64, tx: &mut Tx) -> bool {
    let state = &s.settings_pages().wordmark.prism;
    if !prism_identity::configured() {
        return false;
    }
    if !s.settings_open() || s.settings_pages().page != crate::pages::Page::About {
        if state.next.replace(0.0) != 0.0 {
            tx.cancel_wake(state.wake);
        }
        return false;
    }
    if now < state.next.get() {
        return false;
    }
    state.next.set(now + 3.0);
    tx.wake_at_key(state.wake, state.next.get());
    let Some(display) = prism_identity::current() else {
        return false;
    };
    if state.display.as_ref().is_some_and(|d| Arc::ptr_eq(d, &display)) {
        return false;
    }
    let state = &mut s.settings_pages_mut().wordmark.prism;
    state.display = Some(display);
    state.revision = state.revision.wrapping_add(1);
    tx.instant();
    true
}

pub(crate) fn revision(s: &dyn SettingsHost) -> u64 {
    s.settings_pages().wordmark.prism.revision
}

pub(super) fn version(s: &dyn SettingsHost, fallback: String) -> String {
    let Some(d) = &s.settings_pages().wordmark.prism.display else {
        return fallback;
    };
    let number = d.fields["version"].as_str().unwrap_or_default();
    let channel = if d.fields["channel"] == "beta" {
        "测试版"
    } else {
        "稳定版"
    };
    format!("{number} · {channel}")
}

pub(super) fn heading(s: &dyn SettingsHost, p: &Pal, intro: El, wordmark: El) -> El {
    let block = col().w_full().items_center().gap(14.0);
    let Some(d) = &s.settings_pages().wordmark.prism.display else {
        return block.child(intro).child(wordmark);
    };
    let field = |key: &str| d.fields[key].as_str().unwrap_or_default();
    let name = field("name");
    let mark = d.badge(p, 64.0);
    let mut header = block.key("prism-about").child(mark).child(
        text(name.to_owned())
            .font(TextStyle::new(24.0, 650.0).lh(32.0))
            .color(p.text)
            .align(rune::Align::Center)
            .wrap(),
    );
    for key in ["subtitle", "vendor", "copyright"] {
        let value = field(key);
        if !value.trim().is_empty() {
            header = header.child(
                text(value.to_owned())
                    .font(BODY)
                    .color(p.muted)
                    .wrap()
                    .align(rune::Align::Center),
            );
        }
    }
    let core = s.about_info().version;
    let core = if core.is_empty() {
        super::build_version()
    } else {
        &core
    };
    header
        .child(intro)
        .child(el().h(1.0).w_full().fill(p.border_muted).my(6.0))
        .child(
            text(format!("OpenCode 内核  {core}"))
                .font(TextStyle::new(14.0, 580.0))
                .color(p.text),
        )
}
