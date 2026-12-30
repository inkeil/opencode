//! Public desktop endpoints. This client has neither an account session nor a
//! cookie jar. A bootstrap response cannot change the release verification key.
mod branding;
mod installer;

pub use branding::{Brand, Config, Theme, is_home, load, locked, preset, refresh};
pub use installer::{Installer, Release, download, newer, verify};

use crate::Build;
use reqwest::{Client, StatusCode, redirect::Policy};
use serde::{Deserialize, Deserializer, Serialize};
use sha2::{Digest, Sha256};
use std::io::{self, Write};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use url::Url;

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Bootstrap {
    pub brand: Brand,
    pub config: Config,
    #[serde(default)]
    pub supports_device_login: bool,
    pub update: Option<Release>,
}

// Older Windows caches sometimes contain JSON null for optional text.
fn optional_text<'de, D: Deserializer<'de>>(de: D) -> Result<String, D::Error> {
    Ok(Option::<String>::deserialize(de)?.unwrap_or_default())
}

fn invalid() -> io::Error {
    io::ErrorKind::InvalidData.into()
}

fn check(stop: &AtomicBool) -> io::Result<()> {
    if stop.load(Ordering::Acquire) {
        return Err(io::ErrorKind::Interrupted.into());
    }
    Ok(())
}

fn hash(data: &str) -> String {
    format!("{:x}", Sha256::digest(data.as_bytes()))
}

fn loopback(url: &Url) -> bool {
    matches!(url.host_str(), Some("localhost" | "127.0.0.1" | "[::1]"))
}

/// Return the canonical origin used by account.ts and DPAPI.
pub fn service(value: &str) -> Option<String> {
    let (_, rest) = value.split_once("://")?;
    let authority = rest.strip_suffix('/').unwrap_or(rest);
    if value.len() > 2048
        || value.chars().any(|c| c.is_whitespace() || c.is_control())
        || authority.contains(['@', '/', '\\', '?', '#'])
        || authority.ends_with(':')
    {
        return None;
    }
    let url = Url::parse(value).ok()?;
    if !url.has_host()
        || url.port() == Some(0)
        || !(url.scheme() == "https" || url.scheme() == "http" && loopback(&url))
    {
        return None;
    }
    Some(url.origin().ascii_serialization())
}

pub fn trusted_link(origin: &str, value: &str) -> bool {
    let Some((base, query)) = value.split_once("/oauth/authorize?") else {
        return false;
    };
    !query.is_empty()
        && !value.contains(['#', '\\'])
        && !value.chars().any(|c| c.is_whitespace() || c.is_control())
        && !base.ends_with('/')
        && service(origin).is_some_and(|origin| service(base).as_ref() == Some(&origin))
}

// All callers supply an already validated absolute path. Never join a URL from
// a server response directly, even when a signed update is available.
fn read(
    url: Url,
    target: &mut impl Write,
    limit: u64,
    stop: &AtomicBool,
    mut progress: Option<&mut dyn FnMut(u8)>,
) -> io::Result<u64> {
    check(stop)?;
    let package = progress.is_some();
    let runtime = tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?;
    let request = async {
        let mut builder = Client::builder()
            .redirect(Policy::none())
            .connect_timeout(Duration::from_secs(if package { 15 } else { 5 }))
            .read_timeout(Duration::from_secs(if package { 30 } else { 5 }))
            .timeout(Duration::from_secs(if package { 1800 } else { 8 }));
        if loopback(&url) {
            builder = builder.no_proxy();
        }
        let mut response = builder
            .build()
            .map_err(io::Error::other)?
            .get(url)
            .header("Cache-Control", "no-cache, no-store")
            .send()
            .await
            .map_err(io::Error::other)?;
        if response.status() != StatusCode::OK
            || response.content_length().is_some_and(|n| n > limit)
        {
            return Err(invalid());
        }
        let mut total = 0;
        let mut last = 0;
        while let Some(chunk) = response.chunk().await.map_err(io::Error::other)? {
            check(stop)?;
            total += chunk.len() as u64;
            if total > limit {
                return Err(invalid());
            }
            target.write_all(&chunk)?;
            if let Some(report) = &mut progress {
                let percent = (total * 100 / limit) as u8;
                if percent > last {
                    report(percent);
                    last = percent;
                }
            }
        }
        Ok(total)
    };
    // Dropping the request on cancellation also interrupts a stalled server.
    let result = runtime.block_on(async {
        tokio::select! {
            value = request => value,
            _ = async {
                while !stop.load(Ordering::Acquire) {
                    tokio::time::sleep(Duration::from_millis(100)).await;
                }
            } => Err(io::ErrorKind::Interrupted.into()),
        }
    });
    runtime.shutdown_background();
    result
}

pub fn fetch(build: &Build, origin: &str, stop: &AtomicBool) -> io::Result<Bootstrap> {
    let origin = service(origin).ok_or_else(invalid)?;
    let mut url = Url::parse(&format!(
        "{origin}/api/client/bootstrap?platform=windows&arch=x64"
    ))
    .map_err(|_| invalid())?;
    url.query_pairs_mut()
        .append_pair("channel", &build.channel)
        .append_pair("version", &build.version);
    if !build.preset.is_null() {
        url.query_pairs_mut()
            .append_pair("brand", &build.brand_id)
            .append_pair("format", "3");
    }
    let mut body = Vec::new();
    read(url, &mut body, 65536, stop, None)?;
    serde_json::from_slice(&body).map_err(|_| invalid())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_authorize_at_the_requested_origin() {
        let origin = "https://example.org";
        assert_eq!(service("https://EXAMPLE.org:443/").as_deref(), Some(origin));
        assert!(service("http://[::1]:8787").is_some());
        assert!(trusted_link(
            origin,
            "https://example.org/oauth/authorize?abc"
        ));
        for url in [
            "http://example.org",
            "https://a@example.org",
            "https://example.org/v1",
            "https://example.org/..",
            "https://example.org/?",
            "https://example.org/#",
        ] {
            assert_eq!(service(url), None);
        }
        for link in [
            "https://example.org:444/oauth/authorize?abc",
            "https://evil.example/oauth/authorize?abc",
            "https://example.org//oauth/authorize?abc",
            "https://evil.example/?x=https://example.org/oauth/authorize?abc",
            "https://example.org/oauth/authorize?abc#token",
        ] {
            assert!(!trusted_link(origin, link));
        }
    }

    #[test]
    fn public_downloads_do_not_redirect_or_exceed_the_limit() {
        use std::io::Read;
        use std::net::TcpListener;
        for (response, ok) in [
            ("200 OK\r\nContent-Length: 3\r\n\r\nabc", true),
            ("200 OK\r\nContent-Length: 4\r\n\r\nabcd", false),
            ("200 OK\r\nConnection: close\r\n\r\nabcd", false),
            (
                "302 Found\r\nLocation: /elsewhere\r\nContent-Length: 0\r\n\r\n",
                false,
            ),
        ] {
            let server = TcpListener::bind(("127.0.0.1", 0)).unwrap();
            let url = Url::parse(&format!("http://{}/", server.local_addr().unwrap())).unwrap();
            let worker = std::thread::spawn(move || {
                let (mut socket, _) = server.accept().unwrap();
                let mut request = [0; 4096];
                let n = socket.read(&mut request).unwrap();
                let headers = String::from_utf8_lossy(&request[..n]).to_lowercase();
                assert!(!headers.contains("authorization:") && !headers.contains("cookie:"));
                write!(socket, "HTTP/1.1 {response}").unwrap();
            });
            let mut target = Vec::new();
            let result = read(url, &mut target, 3, &AtomicBool::new(false), None);
            worker.join().unwrap();
            assert_eq!(result.is_ok(), ok);
            assert!(target.len() <= 3);
            if ok {
                assert_eq!(target, b"abc");
            }
        }
    }
}
