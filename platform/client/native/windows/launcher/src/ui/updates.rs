use opencode_ui::{
    palette::Pal,
    widgets::{self, BODY},
};
use rune::{El, col, el, row, text};

use super::{
    Action, Dialog, State,
    controls::{caption, heading, primary, progress, secondary},
};

pub fn footer(s: &State, p: &Pal) -> El {
    let v = &s.view;
    let mut actions = row().w_full().gap(8.0).center_y().child(
        text(&v.version)
            .font(BODY)
            .color(p.muted)
            .grow(1.0)
            .shrink()
            .truncate(),
    );
    if v.progress.is_some() {
        actions = actions.child(secondary(p, "取消下载", Action::CancelDownload, true));
    } else {
        let check = Action::Check(s.address.text.trim().into());
        let enabled = s.interactive() && !v.checking;
        actions = actions.child(secondary(
            p,
            if v.checking {
                "检查中…"
            } else {
                "检查更新"
            },
            check,
            enabled,
        ));
        if v.available {
            actions = actions.child(secondary(
                p,
                "下载并安装",
                Action::Download,
                enabled && !s.editing,
            ));
        }
    }
    let mut footer = col()
        .w_full()
        .gap(10.0)
        .child(el().w_full().h(1.0).fill(p.border_muted))
        .child(actions);
    if let Some(value) = v.progress {
        footer = footer.child(progress(p, value));
    }
    if !v.update.is_empty() {
        footer = footer.child(caption(&v.update, p.muted).role("status"));
    }
    footer
}

pub fn confirm(p: &Pal, prompt: &str) -> El {
    col()
        .key("confirm-update")
        .w_full()
        .gap(16.0)
        .child(heading("确认更新", p))
        .child(caption(prompt, p.text))
        .child(
            row()
                .w_full()
                .center_y()
                .gap(10.0)
                .child(el().grow(1.0))
                .child(secondary(p, "取消", Action::Confirm(false), true).autofocus())
                .child(primary(p, "下载并安装", Action::Confirm(true), true)),
        )
}

pub fn dialog(p: &Pal, dialog: &Dialog, percent: Option<u8>, busy: bool) -> El {
    let mut body = col()
        .key("update-dialog")
        .w_full()
        .gap(14.0)
        .child(heading(&dialog.title, p).role("status"));
    if !dialog.detail.is_empty() {
        body = body.child(
            col()
                .w_full()
                .max_h(114.0)
                .scroll(rune::ScrollSpec {
                    stick_bottom: false,
                })
                .child(caption(&dialog.detail, p.muted)),
        );
    }
    if let Some(value) = percent {
        body = body.child(progress(p, value));
    } else if busy && dialog.detail.is_empty() {
        body = body.child(widgets::status_row(p, "checking", "请稍候…"));
    }

    let mut actions = row()
        .w_full()
        .gap(10.0)
        .center_y()
        .child(el().grow(1.0))
        .child(
            secondary(p, &dialog.dismiss, Action::Close, true)
                .min_w(84.0)
                .autofocus(),
        );
    if let Some(label) = &dialog.action {
        actions = actions.child(primary(p, label, Action::Accept, !busy).min_w(100.0));
    }
    body.child(actions)
}
