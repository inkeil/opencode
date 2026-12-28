use serde::{Deserialize, Serialize};
use std::path::PathBuf;

/// Only presentation data crosses into the window. Credentials, authorization links
/// and signed installer metadata remain with the controller.
#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct View {
    pub title: String,
    pub name: String,
    pub subtitle: String,
    pub announcement: String,
    pub accent: String,
    pub logo: Option<PathBuf>,
    pub icon: Option<PathBuf>,
    pub origin: String,
    pub locked: bool,
    pub remember_allowed: Option<bool>,
    pub remaining: Option<u64>,
    pub session: Option<serde_json::Value>,
    pub busy: bool,
    pub feedback: String,
    pub error: bool,
    pub version: String,
    pub checking: bool,
    pub update: String,
    pub available: bool,
    pub confirm: Option<String>,
    pub progress: Option<u8>,
    pub dialog: Option<Dialog>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Dialog {
    pub title: String,
    pub detail: String,
    pub action: Option<String>,
    pub dismiss: String,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub enum Action {
    Address(String),
    Login { origin: String, remember: bool },
    Reopen,
    Copy,
    Cancel,
    Select { space: i64, model: String },
    Enter,
    Logout,
    Check(String),
    Download,
    Confirm(bool),
    CancelDownload,
    Accept,
    Close,
}
