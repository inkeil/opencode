use super::{Bootstrap, check, hash, invalid, optional_text, read, service};
use crate::Build;
use base64::{Engine, engine::general_purpose::STANDARD};
use image::{DynamicImage, ImageFormat, imageops::FilterType};
use serde::{Deserialize, Serialize};
use std::fs;
use std::io::{self, Read, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use url::Url;

const PREFIX: &str = "data:image/png;base64,";
const CACHE_LIMIT: u64 = 400_000;

// Cache only these public display fields. Never persist release manifests,
// account information or arbitrary fields from a bootstrap response.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Brand {
    pub id: String,
    pub name: String,
    pub accent: String,
    #[serde(default, deserialize_with = "optional_text")]
    pub subtitle: String,
    #[serde(default, deserialize_with = "optional_text")]
    pub vendor: String,
    #[serde(default, deserialize_with = "optional_text")]
    pub copyright: String,
    #[serde(default, deserialize_with = "optional_text")]
    logo_url: String,
    #[serde(default, deserialize_with = "optional_text")]
    icon_url: String,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Config {
    #[serde(default, deserialize_with = "optional_text")]
    pub announcement: String,
    #[serde(default)]
    pub check_updates: bool,
    pub allow_server_change: Option<bool>,
    show_templates: bool,
    show_quick_start: bool,
    color_icons: bool,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Theme {
    pub brand: Brand,
    pub config: Config,
    pub origin: String,
    pub logo: String,
    pub icon: String,
    #[serde(default)]
    pub allow_server_change: bool,
}

pub fn is_home(build: &Build, origin: &str) -> bool {
    !build.preset.is_null()
        && service(origin).is_some_and(|origin| service(&build.origin).as_ref() == Some(&origin))
}

pub fn preset(build: &Build) -> io::Result<Option<Theme>> {
    if build.preset.is_null() {
        return Ok(None);
    }
    let theme: Theme = serde_json::from_value(build.preset.clone()).map_err(|_| invalid())?;
    if theme.brand.id != build.brand_id || !is_home(build, &theme.origin) {
        return Err(invalid());
    }
    theme.validate()?;
    Ok(Some(theme))
}

pub fn locked(build: &Build) -> bool {
    !build.preset.is_null()
        && (build.preset["allowServerChange"] != true
            || load(build, &build.origin)
                .is_some_and(|t| t.config.allow_server_change == Some(false)))
}

fn directory() -> Option<PathBuf> {
    let local = PathBuf::from(std::env::var_os("LOCALAPPDATA")?);
    local.is_absolute().then(|| {
        local
            .join("OpenCode Prism")
            .join("User Data")
            .join("Display")
    })
}

// Legacy C# used Uri.AbsoluteUri (with a trailing slash) to namespace the cache.
fn cache_path(build: &Build, origin: &str) -> Option<PathBuf> {
    let key = hash(&format!("{}\n{origin}/", build.brand_id));
    Some(directory()?.join(format!("{key}.json")))
}

fn cached(build: &Build, origin: &str) -> Option<Theme> {
    let file = fs::File::open(cache_path(build, origin)?).ok()?;
    let mut bytes = Vec::new();
    file.take(CACHE_LIMIT + 1).read_to_end(&mut bytes).ok()?;
    if bytes.len() as u64 > CACHE_LIMIT {
        return None;
    }
    let mut theme: Theme = serde_json::from_slice(&bytes).ok()?;
    if theme.origin != format!("{origin}/")
        || is_home(build, origin) && theme.brand.id != build.brand_id
    {
        return None;
    }
    theme.validate().ok()?;
    theme.origin = origin.into();
    Some(theme)
}

pub fn load(build: &Build, origin: &str) -> Option<Theme> {
    let origin = service(origin)?;
    cached(build, &origin).or_else(|| {
        if is_home(build, &origin) {
            return preset(build).ok().flatten();
        }
        None
    })
}

fn store(path: &Path, bytes: &[u8]) -> io::Result<()> {
    let parent = path.parent().ok_or_else(invalid)?;
    fs::create_dir_all(parent)?;
    let mut temp = tempfile::NamedTempFile::new_in(parent)?;
    temp.write_all(bytes)?;
    temp.persist(path).map_err(|e| e.error)?;
    Ok(())
}

fn image_data(origin: &str, path: &str, prior: &str, stop: &AtomicBool) -> io::Result<String> {
    if path.is_empty() {
        return Ok(String::new());
    }
    let expected = path.strip_prefix("/api/client/logo/").ok_or_else(invalid)?;
    if expected.len() != 64 || !expected.bytes().all(|b| b.is_ascii_hexdigit()) {
        return Err(invalid());
    }
    // management.ts identifies these assets by the SHA-256 of their base64 text.
    if prior
        .strip_prefix(PREFIX)
        .is_some_and(|data| hash(data) == expected)
    {
        return Ok(prior.into());
    }
    let url = Url::parse(&format!("{origin}{path}")).map_err(|_| invalid())?;
    let mut bytes = Vec::new();
    read(url, &mut bytes, 131072, stop, None)?;
    let encoded = STANDARD.encode(bytes);
    if hash(&encoded) != expected {
        return Err(invalid());
    }
    Ok(format!("{PREFIX}{encoded}"))
}

pub fn refresh(
    build: &Build,
    origin: &str,
    data: &Bootstrap,
    stop: &AtomicBool,
) -> io::Result<Theme> {
    check(stop)?;
    let origin = service(origin).ok_or_else(invalid)?;
    if is_home(build, &origin) && data.brand.id != build.brand_id {
        return Err(invalid());
    }
    let last = load(build, &origin);
    let brand = &data.brand;
    let logo = image_data(
        &origin,
        &brand.logo_url,
        last.as_ref().map_or("", |t| &t.logo),
        stop,
    )?;
    let icon = if brand.icon_url == brand.logo_url {
        logo.clone()
    } else {
        image_data(
            &origin,
            &brand.icon_url,
            last.as_ref().map_or("", |t| &t.icon),
            stop,
        )?
    };
    let mut next = Theme {
        origin,
        brand: brand.clone(),
        config: data.config.clone(),
        logo,
        icon,
        allow_server_change: false,
    };
    next.validate()?;
    check(stop)?;
    // A read-only profile must still be able to log in.
    if last.as_ref() != Some(&next)
        && let Some(path) = cache_path(build, &next.origin)
    {
        next.origin.push('/');
        if let Ok(json) = serde_json::to_vec(&next)
            && json.len() as u64 <= CACHE_LIMIT
        {
            let _ = store(&path, &json);
        }
        next.origin.pop();
    }
    Ok(next)
}

fn valid(text: &str, limit: usize) -> bool {
    text.encode_utf16().count() <= limit && !text.chars().any(|c|
        matches!(c, '\0'..='\x1f' | '\x7f' | '\u{202a}'..='\u{202e}' | '\u{2066}'..='\u{2069}'))
}

impl Theme {
    fn validate(&self) -> io::Result<()> {
        let b = &self.brand;
        if b.name.trim().is_empty()
            || !valid(&b.name, 36)
            || !valid(&b.subtitle, 90)
            || !valid(&b.vendor, 128)
            || !valid(&b.copyright, 256)
            || !valid(&self.config.announcement, 300)
            || !b.accent.strip_prefix('#').is_some_and(|color| {
                color.len() == 6 && color.bytes().all(|b| b.is_ascii_hexdigit())
            })
            || !(b.id == "default"
                || b.id.len() == 36
                    && b.id
                        .bytes()
                        .all(|b| b == b'-' || b.is_ascii_digit() || (b'a'..=b'f').contains(&b)))
        {
            return Err(invalid());
        }
        if !self.logo.is_empty() {
            decode(&self.logo)?;
        }
        if !self.icon.is_empty() && self.icon != self.logo {
            decode(&self.icon)?;
        }
        Ok(())
    }

    pub fn logo_path(&self) -> Option<PathBuf> {
        let source = if self.logo.is_empty() {
            &self.icon
        } else {
            &self.logo
        };
        if source.is_empty() {
            return None;
        }
        let path = directory()?.join(format!("{}.png", hash(source)));
        if !path.is_file() {
            let bytes = STANDARD.decode(source.strip_prefix(PREFIX)?).ok()?;
            store(&path, &bytes).ok()?;
        }
        Some(path)
    }

    pub fn icon_path(&self) -> Option<PathBuf> {
        let source = if self.icon.is_empty() {
            &self.logo
        } else {
            &self.icon
        };
        if source.is_empty() {
            return None;
        }
        let path = directory()?.join(format!("{}-dpi.ico", hash(source)));
        if !path.is_file() {
            store(&path, &ico(decode(source).ok()?)).ok()?;
        }
        Some(path)
    }
}

fn decode(value: &str) -> io::Result<DynamicImage> {
    if value.len() > 175000 {
        return Err(invalid());
    }
    let bytes = STANDARD
        .decode(value.strip_prefix(PREFIX).ok_or_else(invalid)?)
        .map_err(|_| invalid())?;
    if !(57..=131072).contains(&bytes.len())
        || !bytes.starts_with(b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR")
        || !bytes[16..24]
            .chunks_exact(4)
            .all(|n| (1..=1024).contains(&u32::from_be_bytes(n.try_into().unwrap())))
    {
        return Err(invalid());
    }
    let mut chunks = &bytes[8..];
    loop {
        let size =
            u32::from_be_bytes(chunks.get(..4).ok_or_else(invalid)?.try_into().unwrap()) as usize;
        if size + 12 > chunks.len() || &chunks[4..8] == b"acTL" {
            return Err(invalid());
        }
        if &chunks[4..8] == b"IEND" {
            if size != 0 || chunks.len() != 12 {
                return Err(invalid());
            }
            break;
        }
        chunks = &chunks[size + 12..];
    }
    image::load_from_memory_with_format(&bytes, ImageFormat::Png).map_err(|_| invalid())
}

// Keep 32-bit DIB frames and an AND mask for legacy shell readers.
fn ico(image: DynamicImage) -> Vec<u8> {
    const SIZES: [u32; 10] = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256];
    let mut out = vec![0, 0, 1, 0, SIZES.len() as u8, 0];
    let mut offset = 6 + SIZES.len() as u32 * 16;
    for edge in SIZES {
        let len = 40 + edge * (4 * edge + edge.div_ceil(32) * 4);
        out.extend([edge as u8, edge as u8, 0, 0, 1, 0, 32, 0]);
        out.extend(len.to_le_bytes());
        out.extend(offset.to_le_bytes());
        offset += len;
    }
    for edge in SIZES {
        out.extend(40u32.to_le_bytes());
        out.extend(edge.to_le_bytes());
        out.extend((edge * 2).to_le_bytes());
        out.extend([1, 0, 32, 0, 0, 0, 0, 0]);
        out.extend((edge * edge * 4).to_le_bytes());
        out.extend([0; 16]);
        let pixels = image.resize(edge, edge, FilterType::CatmullRom).to_rgba8();
        let left = (edge - pixels.width()) / 2;
        let top = (edge - pixels.height()) / 2;
        let stride = edge.div_ceil(32) * 4;
        let mut mask = vec![0u8; (stride * edge) as usize];
        for y in 0..edge {
            for x in 0..edge {
                let [r, g, b, a] = pixels
                    .get_pixel_checked(x.wrapping_sub(left), (edge - 1 - y).wrapping_sub(top))
                    .map_or([0; 4], |p| p.0);
                out.extend([b, g, r, a]);
                if a == 0 {
                    mask[(y * stride + x / 8) as usize] |= 128 >> (x % 8);
                }
            }
        }
        out.extend(mask);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn workspace_display_omits_update_and_device_status() {
        let data: Bootstrap = serde_json::from_str(
            r##"{
            "brand":{"id":"default","name":"Demo","accent":"#123456"},
            "config":{"showTemplates":true,"showQuickStart":true,"colorIcons":false}
        }"##,
        )
        .unwrap();
        assert!(data.update.is_none());
        assert!(!data.supports_device_login);
        assert!(valid("智能体工作台", 6));
        assert!(!valid("a\u{202e}b", 10));
    }

    #[test]
    fn shell_icon_contains_taskbar_and_tray_dib_frames() {
        let bytes = ico(DynamicImage::new_rgba8(2, 1));
        assert_eq!(&bytes[..6], &[0, 0, 1, 0, 10, 0]);
        let mut cursor = 6 + 10 * 16;
        assert_eq!(bytes[6..cursor].chunks_exact(16).map(|entry| entry[0]).collect::<Vec<_>>(),
            [16, 20, 24, 32, 40, 48, 64, 96, 128, 0]);
        for entry in bytes[6..cursor].chunks_exact(16) {
            assert_eq!(
                u32::from_le_bytes(entry[12..16].try_into().unwrap()) as usize,
                cursor
            );
            assert_eq!(&bytes[cursor..cursor + 4], &40u32.to_le_bytes());
            cursor += u32::from_le_bytes(entry[8..12].try_into().unwrap()) as usize;
        }
        assert_eq!(cursor, bytes.len());
    }
}
