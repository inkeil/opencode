//! Shared by the Windows build's title, draft, connection and About views.
//! The launcher publishes one atomic local snapshot. No requests, settings
//! writes or polling timers are needed while these surfaces are hidden.
use crate::palette::Pal;
#[path = "prism_mark.rs"]
mod prism_mark;
use rune::{El, TextStyle, el, row, text};
use std::{
    cell::RefCell,
    fs::File,
    io::Read,
    path::PathBuf,
    sync::{Arc, OnceLock},
    time::{Duration, Instant},
};

pub struct Display {
    source: Vec<u8>,
    pub fields: serde_json::Value,
    logo: Option<rune::Image>,
}

impl Display {
    fn parse(source: Vec<u8>) -> Option<Self> {
        let split = source.iter().position(|c| *c == b'\n')?;
        if split > 4096 {
            return None;
        }
        let fields: serde_json::Value = serde_json::from_slice(&source[..split]).ok()?;
        let name = fields["name"].as_str()?;
        if name.trim().is_empty()
            || name.encode_utf16().count() > 36
            || name.chars().any(char::is_control)
            || fields["version"].as_str()?.is_empty()
        {
            return None;
        }
        let bytes = &source[split + 1..];
        let logo = if (24..=131072).contains(&bytes.len())
            && bytes.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR")
            && bytes[16..24]
                .chunks_exact(4)
                .all(|n| (1..=1024).contains(&u32::from_be_bytes(n.try_into().unwrap())))
        {
            let cache = rune::ImageCache::new(Arc::new(|| {}));
            let image = cache.load_scaled(bytes.to_vec(), 72.0, 3.0);
            image.wait().ok().map(|_| image)
        } else {
            None
        };
        Some(Self { source, fields, logo })
    }

    pub fn badge(&self, p: &Pal, size: f32) -> El {
        let icon = el().size(size, size);
        if let Some(image) = &self.logo {
            return icon.pixels_fit(image.pixels(), rune::SurfaceFit::Fit);
        }
        if prism_mark::is_default(self.name()) {
            return prism_mark::mark(size);
        }
        let accent = rune::color::hex(self.fields["accent"].as_str().unwrap_or_default())
            .unwrap_or(p.q.submit);
        let ink = if accent.luminance() > 0.179 {
            rune::Color::BLACK
        } else {
            rune::Color::WHITE
        };
        let initial = self.name().trim().chars().take(1).collect::<String>();
        icon.radius(size * 0.22).fill(accent).center().child(
            text(initial).font(TextStyle::new(size * 0.48, 680.0)).color(ink),
        )
    }

    pub fn logo_png(&self) -> Option<&[u8]> {
        // Only expose the PNG that passed the size and decode checks above.
        self.logo.as_ref()?;
        self.source.splitn(2, |byte| *byte == b'\n').nth(1)
    }

    pub fn name(&self) -> &str {
        self.fields["name"].as_str().unwrap_or_default()
    }
}

fn path() -> Option<&'static PathBuf> {
    static PATH: OnceLock<Option<PathBuf>> = OnceLock::new();
    PATH.get_or_init(|| {
        std::env::var_os("PRISM_ABOUT").map(PathBuf::from).filter(|p| p.is_absolute())
    }).as_ref()
}

pub fn configured() -> bool {
    path().is_some()
}

#[derive(Default)]
struct Cache {
    next: Option<Instant>,
    display: Option<Arc<Display>>,
    revision: u64,
}

thread_local! {
    static CACHE: RefCell<Cache> = RefCell::new(Cache::default());
}

// Invalidate the cached draft only when the launcher publishes new content.
pub fn revision() -> u64 {
    let _ = current();
    CACHE.with(|cache| cache.borrow().revision)
}

// The image belongs to the Rune thread. Frames, tabs and the About page on
// that thread reuse it. Decode again only when the snapshot actually changes.
pub fn current() -> Option<Arc<Display>> {
    let path = path()?;
    CACHE.with(|cache| {
        let mut cache = cache.borrow_mut();
        let now = Instant::now();
        if cache.next.is_none_or(|next| next <= now) {
            cache.next = Some(now + Duration::from_secs(3));
            let mut bytes = Vec::new();
            if File::open(path).and_then(|f| f.take(135170).read_to_end(&mut bytes)).is_ok()
                && cache.display.as_ref().is_none_or(|d| d.source != bytes)
                && let Some(next) = Display::parse(bytes)
            {
                cache.display = Some(Arc::new(next));
                cache.revision = cache.revision.wrapping_add(1);
            }
        }
        cache.display.clone()
    })
}

// The upstream AppSpec and secondary windows borrow a static launch title.
// Keep the product ID, URI scheme and AppUserModelID separate from that label.
pub fn title() -> Option<&'static str> {
    static TITLE: OnceLock<Option<String>> = OnceLock::new();
    TITLE.get_or_init(|| {
        current().map(|d| d.name().to_owned()).or_else(|| {
            std::env::var("PRISM_WORKSPACE_NAME").ok().filter(|name| {
                !name.trim().is_empty()
                    && name.encode_utf16().count() <= 36
                    && !name.chars().any(char::is_control)
            })
        })
    }).as_deref()
}

pub fn mark(p: &Pal, width: f32, height: f32) -> Option<El> {
    let display = current();
    let size = (height * 0.76).clamp(18.0, 72.0);
    let font = (size * 0.58).clamp(14.0, 40.0);
    let name = match &display {
        Some(d) => d.name(),
        None => title()?,
    }.to_owned();
    let mut mark = row().size(width, height).center_y().justify_center().gap(size * 0.25)
        .role("img").label(name.clone());
    if let Some(d) = display {
        mark = mark.child(d.badge(p, size));
    } else if prism_mark::is_default(&name) {
        mark = mark.child(prism_mark::mark(size));
    }
    Some(
        mark.child(text(name).font(TextStyle::new(font, 650.0)).color(p.text)
            .shrink().min_w(0.0).truncate()),
    )
}
