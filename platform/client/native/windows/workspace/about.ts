// Apply to the disposable Windows build tree. Fail visibly if an upstream
// refactor moves the About entry points instead of shipping an unbranded page.
import { join } from "node:path"

// All of these targets live in the disposable Windows workspace. Keep the
// original geometry and leave unbranded builds on their original paths.
async function identity(desktop: string, check: boolean) {
  const ui = "crates/opencode-ui/src"
  const app = "apps/desktop/src"
  const changes = [
    [ui + "/lib.rs", "pub mod provider_mark;", "pub mod provider_mark;\npub mod prism_identity;"],
    [
      app + "/workspace/lifecycle/launch/boot.rs",
      'option_env!("OPENCODE_RUNE_WINDOW_TITLE").unwrap_or(fallback)',
      'opencode_ui::prism_identity::title().or(option_env!("OPENCODE_RUNE_WINDOW_TITLE")).unwrap_or(fallback)',
    ],
    // The desktop owns a second tray icon when the last window is hidden.
    [
      app + "/workspace/windows/tray.rs",
      "let spec = TraySpec::new(product.id(), product.name(), TrayIcon::from_png(png)?)",
      `let display = opencode_ui::prism_identity::current();
    let name = display.as_ref().map(|d| d.name())
        .unwrap_or_else(|| opencode_ui::prism_identity::title().unwrap_or(product.name()));
    let icon = match display.as_ref().and_then(|d| d.logo_png()).and_then(|png| TrayIcon::from_png(png).ok()) {
        Some(icon) => icon,
        None => TrayIcon::from_png(png)?,
    };
    let spec = TraySpec::new(product.id(), name, icon)`,
    ],
    [app + "/workspace/windows/tray.rs", ".tooltip(product.name())", ".tooltip(name)"],
    [
      app + "/shell/view/regions.rs",
      "draft::composer_stamp(s, p),",
      "draft::composer_stamp(s, p),\n        opencode_ui::prism_identity::revision(),",
    ],
    [
      app + "/shell/view/settings_window.rs",
      String.raw`[t!("sidebar.settings"), " \u{00b7} OpenCode"].concat()`,
      '[t!("sidebar.settings"), " · ", opencode_ui::prism_identity::title().unwrap_or("OpenCode")].concat()',
    ],
    [
      app + "/session/pages/mod.rs",
      "OpenCode isn't answering. Still trying.",
      "The workspace isn't responding. Still trying.",
    ],
    [
      app + "/session/pages/shown.rs",
      "crate::status_toast::waiting(self, STILL_TRYING)",
      'crate::status_toast::waiting(self, if opencode_i18n::locale().id() == "zh" { "工作区暂未响应，正在重试。" } else { STILL_TRYING })',
    ],
    [
      "features/egg/src/view.rs",
      'let still = logo_at(k, stem, weak).key("wordmark").absolute(at[0], at[1]);',
      `// The upstream hover targets and animation draw the original letters.
    if let Some(mark) = opencode_ui::prism_identity::mark(p, 234.0 * k, 42.0 * k) {
        boxed = boxed.child(mark.key("wordmark").absolute(at[0], at[1]));
        return WordmarkParts { boxed, geo, stage, near: None, grip: None, lifted: false };
    }
    let still = logo_at(k, stem, weak).key("wordmark").absolute(at[0], at[1]);`,
    ],
    [
      app + "/shell/view/splash.rs",
      "canvas(wordmark_shape(stroke, progress))",
      `opencode_ui::prism_identity::mark(p, mark_w, mark_h)
                    .map(|mark| mark.opacity(progress))
                    .unwrap_or_else(|| canvas(wordmark_shape(stroke, progress)))`,
    ],
    [
      app + "/workspace/servers/connect_screen/view.rs",
      "fn brand_wordmark(p: &Pal) -> El {",
      `fn brand_wordmark(p: &Pal) -> El {
    if let Some(mark) = opencode_ui::prism_identity::mark(p, 312.0, 40.0) {
        return row().w_full().justify_center().mb(16.0)
            .child(mark.key("server-connect-brand").shrink().min_w(0.0));
    }`,
    ],
  ] as const
  for (const [file, before, after] of changes) {
    const target = join(desktop, file)
    const source = await Bun.file(target).text()
    const replacement = source.includes("\r\n") ? after.replaceAll("\n", "\r\n") : after
    if (source.includes(replacement)) continue
    if (source.split(before).length !== 2) throw Error("上游工作区品牌入口已变更，请检查 " + file)
    if (!check) await Bun.write(target, source.replace(before, replacement))
  }
  // The DLL loads its own icon resource before the launcher can set WM_SETICON.
  // Both channels also embed a small PNG for the desktop's close-to-tray fallback.
  for (const [source, file] of [
    ["SmartHuanghuai.ico", "icon.ico"],
    ["SmartHuanghuai-32.png", "32x32.png"],
  ] as const) {
    const icon = Bun.file(join(import.meta.dir, "../resources", source))
    if (!(await icon.exists())) throw Error("缺少 Windows 品牌图标 " + source)
    for (const folder of ["icon-prod", "icon-dev"]) {
      const target = join(desktop, "apps/desktop/assets", folder, file)
      if (!(await Bun.file(target).exists())) throw Error("上游工作区图标路径已变更，请检查 " + target)
      if (!check) await Bun.write(target, icon)
    }
  }
  if (!check) {
    await Bun.write(join(desktop, ui, "prism_identity.rs"), Bun.file(join(import.meta.dir, "identity.rs")))
    await Bun.write(join(desktop, ui, "prism_mark.rs"), Bun.file(join(import.meta.dir, "../launcher/src/ui/prism_mark.rs")))
  }
}

export async function about(desktop: string, check = false) {
  await identity(desktop, check)
  const base = join(desktop, "features/settings/src/pages")
  const path = join(base, "about.rs")
  let source = await Bun.file(path).text()
  const replace = (before: string, after: string) => {
    const parts = source.split(before)
    if (parts.length !== 2) throw Error("上游「关于」页结构已变更，请检查 " + before)
    source = parts.join(after)
  }
  if (!source.includes("mod prism;")) {
    replace("pub mod notices;", "pub mod notices;\npub(crate) mod prism;")
    replace("pub struct Wordmark {", "pub struct Wordmark {\n    prism: prism::Watch,")
    replace("            letters: TARGET,", "            prism: prism::Watch::default(),\n            letters: TARGET,")
    replace("    let reduced = s.reduced_motion();", "    let web_changed = web_changed | prism::poll(s, now, tx);\n    let reduced = s.reduced_motion();")
    replace('let label = t!("settings.about.version", version = version);',
      'let version = prism::version(s, version);\n    let label = t!("settings.about.version", version = version);')
    replace('.child(col().key("settings-about-intro")', '.child(prism::heading(s, p, col().key("settings-about-intro")')
    const anchor = /false\)\)\)\r?\n        \.child\(wordmark\)/
    const intro = source.match(anchor)?.[0]
    if (!intro) throw Error("上游「关于」页的版本和标识区域已变更。")
    replace(intro, "false)), wordmark))")
  }
  const shell = join(base, "../shell.rs")
  const key = "pages::about::prism::revision(s)"
  let cached = await Bun.file(shell).text()
  if (!cached.includes(key)) {
    const marker = "                info.other_contributors,"
    if (cached.split(marker).length !== 2) throw Error("上游「关于」页的缓存结构已变更。")
    cached = cached.replace(marker, marker + "\n                " + key + ",")
  }
  if (!check) {
    await Bun.write(shell, cached)
    await Bun.write(join(base, "about/prism.rs"), Bun.file(join(import.meta.dir, "prism.rs")))
    await Bun.write(path, source)
  }
}
