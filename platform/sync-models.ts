// Run only when building a release / synchronizing upstream. No package install or network fetch.
// OpenCode's input is packages/core/src/models-dev/bundled.ts. Extract data, never endpoints,
// provider settings, headers, prices or executable code from the catalog.
import { execFileSync } from "node:child_process"
import { existsSync, readFileSync } from "node:fs"
import { join } from "node:path"
import type { Profile } from "./profile"

type Reasoning = { supported: boolean; toggle?: boolean; effort?: string[] }
type Model = {
  id: string
  type: string
  status?: string
  modalities: { input: string[]; output: string[] }
  capabilities: { tools: { supported: boolean }; temperature?: boolean; reasoning: Reasoning }
  limit: { context: number; input?: number; output: number }
  api: Record<
    string,
    {
      base_url: string
      capabilities?: { reasoning?: Reasoning }
      compatibility?: { reasoning_field?: string; max_tokens_field?: string }
      sdk?: { opencodeai?: string }
    }
  >
}
type Source = Record<string, { name: string; models: Record<string, Model> }>
const root = join(import.meta.dir, "..")
const path = "packages/core/src/models-dev/snapshot.txt"
const file = join(import.meta.dir, "models-dev.json")
const bytes =
  !Bun.argv.includes("--from-index") && existsSync(join(root, path))
    ? readFileSync(join(root, path))
    : execFileSync("git", ["show", ":" + path], { cwd: root, maxBuffer: 128 * 1024 * 1024 })
const catalog: Source = JSON.parse(bytes.toString("utf8"))
const revision = new Bun.CryptoHasher("sha256").update(bytes).digest("hex")

// Follow models-dev.ts (modelInfo, routeCompatibility) and variant.ts for the Chat Completions route.
function profile(model: Model): Profile {
  const route = model.api["chat-completions"]
  const caps = model.capabilities
  const reason = route?.capabilities?.reasoning ?? caps.reasoning
  const field = route?.compatibility?.reasoning_field
  const tokens = route?.compatibility?.max_tokens_field
  const input: Profile["input"] = ["text"]
  for (const media of ["image", "audio", "video"] as const)
    if (model.modalities.input.some((s) => s === media || s.startsWith(media + "/"))) input.push(media)
  if (model.modalities.input.includes("application/pdf")) input.push("pdf")
  const sdk = route?.sdk?.opencodeai ?? ""
  const toggleField = /\/(deepseek|moonshot|zai)(\/|-|$)/.test(sdk)
    ? "thinking"
    : /\/alibaba\//.test(sdk)
      ? "enable_thinking"
      : "reasoning_effort"
  const context = model.limit.context
  return {
    context,
    ...(model.limit.input && model.limit.input < context ? { inputLimit: model.limit.input } : {}),
    output: Math.min(model.limit.output, context),
    input,
    tools: caps.tools.supported,
    temperature: caps.temperature ?? false,
    reasoning: reason.supported,
    toggle: reason.supported && !!reason.toggle,
    toggleField,
    efforts: reason.supported
      ? (reason.effort ?? []).filter((x) => /^(none|minimal|low|medium|high|xhigh|max)$/.test(x))
      : [],
    reasoningField:
      reason.supported && (field === "reasoning_content" || field === "reasoning" || field === "reasoning_text")
        ? field
        : "none",
    maxTokensField: tokens === "max_tokens" || tokens === "max_completion_tokens" ? tokens : "auto",
  }
}

const profiles = new Map<string, number>()
const sources: [string, number, true?][] = []
const providers: Record<string, { name: string; hosts: string[] }> = {}
for (const id of Object.keys(catalog).sort()) {
  const provider = catalog[id]
  const hosts = new Set<string>()
  for (const key of Object.keys(provider.models).sort()) {
    const m = provider.models[key]
    if (
      m.type !== "chat" ||
      !m.modalities.input.includes("text") ||
      !m.modalities.output.includes("text") ||
      !m.limit?.context ||
      !m.limit.output
    )
      continue
    const api = m.api["chat-completions"]
    const host = api && URL.parse(api.base_url)?.hostname
    if (host && /^[a-z0-9.-]+\.[a-z]{2,}$/.test(host)) hosts.add(host)
    const entry = profile(m)
    if (
      typeof entry.tools !== "boolean" ||
      typeof entry.reasoning !== "boolean" ||
      typeof entry.temperature !== "boolean" ||
      !Number.isSafeInteger(entry.context) ||
      !Number.isSafeInteger(entry.output)
    )
      throw Error("Unexpected upstream model fields: " + id + "/" + key)
    const value = JSON.stringify(entry)
    if (!profiles.has(value)) profiles.set(value, profiles.size)
    const source: [string, number, true?] = [id + "/" + key, profiles.get(value)!]
    if (m.status === "deprecated") source.push(true)
    sources.push(source)
  }
  providers[id] = { name: provider.name, hosts: [...hosts].sort() }
}
if (!sources.length) throw Error("No usable models in " + path)
const output =
  [
    '{"revision":' + JSON.stringify(revision) + ',"providers":' + JSON.stringify(providers) + ',"profiles":[',
    [...profiles.keys()].join(",\n"),
    '],"sources":[',
    sources.map((v) => JSON.stringify(v)).join(",\n"),
    "]}",
  ].join("\n") + "\n"
if (Bun.argv.includes("--check")) {
  if (output !== (await Bun.file(file).text())) throw Error("Run bun platform/sync-models.ts to update models-dev.json")
} else await Bun.write(file, output)
console.log(
  "OpenCode models.dev " + revision.slice(0, 12) + ": " + sources.length + " models, " + profiles.size + " profiles",
)
