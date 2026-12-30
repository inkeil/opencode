use super::{check, invalid, is_home, optional_text, read, service};
use crate::{Build, shell};
use base64::{Engine, engine::general_purpose::STANDARD};
use rsa::{BigUint, Pkcs1v15Sign, RsaPublicKey, traits::PublicKeyParts};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fs::{File, OpenOptions};
use std::io::{self, Read};
use std::os::windows::{ffi::OsStrExt, fs::OpenOptionsExt};
use std::path::Path;
use std::process::Command;
use std::ptr::null_mut;
use std::sync::atomic::AtomicBool;
use tempfile::TempDir;
use url::Url;
use windows_sys::Win32::Storage::FileSystem::{
    FILE_SHARE_READ, GetFileVersionInfoSizeW, GetFileVersionInfoW, VerQueryValueW,
};

#[derive(Clone, Debug, Deserialize, Serialize)]
pub struct Release {
    pub brand: Option<String>,
    pub channel: String,
    pub version: String,
    #[serde(default, deserialize_with = "optional_text")]
    pub notes: String,
    pub url: String,
    pub sha256: String,
    pub size: u64,
    pub signature: String,
}

fn version(value: &str) -> Option<[u16; 3]> {
    let mut parts = value.split('.');
    let mut result = [0; 3];
    for part in &mut result {
        let digits = parts.next()?;
        if digits.len() > 5
            || digits.len() > 1 && digits.starts_with('0')
            || !digits.bytes().all(|b| b.is_ascii_digit())
        {
            return None;
        }
        *part = digits.parse().ok()?;
        if *part == u16::MAX {
            return None;
        }
    }
    parts.next().is_none().then_some(result)
}

// Presentation only. The signed release, PE metadata and update handoff keep
// the original version, including across the first public 1.0.0 release.
pub fn display_version(value: &str) -> String {
    match version(value) {
        Some([2, 6, patch]) if patch >= 19 => format!("1.0.{}", patch - 19),
        Some([2, minor, patch]) if minor >= 7 => format!("1.{}.{patch}", minor - 6),
        Some([major, minor, patch]) if major >= 3 => format!("{}.{minor}.{patch}", major - 1),
        _ => value.to_owned(),
    }
}

pub fn newer(build: &Build, item: &Release) -> bool {
    let brand = (!build.preset.is_null()).then_some(build.brand_id.as_str());
    item.channel == build.channel
        && item.brand.as_deref() == brand
        && matches!((version(&item.version), version(&build.version)), (Some(next), Some(now)) if next > now)
}

fn product(build: &Build) -> &'static str {
    if build.preset.is_null() {
        "prism-windows-x64-v1"
    } else {
        "prism-windows-x64-v2"
    }
}

// Exact wire format of platform/release.ts. The public key is baked into the
// launcher. Release notes are display text and are never passed to a command.
pub fn verify(build: &Build, origin: &str, item: &Release) -> io::Result<()> {
    if !newer(build, item)
        || service(origin).is_none()
        || !build.preset.is_null() && !is_home(build, origin)
        || !(1..=1024 * 1024 * 1024).contains(&item.size)
        || item.sha256.len() != 64
        || !item.sha256.bytes().all(|b| b.is_ascii_hexdigit())
        || item.signature.is_empty()
        || item.signature.len() > 700
        || build.modulus.is_empty()
    {
        return Err(invalid());
    }
    // The release endpoint serves exactly the object identified by its digest.
    let sha = item.sha256.to_ascii_lowercase();
    if item.url != format!("/api/client/download/{sha}") {
        return Err(invalid());
    }
    let mut text = product(build).to_string();
    if !build.preset.is_null() {
        text.push('\n');
        text.push_str(&build.brand_id);
    }
    text.push_str(&format!(
        "\n{}\n{}\n{}\n{sha}",
        item.channel, item.version, item.size
    ));
    let decode = |s: &str| STANDARD.decode(s).map_err(|_| invalid());
    let key = RsaPublicKey::new(
        BigUint::from_bytes_be(&decode(&build.modulus)?),
        BigUint::from_bytes_be(&decode(&build.exponent)?),
    )
    .map_err(|_| invalid())?;
    if !(2048..=4096).contains(&key.n().bits()) {
        return Err(invalid());
    }
    key.verify(
        Pkcs1v15Sign::new::<Sha256>(),
        &Sha256::digest(text.as_bytes()),
        &decode(&item.signature)?,
    )
    .map_err(|_| invalid())
}

#[derive(Debug)]
pub struct Installer {
    pub version: String,
    // Drop order matters on Windows. Release the deny-write/deny-delete handle
    // before the temp directory is removed on cancellation or withdrawal.
    _verified: File,
    dir: TempDir,
}

pub fn download(
    build: &Build,
    origin: &str,
    item: &Release,
    stop: &AtomicBool,
    mut progress: impl FnMut(u8),
) -> io::Result<Installer> {
    verify(build, origin, item)?;
    let origin = service(origin).ok_or_else(invalid)?;
    let url = Url::parse(&format!("{origin}{}", item.url)).map_err(|_| invalid())?;
    let dir = tempfile::Builder::new()
        .prefix("OpenCodePrism-")
        .tempdir()?;
    let path = dir.path().join("PrismSetup.exe");
    {
        let mut output = OpenOptions::new()
            .write(true)
            .create_new(true)
            .share_mode(0)
            .open(&path)?;
        if read(url, &mut output, item.size, stop, Some(&mut progress))? != item.size {
            return Err(invalid());
        }
    }
    check(stop)?;
    // Hash the actual file under the same lock that will protect process creation.
    let mut verified = OpenOptions::new()
        .read(true)
        .share_mode(FILE_SHARE_READ)
        .open(&path)?;
    let mut hasher = Sha256::new();
    let mut buffer = vec![0u8; 65536];
    loop {
        check(stop)?;
        let len = verified.read(&mut buffer)?;
        if len == 0 {
            break;
        }
        hasher.update(&buffer[..len]);
    }
    if !item
        .sha256
        .eq_ignore_ascii_case(&format!("{:x}", hasher.finalize()))
    {
        return Err(invalid());
    }
    metadata(&path, build, &item.version)?;
    check(stop)?;
    Ok(Installer {
        version: item.version.clone(),
        _verified: verified,
        dir,
    })
}

impl Installer {
    pub fn start(self) -> io::Result<()> {
        let mut setup = Command::new(self.dir.path().join("PrismSetup.exe"));
        setup.current_dir(self.dir.path());
        if shell::registered() {
            setup.args(["/S", "/PRISMUPDATE"]);
        }
        setup.spawn()?;
        // NSIS still needs the setup image after the desktop process exits.
        let _ = self.dir.keep();
        Ok(())
    }
}

// Read the exact string resources generated by setup.nsi. Never execute a
// downloaded image to obtain its identity or version.
fn metadata(path: &Path, build: &Build, version: &str) -> io::Result<()> {
    let name: Vec<u16> = path.as_os_str().encode_wide().chain([0]).collect();
    // SAFETY: name is NUL terminated and alive through both calls. The result
    // is a DWORD-aligned buffer with at least the size requested by Windows.
    let size = unsafe { GetFileVersionInfoSizeW(name.as_ptr(), null_mut()) };
    if size == 0 || size > 1024 * 1024 {
        return Err(invalid());
    }
    let mut buffer = vec![0u32; (size as usize).div_ceil(4)];
    if unsafe { GetFileVersionInfoW(name.as_ptr(), 0, size, buffer.as_mut_ptr().cast()) } == 0 {
        return Err(invalid());
    }
    let query = |field: &str| -> io::Result<(*const u16, u32)> {
        let key: Vec<u16> = field.encode_utf16().chain([0]).collect();
        let mut ptr = null_mut();
        let mut len = 0;
        // SAFETY: the version block and field name outlive the query and all
        // uses of the returned pointer, which refers into this version block.
        let ok =
            unsafe { VerQueryValueW(buffer.as_ptr().cast(), key.as_ptr(), &mut ptr, &mut len) };
        if ok == 0 || ptr.is_null() || len == 0 {
            return Err(invalid());
        }
        Ok((ptr.cast(), len))
    };
    let (translation, bytes) = query(r"\VarFileInfo\Translation")?;
    if bytes < 4 {
        return Err(invalid());
    }
    // SAFETY: a translation pair is two WORDs. VerQueryValueW gave at least four bytes.
    let (lang, page) = unsafe {
        (
            translation.read_unaligned(),
            translation.add(1).read_unaligned(),
        )
    };
    let field = |key: &str| -> io::Result<String> {
        let (ptr, chars) = query(&format!(r"\StringFileInfo\{lang:04x}{page:04x}\{key}"))?;
        // SAFETY: for a string query VerQueryValueW returns a UTF-16 pointer
        // with length in code units including the terminating NUL.
        let text = unsafe { std::slice::from_raw_parts(ptr, chars as usize) };
        String::from_utf16(text.strip_suffix(&[0]).ok_or_else(invalid)?).map_err(|_| invalid())
    };
    let mut expected = format!("{}/{}", product(build), build.channel);
    if !build.preset.is_null() {
        expected.push('/');
        expected.push_str(&build.brand_id);
    } else if field("ProductName")? != "OpenCode Prism" {
        return Err(invalid());
    }
    if field("ProductVersion")? != version || field("Comments")? != expected {
        return Err(invalid());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn strict_windows_versions_order_numerically() {
        for invalid in [
            "1",
            "1.2",
            "1.2.3.0",
            "1.2.03",
            "1.+2.3",
            "1.2.65535",
            "1.2.3-beta",
        ] {
            assert_eq!(version(invalid), None);
        }
        assert_eq!(version("65534.0.1"), Some([65534, 0, 1]));
        assert!(version("2.6.10") > version("2.6.9"));
    }

    #[test]
    fn signed_updates_are_bound_to_the_build_and_the_home_origin() {
        use rsa::{RsaPrivateKey, rand_core::OsRng};
        let key = RsaPrivateKey::new(&mut OsRng, 2048).unwrap();
        let mut build = Build {
            channel: "stable".into(),
            version: "2.6.10".into(),
            origin: "https://updates.example.org".into(),
            modulus: STANDARD.encode(key.n().to_bytes_be()),
            exponent: STANDARD.encode(key.e().to_bytes_be()),
            ..Default::default()
        };
        let sha = super::super::hash("fixture");
        let signature = |scope: &str| {
            let text = format!("{scope}\nstable\n2.6.11\n42\n{sha}");
            STANDARD.encode(
                key.sign(Pkcs1v15Sign::new::<Sha256>(), &Sha256::digest(text))
                    .unwrap(),
            )
        };
        let mut item = Release {
            brand: None,
            channel: "stable".into(),
            version: "2.6.11".into(),
            size: 42,
            sha256: sha.clone(),
            signature: signature("prism-windows-x64-v1"),
            notes: String::new(),
            url: format!("/api/client/download/{sha}"),
        };
        assert!(verify(&build, &build.origin, &item).is_ok());
        build.brand_id = "42b428f2-61c2-426c-896b-100178132944".into();
        build.preset = serde_json::json!({});
        assert!(verify(&build, &build.origin, &item).is_err());
        item.brand = Some(build.brand_id.clone());
        assert!(verify(&build, &build.origin, &item).is_err());
        item.signature = signature(&format!("prism-windows-x64-v2\n{}", build.brand_id));
        assert!(verify(&build, &build.origin, &item).is_ok());
        assert!(verify(&build, "https://elsewhere.example.org", &item).is_err());
        item.size += 1;
        assert!(verify(&build, &build.origin, &item).is_err());
        item.size -= 1;
        item.url.push_str("?redirect=1");
        assert!(verify(&build, &build.origin, &item).is_err());
    }
}
