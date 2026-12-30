use opencode_ui::{
    palette::{Pal, kit},
    widgets::{self, BODY, BODY_MED},
};
use rune::{Color, El, TextStyle, Tx, col, el, row, text};
use rune_kit::ButtonVariant;

use super::{Action, State};

#[path = "prism_mark.rs"]
mod prism_mark;

pub fn caption(label: &str, ink: Color) -> El {
    text(label).font(BODY).color(ink).wrap()
}

pub fn heading(label: &str, p: &Pal) -> El {
    text(label)
        .font(TextStyle::new(19.0, 600.0).lh(28.0))
        .color(p.text)
        .wrap()
}

pub fn progress(p: &Pal, percent: u8) -> El {
    row()
        .key("progress")
        .role("progressbar")
        .label(format!("更新进度 {}%", percent.min(100)))
        .w_full()
        .h(5.0)
        .radius(3.0)
        .fill(p.layer3)
        .child(
            el().w_frac(f32::from(percent.min(100)) / 100.0)
                .h(5.0)
                .radius(3.0)
                .fill(p.q.submit),
        )
}

pub fn primary(p: &Pal, label: &str, action: Action, enabled: bool) -> El {
    let button = row()
        .key(label)
        .role("button")
        .label(label)
        .focusable(true)
        .center()
        .radius(7.0)
        .h(38.0)
        .px(16.0)
        .child(
            text(label)
                .font(BODY_MED)
                .color(widgets::submit_ink(p, p.bg_base, enabled)),
        )
        .on_press(move |s: &mut State, _: &mut Tx| {
            if enabled {
                s.send(action.clone());
            }
        });
    widgets::submit_surface(button, p, enabled)
}

pub fn secondary(p: &Pal, label: &str, action: Action, enabled: bool) -> El {
    let button = widgets::button(label.to_owned(), ButtonVariant::Neutral)
        .disabled(!enabled)
        .on_press(move |s: &mut State, tx: &mut Tx| {
            if enabled {
                if matches!(action, Action::Close) {
                    tx.close_window();
                } else {
                    s.send(action.clone());
                }
            }
        })
        .build(&kit(p))
        .key(label)
        .min_h(32.0);
    widgets::not_allowed(button, !enabled)
}

pub fn header(s: &State, p: &Pal) -> El {
    let name = s.view.name.trim();
    let logo = match &s.logo {
        Some(img) => el()
            .size(40.0, 40.0)
            .pixels_fit(img.pixels(), rune::SurfaceFit::Fit),
        None if !prism_mark::is_default(name) => el()
            .size(40.0, 40.0)
            .radius(10.0)
            .fill(p.q.submit)
            .center()
            .child(
                text(name.chars().take(1).collect::<String>())
                    .font(TextStyle::new(21.0, 680.0))
                    .color(p.q.submit_text),
            ),
        None => prism_mark::mark(40.0),
    };
    let name = match s.view.name.trim() {
        "" => crate::NAME,
        name => name,
    };
    let mut brand = col().min_w(0.0).shrink().gap(2.0).child(
        text(name)
            .font(TextStyle::new(21.0, 600.0).lh(29.0))
            .color(p.text)
            .truncate(),
    );
    if !s.view.subtitle.is_empty() {
        brand = brand.child(caption(&s.view.subtitle, p.muted));
    }
    row()
        .key("brand")
        .w_full()
        .gap(12.0)
        .center_y()
        .child(logo)
        .child(brand)
}

pub fn notice(p: &Pal, words: &str) -> El {
    col()
        .w_full()
        .px(12.0)
        .py(10.0)
        .radius(8.0)
        .fill(p.layer2)
        .child(caption(words, p.text))
}
