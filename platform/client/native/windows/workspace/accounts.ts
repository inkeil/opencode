// Only the disposable Prism desktop build uses the workspace account. Keep the
// upstream checkout intact and check the same entry points during --check.
import { join } from "node:path"

export async function workspaceAccounts(desktop: string, check = false) {
  const app = "apps/desktop/src"
  const connect = "features/connect/src"
  const kit = "crates/opencode-kit/src"
  const timeline = "crates/session-view/src/turn_errors.rs"
  const changes = [
    // The built-in usage plugin also polls Console and publishes Go badges.
    // The Prism window plugin handles /usage without loading this plugin.
    [
      "apps/desktop/embed_plugins.rs",
      'let toml = dir.join("plugin.toml");',
      'if dir.ends_with("usage") { continue; }\n        let toml = dir.join("plugin.toml");',
    ],
    [
      kit + "/lib.rs",
      "pub mod integration;",
      `pub mod integration;

/// The Prism desktop uses its own workspace account and billing.
pub const CONSOLE_ACCOUNTS: bool = false;
pub fn is_console_account(id: &str) -> bool {
    matches!(id, "opencode" | "opencode-go")
}`,
    ],
    // Both streamed and ordinary reads intern their integrations here. Exclude
    // Console before Settings, Connect, and the model picker see the catalog.
    [
      connect + "/catalog.rs",
      "if let Some(bucket) = table.get_mut(&item.id) {",
      `if item.source.as_deref() != Some("mcp") && opencode_kit::is_console_account(&item.id) { continue; }
        if let Some(bucket) = table.get_mut(&item.id) {`,
    ],
    [
      connect + "/catalog.rs",
      "store_shared(&mut self.providers, server, dir, canon, list)",
      `let mut list = list;
        list.retain(|p| !opencode_kit::is_console_account(&p.id)
            && !p.integration.as_deref().is_some_and(opencode_kit::is_console_account));
        store_shared(&mut self.providers, server, dir, canon, list)`,
    ],
    // Named commands can open an account directly without going through a row.
    [
      connect + "/lib.rs",
      "fn open_with(host: &mut dyn ConnectHost, provider: Option<&str>, from_settings: bool, accounts_step: bool, tx: &mut Tx) {",
      `fn open_with(host: &mut dyn ConnectHost, provider: Option<&str>, from_settings: bool, accounts_step: bool, tx: &mut Tx) {
    if provider.is_some_and(opencode_kit::is_console_account) { return; }`,
    ],
    // A newly created workspace may have no models. Keep the regular picker
    // available instead of opening the free-tier provider grid.
    [app + "/session/composer/pickers/mod.rs", "crate::connect::open_unpaid(self, tx);",
      "if !opencode_kit::CONSOLE_ACCOUNTS { return false; }\n        crate::connect::open_unpaid(self, tx);"],
    [app + "/shell/view/home/tip.rs", "any_connection(s, dir) == Some(false)",
      "opencode_kit::CONSOLE_ACCOUNTS && any_connection(s, dir) == Some(false)"],
    [app + "/session/composer/free_limit.rs", 'if data["error"]["type"].as_str() != Some("provider.free-limit") {',
      'if !opencode_kit::CONSOLE_ACCOUNTS || data["error"]["type"].as_str() != Some("provider.free-limit") {'],
    [app + "/session/composer/go_limit/mod.rs", 'if f.ty != "provider.go-limit"',
      'if !opencode_kit::CONSOLE_ACCOUNTS { return false; }\n    if f.ty != "provider.go-limit"'],
    [app + "/workspace/system/deep_links/mod.rs", "run_console_return(s, ret);",
      "if opencode_kit::CONSOLE_ACCOUNTS { run_console_return(s, ret); }"],
    // Reopened transcripts render independently of live free/Go panels.
    // Fall through to the normal provider error instead of rendering checkout links.
    [timeline, 'if e.kind == "provider.free-limit" {',
      'if !opencode_kit::CONSOLE_ACCOUNTS { return None; }\n            if e.kind == "provider.free-limit" {'],
    [timeline, '&& (e.kind == "provider.go-access" || e.status == Some(402))',
      '&& opencode_kit::CONSOLE_ACCOUNTS\n        && (e.kind == "provider.go-access" || e.status == Some(402))'],
    [kit + "/model/console_extensions.rs", "let mut offered: HashMap<String, GatewaySource> = HashMap::new();",
      "if !crate::CONSOLE_ACCOUNTS { return Vec::new(); }\n    let mut offered: HashMap<String, GatewaySource> = HashMap::new();"],
    [kit + "/model/console_extensions.rs", "if !signed_in || BUILTIN_CONSOLE_SKILLS.contains(&id) {",
      "if !crate::CONSOLE_ACCOUNTS || !signed_in || BUILTIN_CONSOLE_SKILLS.contains(&id) {"],
  ] as const
  const files = new Map<string, string>()
  for (const [file, before, after] of changes) {
    const path = join(desktop, file)
    const source = files.get(path) ?? await Bun.file(path).text()
    const next = source.includes("\r\n") ? after.replaceAll("\n", "\r\n") : after
    if (source.includes(next)) continue
    if (source.split(before).length !== 2) throw Error("上游账号或用量入口已变化，请检查 " + file + " 中的 " + before)
    files.set(path, source.replace(before, next))
  }
  if (!check) for (const [path, contents] of files) await Bun.write(path, contents)
}
