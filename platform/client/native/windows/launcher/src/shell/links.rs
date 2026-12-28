//! NSIS owns the install location and product marker. Only change shortcuts
//! that still belong to that install, preserving the original .NET digest format.
use super::wide;
use regex::Regex;
use sha2::{Digest, Sha256};
use std::{
    fs, io,
    os::windows::{ffi::OsStringExt, fs::MetadataExt},
    path::{Path, PathBuf},
    ptr::{null, null_mut},
};
use windows::{
    Win32::{
        System::Com::{CLSCTX_INPROC_SERVER, CoCreateInstance, IPersistFile, STGM_READ},
        UI::Shell::{IShellLinkW, ShellLink},
    },
    core::{Interface, PCWSTR},
};
use windows_sys::{
    Win32::{
        Foundation::{ERROR_FILE_NOT_FOUND, ERROR_SUCCESS},
        Storage::FileSystem::FILE_ATTRIBUTE_REPARSE_POINT,
        System::{
            Com::{COINIT_APARTMENTTHREADED, CoInitializeEx, CoUninitialize},
            Registry::*,
            WindowsProgramming::GetPrivateProfileStringW,
        },
        UI::Shell::{
            CSIDL_DESKTOPDIRECTORY, CSIDL_PROGRAMS, SHCNE_CREATE, SHCNE_DELETE, SHCNE_UPDATEITEM,
            SHCNF_PATHW, SHChangeNotify, SHGetFolderPathW,
        },
    },
    core::w,
};

const DEFAULT_NAME: &str = "OpenCode Prism";
const PRODUCT: &str = "{D8343118-294F-40EF-B6AD-335959A143F0}";

#[derive(Clone, Copy, PartialEq, Eq)]
pub enum LinkMode {
    Install,
    Refresh,
    Remove,
}

struct Key(HKEY);

impl Drop for Key {
    fn drop(&mut self) {
        unsafe {
            RegCloseKey(self.0);
        }
    }
}

impl Key {
    fn open(access: u32) -> io::Result<(Self, PathBuf)> {
        let mut key = null_mut();
        let result = unsafe {
            RegOpenKeyExW(
                HKEY_CURRENT_USER,
                w!(r"Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenCodePrism"),
                0,
                KEY_QUERY_VALUE | access,
                &mut key,
            )
        };
        if result != ERROR_SUCCESS {
            return Err(io::Error::from_raw_os_error(result as i32));
        }
        let key = Key(key);
        let root = key.get("InstallLocation")?.ok_or(io::ErrorKind::NotFound)?;
        let exe = entry(
            Path::new(&root),
            &key.get("MainExe")?.unwrap_or_else(|| "Prism.exe".into()),
        )?;
        if !exe
            .as_os_str()
            .eq_ignore_ascii_case(std::env::current_exe()?.as_os_str())
        {
            return Err(io::ErrorKind::PermissionDenied.into());
        }
        Ok((key, exe))
    }

    fn get(&self, name: &str) -> io::Result<Option<String>> {
        let mut data = vec![0u16; 32768];
        let mut size = size_of_val(data.as_slice()) as u32;
        let result = unsafe {
            RegGetValueW(
                self.0,
                null(),
                wide(name).as_ptr(),
                RRF_RT_REG_SZ,
                null_mut(),
                data.as_mut_ptr().cast(),
                &mut size,
            )
        };
        match result {
            ERROR_FILE_NOT_FOUND => Ok(None),
            ERROR_SUCCESS => {
                let len = data
                    .iter()
                    .position(|c| *c == 0)
                    .ok_or(io::ErrorKind::InvalidData)?;
                Ok(Some(
                    String::from_utf16(&data[..len]).map_err(io::Error::other)?,
                ))
            }
            _ => Err(io::Error::from_raw_os_error(result as i32)),
        }
    }

    fn set(&self, name: &str, value: &str) -> io::Result<()> {
        let data = wide(value);
        let result = unsafe {
            RegSetValueExW(
                self.0,
                wide(name).as_ptr(),
                0,
                REG_SZ,
                data.as_ptr().cast(),
                size_of_val(data.as_slice()) as u32,
            )
        };
        if result != ERROR_SUCCESS {
            return Err(io::Error::from_raw_os_error(result as i32));
        }
        Ok(())
    }
}

pub fn registered() -> bool {
    Key::open(0).is_ok()
}

fn filename(name: &str) -> String {
    let forbidden = Regex::new(r#"[\\/:*?"<>|\p{Cc}\p{Cf}%]"#).unwrap();
    let reserved = Regex::new(r"(?i)^(CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³])(\.|$)").unwrap();
    let clean = forbidden.replace_all(name, "_");
    let safe = clean.trim().trim_end_matches(['.', ' ']);
    if safe.is_empty() || reserved.is_match(safe) {
        return DEFAULT_NAME.to_owned();
    }
    safe.to_owned()
}

fn digest(path: &Path) -> io::Result<String> {
    let mut hasher = Sha256::new();
    io::copy(&mut fs::File::open(path)?, &mut hasher)?;
    Ok(hasher
        .finalize()
        .iter()
        .map(|b| format!("{b:02X}"))
        .collect::<Vec<_>>()
        .join("-"))
}

fn notify(event: u32, path: &Path) {
    unsafe {
        SHChangeNotify(
            event as i32,
            SHCNF_PATHW,
            wide(path).as_ptr().cast(),
            null(),
        );
    }
}

fn entry(root: &Path, name: &str) -> io::Result<PathBuf> {
    if !name.ends_with(".exe") || name.contains(['/', '\\', ':']) || name.len() > 100 {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(root.join(name))
}

fn link() -> io::Result<IShellLinkW> {
    unsafe { CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).map_err(io::Error::other) }
}

fn save_link(path: &Path, target: &Path, icon: &Path) -> io::Result<()> {
    let directory = target.parent().ok_or(io::ErrorKind::InvalidInput)?;
    let shell = link()?;
    unsafe {
        shell.SetPath(PCWSTR(wide(target).as_ptr()))?;
        shell.SetWorkingDirectory(PCWSTR(wide(directory).as_ptr()))?;
        shell.SetIconLocation(PCWSTR(wide(icon).as_ptr()), 0)?;
        shell
            .cast::<IPersistFile>()?
            .Save(PCWSTR(wide(path).as_ptr()), true)?;
    }
    Ok(())
}

fn owned(path: &Path, target: &Path, stored: Option<&str>) -> io::Result<bool> {
    let stored = stored.filter(|hash| !hash.is_empty());
    if let Some(hash) = stored
        && hash != digest(path)?
    {
        return Ok(false);
    }
    let shell = link()?;
    let mut buf = vec![0u16; 32768];
    let value = |data: &[u16]| {
        let len = data.iter().position(|c| *c == 0).unwrap_or(data.len());
        std::ffi::OsString::from_wide(&data[..len])
    };
    unsafe {
        shell
            .cast::<IPersistFile>()?
            .Load(PCWSTR(wide(path).as_ptr()), STGM_READ)?;
        shell.GetPath(&mut buf, null_mut(), 0)?;
        if !value(&buf).eq_ignore_ascii_case(target.as_os_str()) {
            return Ok(false);
        }
        shell.GetArguments(&mut buf)?;
        if buf[0] != 0 {
            return Ok(false);
        }
        if stored.is_some() {
            return Ok(true);
        }
        // Old NSIS installs had no hash. Only accept the original plain link.
        let mut index = 0;
        shell.GetIconLocation(&mut buf, &mut index)?;
        if buf[0] != 0 || index != 0 || shell.GetHotkey()? != 0 {
            return Ok(false);
        }
        shell.GetDescription(&mut buf)?;
        if buf[0] != 0 {
            return Ok(false);
        }
        shell.GetWorkingDirectory(&mut buf)?;
        Ok(buf[0] == 0
            || target
                .parent()
                .is_some_and(|dir| value(&buf).eq_ignore_ascii_case(dir.as_os_str())))
    }
}

struct Install<'a> {
    mode: LinkMode,
    target: &'a Path,
    name: String,
    icon: &'a Path,
}

impl Install<'_> {
    fn shortcut(&self, key: &Key, slot: &str, folder_id: u32) -> io::Result<()> {
        let mut buf = [0u16; 260];
        if unsafe {
            SHGetFolderPathW(
                null_mut(),
                folder_id as i32,
                null_mut(),
                0,
                buf.as_mut_ptr(),
            )
        } != 0
        {
            return Ok(());
        }
        let len = buf
            .iter()
            .position(|c| *c == 0)
            .ok_or(io::ErrorKind::InvalidData)?;
        let folder = PathBuf::from(std::ffi::OsString::from_wide(&buf[..len]));
        if !folder.is_absolute() || !folder.is_dir() {
            return Ok(());
        }
        let saved = key.get(&format!("{slot}Link"))?;
        if saved.is_none() && self.mode == LinkMode::Refresh {
            return Ok(());
        }
        let name = saved.as_deref().unwrap_or(DEFAULT_NAME);
        if filename(name) != name {
            return Ok(());
        }
        let old = folder.join(format!("{name}.lnk"));
        let mut next = folder.join(format!("{}.lnk", self.name));
        let mut new_name = self.name.as_str();
        let existed = match fs::symlink_metadata(&old) {
            Ok(meta)
                if meta.is_file() && meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT == 0 =>
            {
                true
            }
            Ok(_) => return Ok(()),
            Err(e) if e.kind() == io::ErrorKind::NotFound => false,
            Err(e) => return Err(e),
        };
        if !existed && (saved.is_some() || self.mode != LinkMode::Install) {
            return Ok(());
        }
        let icon = self.icon.to_str().ok_or(io::ErrorKind::InvalidData)?;
        if existed {
            let stored = key.get(&format!("{slot}Digest"))?;
            let current = owned(&old, self.target, stored.as_deref())?;
            if !current {
                if self.mode != LinkMode::Install {
                    return Ok(());
                }
                let Some(previous) = key.get("PreviousMainExe")?.filter(|s| !s.is_empty()) else {
                    return Ok(());
                };
                let root = self.target.parent().ok_or(io::ErrorKind::InvalidInput)?;
                if !owned(&old, &entry(root, &previous)?, stored.as_deref())? {
                    return Ok(());
                }
            }
            if self.mode == LinkMode::Remove {
                fs::remove_file(&old)?;
                notify(SHCNE_DELETE, &old);
                return Ok(());
            }
            if current
                && saved.as_deref() == Some(&self.name)
                && key.get(&format!("{slot}Icon"))?.as_deref() == Some(icon)
            {
                return Ok(());
            }
        }
        let mut replace = existed && old.as_os_str().eq_ignore_ascii_case(next.as_os_str());
        if !replace && next.try_exists()? {
            // Preserve a conflicting user shortcut. Keep our verified link usable
            // under its previous name when the application executable moves.
            if !existed || self.mode != LinkMode::Install {
                return Ok(());
            }
            next = old.clone();
            new_name = name;
            replace = true;
        }
        let temp = tempfile::Builder::new()
            .suffix(".lnk")
            .tempfile_in(&folder)?
            .into_temp_path();
        save_link(&temp, self.target, self.icon)?;
        let hash = digest(&temp)?;
        if replace {
            temp.persist(&next)?;
        } else {
            temp.persist_noclobber(&next)?;
        }
        key.set(&format!("{slot}Link"), new_name)?;
        key.set(&format!("{slot}Digest"), &hash)?;
        key.set(&format!("{slot}Icon"), icon)?;
        notify(
            if replace {
                SHCNE_UPDATEITEM
            } else {
                SHCNE_CREATE
            },
            &next,
        );
        if existed && !replace {
            fs::remove_file(&old)?;
            notify(SHCNE_DELETE, &old);
        }
        Ok(())
    }
}

/// Refresh callers have already authenticated the embedded home origin and brand ID.
pub fn sync_links(mode: LinkMode, name: &str, vendor: &str, icon: Option<&Path>) -> bool {
    let Ok((key, target)) = Key::open(KEY_SET_VALUE) else {
        return false;
    };
    let Some(root) = target.parent() else {
        return false;
    };
    let marker = root.join(".prism-install.ini");
    let mut id = [0u16; 80];
    let len = unsafe {
        GetPrivateProfileStringW(
            w!("Install"),
            w!("Product"),
            w!(""),
            id.as_mut_ptr(),
            id.len() as u32,
            wide(marker).as_ptr(),
        )
    };
    if !id[..len as usize]
        .iter()
        .copied()
        .eq(PRODUCT.encode_utf16())
    {
        return false;
    }
    let icon = if mode == LinkMode::Refresh {
        icon.unwrap_or(&target)
    } else {
        &target
    };
    if mode != LinkMode::Remove {
        let display = format!("{},0", icon.display());
        if mode == LinkMode::Refresh
            && key.get("DisplayName").ok().flatten().as_deref() == Some(name)
            && key.get("DisplayIcon").ok().flatten().as_deref() == Some(&display)
            && key.get("Publisher").ok().flatten().as_deref() == Some(vendor)
        {
            return true;
        }
        if key.set("DisplayName", name).is_err()
            || key.set("DisplayIcon", &display).is_err()
            || key.set("Publisher", vendor).is_err()
        {
            return false;
        }
    }
    // A redirected or read-only Desktop must not prevent a Start menu refresh.
    let install = Install {
        mode,
        target: &target,
        name: filename(name),
        icon,
    };
    let apartment = unsafe { CoInitializeEx(null(), COINIT_APARTMENTTHREADED as u32) };
    if apartment >= 0 {
        for (slot, folder) in [
            ("Desktop", CSIDL_DESKTOPDIRECTORY),
            ("Start", CSIDL_PROGRAMS),
        ] {
            let _ = install.shortcut(&key, slot, folder);
        }
        unsafe {
            CoUninitialize();
        }
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn brand_name_is_one_windows_filename() {
        assert_eq!(filename("  A/B:文%... "), "A_B_文_");
        assert_eq!(filename(".."), DEFAULT_NAME);
        assert_eq!(filename("com¹.txt"), DEFAULT_NAME);
        assert_eq!(filename("a\u{202e}b"), "a_b");
    }

    #[test]
    fn only_unchanged_links_are_owned() -> io::Result<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("测试.lnk");
        let target = std::env::current_exe()?;
        assert!(unsafe { CoInitializeEx(null(), COINIT_APARTMENTTHREADED as u32) } >= 0);
        {
            let temp = tempfile::Builder::new()
                .suffix(".lnk")
                .tempfile_in(dir.path())?
                .into_temp_path();
            save_link(&temp, &target, &target)?;
            let hash = digest(&temp)?;
            assert_eq!(hash.len(), 95);
            temp.persist_noclobber(&path)?;
            assert!(owned(&path, &target, Some(&hash))?);
            assert!(!owned(&path, &dir.path().join("Other.exe"), Some(&hash))?);
            assert!(!owned(&path, &target, None)?);

            let plain = link()?;
            let persist = plain.cast::<IPersistFile>()?;
            unsafe {
                plain.SetPath(PCWSTR(wide(&target).as_ptr()))?;
                persist.Save(PCWSTR(wide(&path).as_ptr()), true)?;
            }
            assert!(owned(&path, &target, None)?);
            assert!(!owned(&path, &target, Some(&hash))?);
            unsafe {
                plain.SetArguments(PCWSTR(w!("--changed")))?;
                persist.Save(PCWSTR(wide(&path).as_ptr()), true)?;
            }
            assert!(!owned(&path, &target, None)?);
            assert!(!owned(&path, &target, Some(&digest(&path)?))?);
        }
        unsafe {
            CoUninitialize();
        }
        Ok(())
    }
}
