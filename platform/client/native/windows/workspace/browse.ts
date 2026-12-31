// The Prism launcher isolates every workspace with RUNE_DIRS_ROOT. Only the
// managed Windows desktop may use its own local CLI and preinstalled Browse.
import { join } from "node:path"

const host = "apps/desktop/src/surfaces/browser/browse_host.rs"
const browse = "features/browser/src/browse"

const launch = `fn prism_browse_launch() -> bool {
    use std::path::PathBuf;
    let Some(root) = std::env::var_os("RUNE_DIRS_ROOT").map(PathBuf::from) else { return false };
    let Some(home) = std::env::var_os("OPENCODE_BROWSER_HOME").map(PathBuf::from) else { return false };
    let Some(bin) = std::env::var_os("PRISM_BROWSE_BIN").map(PathBuf::from) else { return false };
    cfg!(all(windows, not(debug_assertions)))
        && crate::dirs::rooted()
        && root.is_absolute() && root.ends_with("desktop")
        && home == root.with_file_name("browse")
        && bin.is_absolute()
        && std::env::args_os().any(|a| a == "--app-id=OpenCode.Prism")
        && crate::arg("--server").is_some_and(|url| {
            url.trim_end_matches('/').strip_prefix("http://127.0.0.1:")
                .and_then(|p| p.parse::<u16>().ok()).is_some_and(|p| p != 0)
        })
}

fn prism_browse_server(server: &Server) -> bool {
    server.is_local() && crate::arg("--server").is_some_and(|url| server.base == url.trim_end_matches('/'))
}

fn process_allows_browse() -> bool {`

// Keep all upstream headless, CI, fixture, stage and unsupported-engine guards.
// The CLI registers its local MCP directly. Never forward this workspace's
// browser to other servers opened in the same desktop process.
const changes = [
  // CreateFileW in the CEF sandbox ACL walk needs a verbatim path for long
  // profile names. Extend only the private staging path. Don't resolve links,
  // change the installed location, or touch Rune's persistent directory root.
  ["crates/browser-pane/src/prefetch/install.rs",
    "fn staging_path(parent: &Path, tag: &str) -> PathBuf {\n    parent.join(",
    String.raw`fn staging_path(parent: &Path, tag: &str) -> PathBuf {
    #[cfg(windows)]
    let extended = std::path::absolute(parent).ok().filter(|_| parent.is_absolute()).and_then(|dir| {
        use std::path::{Component, Prefix};
        if !matches!(dir.components().next(), Some(Component::Prefix(p)) if matches!(p.kind(), Prefix::Disk(_))) {
            return None;
        }
        let mut raw = std::ffi::OsString::from(r"\\?\");
        raw.push(dir.as_os_str());
        Some(PathBuf::from(raw))
    });
    #[cfg(windows)]
    let parent = extended.as_deref().unwrap_or(parent);
    parent.join(`],
  // Revision 79 landed on upstream dev before the stable Windows engine.
  // Reuse the upstream manifest parser, revocations and Authenticode checks.
  // Keep source overrides and later engine revisions unchanged.
  ["crates/browser-pane/src/source.rs",
    "pub(crate) fn latest() -> Result<Release, Fault> {\n    let (source, trust) = inputs();",
    `pub(crate) fn latest() -> Result<Release, Fault> {
    let (source, trust) = inputs();
    match prism_browser_release(&source, &trust) {
        Err(Fault::Incompatible { expected: 79, served })
            if cfg!(windows) && served.revision < 79
                && option_env!("OPENCODE_BROWSER_ENGINE_SOURCE").is_none()
                && source == "https://opencode.ai/update/api/latest/browser-engine/opencode" =>
        {
            prism_browser_release("https://opencode.ai/update/api/dev/browser-engine/opencode", &trust)
        }
        result => result,
    }
}

fn prism_browser_release(source: &str, trust: &str) -> Result<Release, Fault> {`],
  [host, "fn process_allows_browse() -> bool {", launch],
  [host, "|| crate::dirs::rooted()", "|| !prism_browse_launch()"],
  [host, "let is_local = key.is_sidecar() && server.is_local();",
    `let is_local = prism_browse_server(&server);
            if !is_local { return; }`],
  [host, "crate::servers::runtime::live_server_for_key(self, key)\n    }",
    "crate::servers::runtime::live_server_for_key(self, key).filter(prism_browse_server)\n    }"],
  [host, "let dir = self.browser_session_directory_for(Some(&key), sid, None);",
    `BrowseHost::live_server_for_key(self, &key)?;
        let dir = self.browser_session_directory_for(Some(&key), sid, None);`],
  [host, "let mut add_open = |server: &ServerKey, id: &str| {",
    `let mut add_open = |server: &ServerKey, id: &str| {
            if BrowseHost::live_server_for_key(self, server).is_none() { return; }`],
  // Reuse upstream's timed --version probe on the discovery thread. A failed
  // probe must not fall back to PATH or invoke the online installer.
  [browse + "/paths.rs", "pub fn discover_binary() -> Option<PathBuf> {",
    `pub fn discover_binary() -> Option<PathBuf> {
    if cfg!(windows) {
        let bin = abs_env_path("PRISM_BROWSE_BIN")?;
        return verify_browse_binary(&bin).then_some(bin);
    }`],
  [browse + "/mod.rs", "global_hub().start(app.build_version(), app.build_channel(), true);",
    "global_hub().start(app.build_version(), app.build_channel(), false);"],
  [browse + "/mod.rs", "global_hub().maybe_retry_install(now, true);",
    "global_hub().maybe_retry_install(now, false);"],
  // Missing with allow_install=false becomes Disabled without a failure event.
  // Release the banner gate, just as when an upstream install fails.
  [browse + "/relay.rs", "let mut g = lock(&hub.inner);\n                            step_install(&mut g.install, ev)",
    `let mut g = lock(&hub.inner);
                            if matches!(ev, InstallEvent::Missing { allow_install: false }) {
                                for win in g.windows.values() { let _ = win.send(WindowMail::InstallUnavailable); }
                            }
                            step_install(&mut g.install, ev)`],
] as const

export async function browseRelay(desktop: string, check = false) {
  const files = new Map<string, string>()
  for (const [file, before, after] of changes) {
    const path = join(desktop, file)
    const original = files.get(path) ?? (await Bun.file(path).text())
    const source = original.replaceAll("\r\n", "\n")
    if (source.includes(after)) continue
    if (source.split(before).length !== 2) throw Error("上游浏览器接口已变化，请检查 " + file + " → " + before)
    const next = source.replace(before, after)
    files.set(path, original.includes("\r\n") ? next.replaceAll("\n", "\r\n") : next)
  }
  if (!check) for (const [path, contents] of files) await Bun.write(path, contents)
}
