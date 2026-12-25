import { readFileSync } from "node:fs"
import { join } from "node:path"
import { fail } from "./store"

const media = ["text", "image", "video", "audio", "pdf"] as const
const switches = ["thinking", "enable_thinking", "reasoning_effort", "chat_template_kwargs"] as const
const fields = ["none", "reasoning_content", "reasoning", "reasoning_text"] as const
const limits = ["auto", "max_tokens", "max_completion_tokens"] as const
const levels = ["none", "minimal", "low", "medium", "high", "xhigh", "max"] as const

export type Profile = {
  context: number
  inputLimit?: number
  output: number
  tools: boolean
  input: (typeof media)[number][]
  reasoning: boolean
  toggle: boolean
  toggleField: (typeof switches)[number]
  efforts: string[]
  reasoningField: (typeof fields)[number]
  temperature: boolean
  maxTokensField: (typeof limits)[number]
}

const fallback: Profile = {
  context: 32000,
  output: 4096,
  tools: true,
  input: ["text"],
  reasoning: false,
  toggle: false,
  toggleField: "reasoning_effort",
  efforts: [],
  reasoningField: "none",
  temperature: true,
  maxTokensField: "auto",
}

function flag(value: unknown) {
  if (typeof value !== "boolean") fail(400, "请检查模型能力开关")
  return value
}

function size(value: unknown, max: number) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > max)
    fail(400, "上限必须为正整数，输入和输出上限均不能超过上下文")
  return value
}

function choice<T extends string>(value: unknown, options: readonly T[]) {
  return options.find((item) => item === value) ?? fail(400, "模型能力选项无效")
}

function choices<T extends string>(value: unknown, options: readonly T[]) {
  if (!Array.isArray(value) || value.length > options.length || new Set(value).size !== value.length)
    fail(400, "请检查模型输入类型和推理强度")
  return value.map((item: unknown) => choice(item, options))
}

// Construct only the fields that may be sent to workspaces. Never persist arbitrary client options.
export function manual(value: unknown): Profile {
  if (!value || typeof value !== "object" || Array.isArray(value)) fail(400, "请填写模型能力")
  const p = value as Record<string, unknown>
  const context = size(p.context, 100000000)
  const input = choices(p.input, media)
  if (!input.includes("text")) fail(400, "对话模型必须支持文本输入")
  const reasoning = flag(p.reasoning)
  return {
    context,
    ...(p.inputLimit !== undefined ? { inputLimit: size(p.inputLimit, context) } : {}),
    output: size(p.output, context),
    input,
    tools: flag(p.tools),
    temperature: flag(p.temperature),
    reasoning,
    toggle: reasoning && flag(p.toggle ?? false),
    toggleField: choice(p.toggleField ?? fallback.toggleField, switches),
    efforts: reasoning ? choices(p.efforts ?? [], levels) : [],
    reasoningField: reasoning ? choice(p.reasoningField ?? "none", fields) : "none",
    maxTokensField: choice(p.maxTokensField ?? "auto", limits),
  }
}

type Provider = { name: string; hosts: string[] }
type Library = { providers: Record<string, Provider>; profiles: Profile[]; sources: [string, number, true?][] }
type Entry = { source: string; provider: string; id: string; profile: Profile; deprecated?: true }
export type Route = { provider: string; slot: string | null; url: string | null }
const library: Library = JSON.parse(readFileSync(join(import.meta.dir, "models-dev.json"), "utf8"))
const index = new Map<string, Entry[]>()
for (const [source, i, deprecated] of library.sources) {
  const provider = source.split("/", 1)[0]
  const id = source.slice(provider.length + 1)
  const entry = { source, provider, id, profile: library.profiles[i], deprecated }
  // Never discard an unknown namespace supplied by an administrator, or guess quantization/version suffixes.
  for (const key of new Set([source.toLowerCase(), id.toLowerCase(), id.toLowerCase().split("/").at(-1)!])) {
    const list = index.get(key)
    if (list) list.push(entry)
    else index.set(key, [entry])
  }
}

export function match(route: Route, remote: string) {
  const key = remote.toLowerCase()
  const name = route.provider.toLowerCase()
  const url = route.url || (route.slot && Bun.env["UPSTREAM_" + route.slot + "_URL"])
  const host = url && URL.parse(url)?.hostname
  function score(entry: Entry) {
    const provider = library.providers[entry.provider]
    return (
      (host && provider.hosts.includes(host) ? 128 : 0) +
      (entry.provider === name || provider.name.toLowerCase() === name ? 64 : 0) +
      (entry.source.toLowerCase() === key ? 32 : 0) +
      (key.startsWith(entry.provider + "-") ? 16 : 0) +
      // When the gateway is unknown, prefer explicit wire format and supported thinking controls.
      (entry.profile.reasoningField !== "none" ? 8 : 0) +
      (entry.profile.toggle ? 4 : 0) +
      (entry.id.toLowerCase() === key ? 2 : 0) +
      (entry.id === remote ? 1 : 0)
    )
  }
  const ranked = (index.get(key) ?? [])
    .map((entry) => ({ entry, score: score(entry) }))
    .sort((a, b) => b.score - a.score)
  // Legacy deployments can still use an older ID. Only auto-select its retired entry if
  // the provider or fully qualified source also matches. Keep explicit selections available.
  const best = ranked.find(({ entry, score }) => !entry.deprecated || score >= 32)?.entry
  const candidates = ranked.map(({ entry }) => ({
    source: entry.source,
    profile: entry.profile,
    deprecated: entry.deprecated,
  }))
  return {
    remote,
    source: best?.source ?? null,
    profile: best?.profile ?? fallback,
    deprecated: best?.deprecated,
    candidates,
  }
}

export function resolve(row: Route & { remote: string; source: string | null; snapshot: string | null }) {
  if (row.snapshot && !row.source)
    return {
      profile: manual(JSON.parse(row.snapshot)),
      profileMode: "manual",
      profilePinned: false,
      profileSource: null,
    }
  const result = match(row, row.remote)
  const pinned = row.source && result.candidates.find((item) => item.source === row.source)
  const profile = pinned
    ? pinned.profile
    : row.source && row.snapshot
      ? manual(JSON.parse(row.snapshot))
      : result.profile
  return { profile, profileMode: "auto", profilePinned: !!row.source, profileSource: row.source ?? result.source }
}
