//! Compiled into the Windows workspace copy only. Read the launcher's small
//! public snapshot while Settings > About is visible, without network access.
use super::{
    BODY, El, NEXT_ABOUT_WAKE_KEY, Ordering, Pal, SettingsHost, TextStyle, Tx, WakeKey, col, el,
    text,
};
use std::{cell::Cell, fs::File, io::Read, path::PathBuf, sync::Arc};

#[derive(Clone)]
pub(super) struct Watch {
    path: Option<PathBuf>,
    wake: WakeKey,
    next: Cell<f64>,
    revision: u64,
    display: Option<Arc<Display>>,
}

struct Display {
    source: Vec<u8>,
    fields: serde_json::Value,
    logo: Option<rune::Image>,
}

impl Default for Watch {
    fn default() -> Self {
        Self {
            path: std::env::var_os("PRISM_ABOUT")
                .map(PathBuf::from)
                .filter(|p| p.is_absolute()),
            wake: WakeKey::new(NEXT_ABOUT_WAKE_KEY.fetch_add(2, Ordering::Relaxed)),
            next: Cell::new(0.0),
            revision: 0,
            display: None,
        }
    }
}

impl Display {
    fn parse(source: Vec<u8>) -> Option<Self> {
        let split = source.iter().position(|c| *c == b'\n')?;
        if split > 4096 {
            return None;
        }
        let fields: serde_json::Value = serde_json::from_slice(&source[..split]).ok()?;
        if fields["name"].as_str()?.is_empty() || fields["version"].as_str()?.is_empty() {
            return None;
        }
        let bytes = &source[split + 1..];
        let logo = if bytes.len() >= 24
            && bytes.len() <= 131072
            && bytes.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR")
            && bytes[16..24]
                .chunks_exact(4)
                .all(|n| (1..=1024).contains(&u32::from_be_bytes(n.try_into().unwrap())))
        {
            let cache = rune::ImageCache::new(Arc::new(|| {}));
            let image = cache.load_scaled(bytes.to_vec(), 64.0, 3.0);
            image.wait().ok().map(|_| image)
        } else {
            None
        };
        Some(Self {
            source,
            fields,
            logo,
        })
    }
}

pub(super) fn poll(s: &mut dyn SettingsHost, now: f64, tx: &mut Tx) -> bool {
    let state = &s.settings_pages().wordmark.prism;
    let Some(path) = &state.path else {
        return false;
    };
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
    let Ok(file) = File::open(path) else {
        return false;
    };
    let mut source = Vec::new();
    if file.take(135170).read_to_end(&mut source).is_err()
        || state.display.as_ref().is_some_and(|d| d.source == source)
    {
        return false;
    }
    let Some(display) = Display::parse(source) else {
        return false;
    };
    let state = &mut s.settings_pages_mut().wordmark.prism;
    state.display = Some(Arc::new(display));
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
    let accent = rune::color::hex(field("accent")).unwrap_or(p.q.submit);
    let mark = if let Some(image) = &d.logo {
        el().size(64.0, 64.0)
            .pixels_fit(image.pixels(), rune::SurfaceFit::Fit)
    } else {
        let ink = if accent.luminance() > 0.179 {
            rune::Color::BLACK
        } else {
            rune::Color::WHITE
        };
        el().size(64.0, 64.0)
            .radius(14.0)
            .fill(accent)
            .center()
            .child(
                text(name.chars().take(1).collect::<String>())
                    .font(TextStyle::new(30.0, 680.0))
                    .color(ink),
            )
    };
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
