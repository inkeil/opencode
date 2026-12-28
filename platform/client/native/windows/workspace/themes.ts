// Keep upstream parsing and refresh behavior. scan_dir merges by theme ID,
// with later entries winning, so the branded directory follows .opencode.
import { join } from "node:path"

function branded(body: string) {
  return String.raw`
            if let Some(prefix) = std::env::var_os("PRISM_PROJECT_CONFIG_NAME").and_then(|v| v.into_string().ok())
                && (1..=32).contains(&prefix.chars().count())
                && prefix.chars().enumerate().all(|(i, c)| {
                    c.is_ascii_alphabetic() || (i > 0 && (c.is_ascii_digit() || matches!(c, '-' | '_')))
                })
            {
                let key = prefix.to_ascii_lowercase();
                let reserved = matches!(key.as_str(),
                    "uninst" | "uninstall" | "setup" | "bun" | "update" | "installer" | "prism-launcher" |
                    "opencode" | "con" | "prn" | "aux" | "nul" | "git" | "github" | "gitlab" | "vscode" | "idea" |
                    "ssh" | "env" | "codex" | "claude" | "agents" | "package" | "tsconfig" | "jsconfig" |
                    "composer" | "deno" | "node_modules" | "settings" | "config")
                    || matches!(key.as_bytes(), [b'c', b'o', b'm', b'0'..=b'9'] | [b'l', b'p', b't', b'0'..=b'9']);
                if !reserved {
                    ${body}
                }
            }`
}

const scan = '            scan_dir(&proj.join(".opencode").join("themes"), &mut merged);'
const extra = branded('scan_dir(&proj.join(format!(".{prefix}")).join("themes"), &mut merged);')

// The global Extensions page shares this translation key. Only the project
// page accepts a branded filename, and older projects still use opencode.json.
const hint = '    text(t!("settings.extensions.manageConfig")).font(BODY).color(p.muted)'
const custom = branded(`let label = t!("settings.extensions.manageConfig");
                    let names = format!("{prefix}.json / opencode.json");
                    return text(label.replace("opencode.json", &names)).font(BODY).color(p.muted).shrink().min_w(0.0).wrap();`)
  .replaceAll("\n        ", "\n")
  .slice(1)

export async function themes(desktop: string, check = false) {
  const files = new Map<string, string>()
  const cli = join(desktop, "apps/desktop/src/workspace/servers/sidecar/cli.rs")
  const source = await Bun.file(cli).text()
  const bundled = "    candidates.push(exe_dir.join(name));"
  const version = 'bundled.parent()?.join("opencode-cli.version")'
  const patch = [
    "    #[cfg(windows)]",
    '    if let Some(stem) = exe.file_stem().and_then(|s| s.to_str()).and_then(|s| s.strip_suffix("-desktop")) {',
    '        candidates.push(exe_dir.join(format!("{stem}-cli.exe")));',
    "    }",
    bundled,
  ].join(source.includes("\r\n") ? "\r\n" : "\n")
  if (!source.includes(patch) || !source.includes('bundled.with_extension("version")')) {
    if (source.split(bundled).length !== 2 || source.split(version).length !== 2) throw Error("上游 CLI 定位逻辑已变更。")
    files.set(cli, source.replace(bundled, patch).replace(version, 'bundled.with_extension("version")'))
  }
  for (const [file, before, after] of [
    ["apps/desktop/src/shell/appearance/custom_themes.rs", scan, scan + extra],
    ["features/settings/src/pages/project_extensions.rs", hint, custom + "\n" + hint],
  ]) {
    const path = join(desktop, file)
    const source = await Bun.file(path).text()
    const replacement = after.replaceAll("\n", source.includes("\r\n") ? "\r\n" : "\n")
    if (source.includes(replacement)) continue
    if (source.split(before).length !== 2 || source.includes("PRISM_PROJECT_CONFIG_NAME"))
      throw Error("上游项目主题或配置提示已变更，请检查 " + file)
    files.set(path, source.replace(before, replacement))
  }
  if (!check) for (const [path, contents] of files) await Bun.write(path, contents)
}
