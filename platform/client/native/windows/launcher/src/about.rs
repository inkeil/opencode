//! A per-launch snapshot for the native Settings > About page. It contains
//! only presentation fields, never a URL, credential, path, or signing key.
use crate::{
    Build, NAME,
    managed::{Theme, display_version},
};
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::json;
use std::io::{self, Write};

pub struct About {
    dir: tempfile::TempDir,
    previous: Vec<u8>,
}

impl About {
    pub fn new() -> io::Result<Self> {
        Ok(Self {
            dir: tempfile::Builder::new()
                .prefix("prism-display-")
                .tempdir()?,
            previous: vec![],
        })
    }
    pub fn file(&self) -> std::path::PathBuf {
        self.dir.path().join("about")
    }

    pub fn publish(&mut self, build: &Build, theme: Option<&Theme>) -> io::Result<()> {
        let brand = theme.map(|t| &t.brand);
        let mut bytes = serde_json::to_vec(&json!({
            "name":brand.map_or(NAME,|b|b.name.as_str()),
            "subtitle":brand.map_or("",|b|b.subtitle.as_str()),
            "accent":brand.map_or("#2261C6",|b|b.accent.as_str()),
            "vendor":brand.map_or("",|b|b.vendor.as_str()),
            "copyright":brand.map_or("",|b|b.copyright.as_str()),
            "version":display_version(&build.version), "channel":build.channel
        }))?;
        bytes.push(b'\n');
        if let Some(t) = theme {
            let logo = if t.logo.is_empty() { &t.icon } else { &t.logo };
            if let Some(data) = logo.strip_prefix("data:image/png;base64,") {
                STANDARD
                    .decode_vec(data, &mut bytes)
                    .map_err(|_| io::ErrorKind::InvalidData)?;
            }
        }
        if bytes == self.previous {
            return Ok(());
        }
        let mut tmp = tempfile::NamedTempFile::new_in(self.dir.path())?;
        tmp.write_all(&bytes)?;
        tmp.persist(self.file())?;
        self.previous = bytes;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn publishes_only_public_display_fields_and_tracks_edits() {
        let mut about = About::new().unwrap();
        let build = Build {
            version: "2.6.11".into(),
            channel: "beta".into(),
            ..Build::default()
        };
        let mut theme:Theme=serde_json::from_value(json!({
            "origin":"https://private.example",
            "brand":{"name":"甲","id":"default","vendor":"供应商","copyright":"版权","accent":"#335cff"},
            "config":{"showQuickStart":false,"showTemplates":true,"colorIcons":true},
            "logo":"","icon":""
        })).unwrap();
        for name in ["甲", "乙"] {
            theme.brand.name = name.into();
            about.publish(&build, Some(&theme)).unwrap();
            let s = std::fs::read_to_string(about.file()).unwrap();
            let v: serde_json::Value = serde_json::from_str(&s).unwrap();
            assert_eq!(v["name"], name);
            assert_eq!(v["version"], "2.6.11");
            assert_eq!(v["vendor"], "供应商");
            assert_eq!(v["copyright"], "版权");
            assert!(!s.contains("private.example"));
        }
        about.publish(&build, None).unwrap();
        assert!(
            !std::fs::read_to_string(about.file())
                .unwrap()
                .contains("供应商")
        );
    }
}
