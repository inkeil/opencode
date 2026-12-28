// Apply to the disposable Windows build tree. Fail visibly if an upstream
// refactor moves the About entry points instead of shipping an unbranded page.
import { join } from "node:path"

export async function about(desktop: string, check = false) {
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
