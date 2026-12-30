// Run against a disposable copy of packages/desktop before the desktop build.
// Catalogs are part of the DLL's build, not editable resources of a shipped app.
import { mkdir, realpath } from "node:fs/promises"
import { dirname, join, resolve } from "node:path"
import { parseArgs } from "node:util"
import zh from "./zh.json"
import client from "./client-zh.json"
import plugins from "./plugins.json"
import status from "./plugin-status.json"
import { about } from "../workspace/about"
import { themes } from "../workspace/themes"
import { modelErrors } from "./model-errors"
import { providers } from "./providers"

const { values, positionals } = parseArgs({
  options: { check: { type: "boolean" } },
  allowPositionals: true,
})
if (positionals.length !== 1) throw Error("用法 bun apply.ts [--check] <桌面工程副本目录>")
const desktop = await realpath(positionals[0])
const base = await realpath(join(desktop, "crates/opencode-i18n/locales"))
const source = resolve(import.meta.dir, "../../../../../packages/desktop/crates/opencode-i18n/locales")
if (!values.check && base === (await realpath(source).catch(() => source))) {
  throw Error("请在桌面工程的构建副本中合并中文资源。")
}

type Catalog = Record<string, string>
const manifest = join(base, "locales.json")
const config = await Bun.file(manifest).json()
const layer = "prism-zh"
const layers: string[] = config.layers.filter((item: string) => item !== layer)
if (!layers.length || !config.locales.some((entry: { id: string }) => entry.id === "zh"))
  throw Error("桌面语言目录格式已变更，请检查 locales.json。")

async function catalog(path: string) {
  const file = Bun.file(path)
  return (await file.exists()) ? (await file.json()) as Catalog : {}
}

async function merged(path: string, order: string[], language: string): Promise<Catalog> {
  const catalogs = await Promise.all(order.map((dir) => catalog(join(path, dir, language + ".json"))))
  return Object.assign({}, ...catalogs)
}

const placeholders = (text: string) => (text.match(/\{\{[^{}]+\}\}/g) ?? []).sort().join("|")
const files = new Map<string, unknown>()

async function fill(name: string, path: string, order: string[], translations: Catalog, output: string) {
  const en = await merged(path, order, "en")
  const current = await merged(path, order, "zh")
  const next: Catalog = {}
  for (const [key, text] of Object.entries(translations)) {
    if (typeof en[key] !== "string" || typeof current[key] === "string") continue
    if (!text.trim() || placeholders(en[key]) !== placeholders(text)) {
      throw Error("中文译文为空或占位符与原文不一致，请检查 " + name + "/" + key)
    }
    next[key] = text
  }
  // Some bundled plugins mirror desktop strings without their plugin.<id>. prefix.
  // Override only reviewed labels that still refer to the host, never product names or identifiers.
  const labels: Catalog = {}
  const prefix = output === layer ? "" : `plugin.${name}.`
  for (const [id, text] of Object.entries(client)) {
    if (!id.startsWith(prefix)) continue
    const key = id.slice(prefix.length)
    const models = output === layer && key === "settings.models.description"
    if ((!models && !current[key]?.includes("OpenCode")) || typeof en[key] !== "string") continue
    if (!text.trim() || placeholders(en[key]) !== placeholders(text)) {
      throw Error("客户端译文为空或占位符与原文不一致，请检查 " + name + "/" + key)
    }
    labels[key] = text
  }
  const pending = Object.keys(en).filter((key) => !Object.hasOwn(current, key) && !Object.hasOwn(next, key))
  console.log(name, "补充", Object.keys(next).length, "条，调整", Object.keys(labels).length, "条，待翻译", pending.length, "条")
  if (pending.length) console.warn(pending.join(", "))
  const target = join(path, output, "zh.json")
  if (output === layer) files.set(target, { ...next, ...labels })
  else {
    if (Object.keys(next).length) files.set(target, { ...next, ...await catalog(target) })
    const localized = join(path, "zh.json")
    if (Object.keys(labels).length) files.set(localized, { ...await catalog(localized), ...labels })
  }
}

// Rune merges layers in order. Only missing strings and the reviewed client labels go last.
// Built-in plugins still use fill/ before locales/.
await fill("desktop", base, layers, zh, layer)
files.set(manifest, { ...config, layers: [...layers, layer] })
for (const [id, translations] of Object.entries(plugins)) {
  await fill(id, join(desktop, "plugins", id, "locales"), ["fill", "."], translations, "fill")
}

// This settings row reads the built-in manifest and status labels directly,
// outside Rune's catalogs. Localize the row only, leaving third-party plugin
// metadata, identifiers, runtime permissions and all other locales intact.
const view = join(desktop, "apps/desktop/src/plugin_host/ui/view.rs")
const sourceText = await Bun.file(view).text()
const start = sourceText.indexOf("fn status(lp: &Plugin, dev: bool) -> String {")
const end = sourceText.indexOf("    if !opencode_plugin_runtime::capabilities::is_privileged_tier", start)
const description = "parts.extend(lp.manifest.description.clone().filter(|d| !d.is_empty()));"
const original = sourceText.slice(start, end)
const cases = (words: Catalog) => Object.entries(words)
  .map(([key, value]) => "            " + JSON.stringify(key) + " => " + JSON.stringify(value) + ",")
  .join("\n")
let next = sourceText
if (start >= 0 && end > start && original.includes(description)) {
  const updated = original
    .replaceAll("lp.tier.label()", "prism_label(lp.tier.label())")
    .replaceAll("lp.life.label()", "prism_label(lp.life.label())")
    .replace(description, `fn prism_label(text: &str) -> &str {
        if opencode_i18n::locale().id() != "zh" { return text; }
        match text {
${cases(status.words)}
            _ => text,
        }
    }
    if let Some(text) = lp.manifest.description.as_deref().filter(|d| !d.is_empty()) {
        let translated = if lp.tier == Tier::Bundled && opencode_i18n::locale().id() == "zh" {
            match text {
${cases(status.descriptions)}
                _ => text,
            }
        } else { text };
        parts.push(translated.to_owned());
    }`)
  next = sourceText.slice(0, start) + updated + sourceText.slice(end)
} else if (!original.includes("fn prism_label(")) {
  console.warn("桌面插件设置页已变化，跳过插件状态和内置插件说明翻译。")
}

await modelErrors(desktop, values.check)
await providers(desktop, values.check)
await themes(desktop, values.check)
await about(desktop, values.check)
if (!values.check) {
  for (const [path, value] of files) {
    await mkdir(dirname(path), { recursive: true })
    await Bun.write(path, JSON.stringify(value, null, 2) + "\n")
  }
  if (next !== sourceText) await Bun.write(view, next)
}
