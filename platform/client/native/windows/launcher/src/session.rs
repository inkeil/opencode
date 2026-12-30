//! The on-disk format and DPAPI entropy are shared with the 2.6.11 Windows client.
//! Neither the view nor any command line receives account credentials.
use crate::{Build, managed};
use serde_json::{Value, json};
use std::{
    fs::{self, OpenOptions},
    io::{self, Read, Write},
    os::windows::fs::OpenOptionsExt,
    path::PathBuf,
    time::{SystemTime, UNIX_EPOCH},
};
use windows_sys::Win32::{
    Foundation::LocalFree,
    Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    },
    Storage::FileSystem::{DELETE, FILE_FLAG_DELETE_ON_CLOSE},
};

pub fn millis() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn ticks() -> u64 {
    621355968000000000 + millis() * 10_000
}

fn protect(bytes: &[u8], context: &str, encrypt: bool) -> io::Result<Vec<u8>> {
    let input = |data: &[u8]| CRYPT_INTEGER_BLOB {
        cbData: data.len() as u32,
        pbData: data.as_ptr().cast_mut(),
    };
    let source = input(bytes);
    let entropy = input(context.as_bytes());
    let mut output = CRYPT_INTEGER_BLOB::default();
    // Both input buffers live through the call. Only DPAPI owns the returned allocation.
    unsafe {
        let ok = if encrypt {
            CryptProtectData(
                &source,
                std::ptr::null(),
                &entropy,
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        } else {
            CryptUnprotectData(
                &source,
                std::ptr::null_mut(),
                &entropy,
                std::ptr::null(),
                std::ptr::null(),
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output,
            )
        };
        if ok == 0 {
            return Err(io::Error::last_os_error());
        }
        let data = std::slice::from_raw_parts(output.pbData, output.cbData as usize).to_vec();
        LocalFree(output.pbData.cast());
        Ok(data)
    }
}

pub struct Sessions {
    pub directory: PathBuf,
    pub failed: bool,
    pub build: Build,
}

const DEVICE: &str = "device.dat";
const UPDATE: &str = "pending-update.dat";
const TEN_MINUTES: u64 = 600 * 10_000_000;

fn valid(device: &Value) -> bool {
    device["refreshToken"].as_str().is_some_and(|s| {
        s.len() == 64
            && s.bytes()
                .all(|b| b.is_ascii_hexdigit() && !b.is_ascii_uppercase())
    }) && device["expires"]
        .as_u64()
        .is_some_and(|expires| expires > millis())
}

impl Sessions {
    fn entropy(&self, kind: &str, scope: &str) -> String {
        let purpose = if kind == DEVICE {
            "device v1"
        } else {
            "update"
        };
        format!(
            "Prism {purpose}\n{}\n{}\n{scope}",
            self.build.brand_id, self.build.channel
        )
    }

    pub fn clear(&self, name: &str) -> io::Result<()> {
        match fs::remove_file(self.directory.join(name)) {
            Err(e) if e.kind() == io::ErrorKind::NotFound => Ok(()),
            result => result,
        }
    }

    pub fn clear_handoff(&self) {
        let _ = self.clear(UPDATE);
    }

    fn read(&self, name: &str, scope: &str) -> Option<Value> {
        let mut options = OpenOptions::new();
        options.read(true);
        if name == UPDATE {
            options
                .access_mode(0x80000000 | DELETE)
                .share_mode(0)
                .custom_flags(FILE_FLAG_DELETE_ON_CLOSE);
        }
        let file = options.open(self.directory.join(name)).ok()?;
        let mut bytes = Vec::new();
        file.take(65537).read_to_end(&mut bytes).ok()?;
        if bytes.len() > 65536 {
            return None;
        }
        // 2.6.18 binds its one-use handoff to the signed migration installer.
        // The installed program is 1.0.0. Reuse the same locked bytes and keep
        // the brand, channel, origin and ten-minute expiry checks intact.
        let decrypt = |version| protect(&bytes, &self.entropy(name, version), false).ok();
        let data = decrypt(scope).or_else(|| {
            if name == UPDATE && scope == "1.0.0" && !self.build.preset.is_null() {
                decrypt("2.6.19")
            } else {
                None
            }
        })?;
        serde_json::from_slice(&data).ok()
    }

    fn write(&self, name: &str, scope: &str, item: &Value) -> io::Result<()> {
        let bytes = serde_json::to_vec(item)?;
        if bytes.len() > 16384 {
            return Err(io::ErrorKind::InvalidData.into());
        }
        let blob = protect(&bytes, &self.entropy(name, scope), true)?;
        fs::create_dir_all(&self.directory)?;
        let mut temp = tempfile::NamedTempFile::new_in(&self.directory)?;
        temp.write_all(&blob)?;
        temp.as_file().sync_all()?;
        let path = self.directory.join(name);
        if name == UPDATE {
            temp.persist_noclobber(path)?;
        } else {
            temp.persist(path)?;
        }
        Ok(())
    }

    pub fn device(&mut self, save: bool, entry: &Value, origin: &str) {
        if origin.is_empty() || entry["origin"].as_str() != Some(origin) {
            return;
        }
        let result = if !save {
            self.clear(DEVICE)
        } else if valid(&entry["device"]) {
            self.write(DEVICE, origin, entry)
        } else {
            Err(io::ErrorKind::InvalidData.into())
        };
        self.failed = result.is_err();
        if self.failed {
            let _ = self.clear(DEVICE);
        }
    }

    pub fn save_handoff(&self, mut entry: Value, origin: &str, version: &str) -> bool {
        if entry["origin"].as_str() != Some(origin)
            || managed::service(origin).is_none()
            || !entry["account"].is_object()
        {
            return false;
        }
        entry["deadline"] = json!(ticks() + TEN_MINUTES);
        self.write(UPDATE, version, &entry).is_ok()
    }

    pub fn resume(&self, origin: &str, update: bool) -> Option<Value> {
        if update {
            let entry = self.read(UPDATE, &self.build.version);
            self.clear_handoff();
            if let Some(item) = entry {
                let now = ticks();
                if item["deadline"]
                    .as_u64()
                    .is_some_and(|t| now < t && t <= now + TEN_MINUTES)
                    && item["account"].is_object()
                    && item["origin"].as_str() == Some(origin)
                    && managed::service(origin).is_some()
                {
                    return Some(
                        json!({"action":"resume","origin":origin,"account":item["account"]}),
                    );
                }
            }
        }
        managed::service(origin)?;
        let item = self.read(DEVICE, origin)?;
        if item["origin"].as_str() != Some(origin) || !valid(&item["device"]) {
            let _ = self.clear(DEVICE);
            return None;
        }
        Some(json!({"action":"resumeDevice","origin":origin,"device":item["device"]}))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn device_rotation_and_one_shot_upgrade() {
        let tmp = tempfile::tempdir().unwrap();
        let mut sessions = Sessions {
            directory: tmp.path().into(),
            build: Build::default(),
            failed: false,
        };
        let origin = "https://client.example";
        let entry = json!({"origin":origin,"device":{"refreshToken":"a".repeat(64),"expires":millis()+90000,"model":"demo","space":1}});
        sessions.device(true, &entry, origin);
        assert!(!sessions.failed);
        assert!(sessions.resume("https://other.example", false).is_none());
        assert_eq!(
            sessions.resume(origin, false).unwrap()["device"],
            entry["device"]
        );
        sessions.build.channel = "beta".into();
        assert!(sessions.resume(origin, false).is_none());
        sessions.build.channel.clear();
        sessions.device(false, &entry, origin);
        assert!(sessions.resume(origin, false).is_none());
        let transfer = json!({"origin":origin,"account":{"space":3,"model":"example"}});
        assert!(sessions.save_handoff(transfer.clone(), origin, "2.6.12"));
        assert!(sessions.resume(origin, true).is_none());
        sessions.build.version = "2.6.12".into();
        assert!(sessions.save_handoff(transfer.clone(), origin, "2.6.12"));
        assert_eq!(
            sessions.resume(origin, true).unwrap()["account"],
            transfer["account"]
        );
        assert!(sessions.resume(origin, true).is_none());
    }
}
