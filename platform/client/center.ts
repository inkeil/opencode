import { lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, unlinkSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { ClientError } from "./account"

type Input = Record<string, unknown>
type Kind = "agent" | "skill" | "command"
type Project = { id: string; name?: string; canonical: string }
type Option = { id: string; name: string }
type Rule = { action: string; resource: string; effect: string }
type Document = {
  description: string
  mode?: string
  model?: string
  agent?: string
  permissions?: Rule[]
  name?: string
  "disable-model-invocation"?: boolean
}

const kinds: Kind[] = ["agent", "skill", "command"]
const actions = ["read", "edit", "shell", "webfetch", "websearch", "subagent"]
const builtins = ["build", "plan", "prism-office", "explore", "general"]
const reserved = {
  agent: [...builtins, "compaction", "title", "summary"],
  skill: ["skill"],
  command: [
    "agent", "btw", "cd", "clear", "compact", "connect", "exit", "export", "fast", "feedback", "fork", "help",
    "init", "mcp", "media", "model", "models", "new", "open", "pair", "redo", "reload", "rename", "review",
    "settings", "share", "speed", "terminal", "undo", "unshare", "usage",
  ],
}
const limit = 65536
// YAML comments keep ownership out of the agent schema (unknown fields can trigger legacy decoding).
const marker = "---\n# prism-center-v1\n"

function record(value: unknown): value is Input {
  return !!value && typeof value === "object" && !Array.isArray(value)
}

function valid(id: unknown): id is string {
  return typeof id === "string" && id.length <= 64 && /^[a-z0-9\p{Script=Han}]+(?:-[a-z0-9\p{Script=Han}]+)*$/u.test(id)
    && !/^(con|prn|aux|nul|com\d|lpt\d|constructor|prototype)$/.test(id)
}

function label(value: unknown, max: number) {
  if (typeof value !== "string" || !value.trim() || value.length > max || /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069]/.test(value))
    throw new ClientError("请检查名称和说明，不能留空、换行或超出长度限制")
  return value.trim()
}

function markdown(value: unknown) {
  if (typeof value !== "string" || !value.trim() || /\0/.test(value) || Buffer.byteLength(value) > limit)
    throw new ClientError("请填写有效的 Markdown 正文，文件不能超过 64 KiB")
  return value.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n").trim()
}

// Import data only. Rebuild the native file from the reviewed fields on save.
function preview(content: unknown) {
  const text = markdown(content)
  const match = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(text)
  if (!match && text.startsWith("---\n")) throw new ClientError("文件头缺少结束标记 ---")
  let data: unknown
  try {
    data = match ? Bun.YAML.parse(match[1]) : {}
  } catch {
    throw new ClientError("无法解析技能的 YAML 文件头，请检查格式")
  }
  if (!record(data)) throw new ClientError("技能文件头应包含名称和说明")
  const name = typeof data.name === "string" ? data.name.trim() : ""
  const setting = record(data.metadata) ? data.metadata["opencode/autoinvoke"] : undefined
  return {
    id: valid(name) && !name.startsWith("prism-") ? name : "",
    name,
    description: typeof data.description === "string" ? data.description.replace(/\s+/g, " ").trim() : "",
    body: markdown(text.slice(match?.[0].length ?? 0)),
    auto: setting == null ? !/^(true|yes|on|1)$/i.test(String(data["disable-model-invocation"])) : /^(true|yes|on|1)$/i.test(String(setting)),
  }
}

function permissions(input: Input, skills?: Option[]) {
  const tools = input.tools
  if (!record(tools) || Object.keys(tools).some((action) => !actions.includes(action))) throw new ClientError("工具配置无效")
  const rules: Rule[] = []
  for (const action of actions) {
    const effect = tools[action]
    if (effect == null || effect === "inherit") continue
    if (effect !== "allow" && effect !== "ask" && effect !== "deny") throw new ClientError("工具权限无效")
    rules.push({ action, resource: "*", effect })
  }
  // null inherits OpenCode's policy. An empty allowlist explicitly disables skills.
  if (input.skills == null) return rules
  if (!Array.isArray(input.skills)) throw new ClientError("技能配置无效")
  rules.push({ action: "skill", resource: "*", effect: "deny" })
  for (const id of new Set(input.skills)) {
    if (!valid(id) || (skills && !skills.some((skill) => skill.id === id))) throw new ClientError("关联技能已不可用，请重新选择")
    rules.push({ action: "skill", resource: id, effect: "allow" })
  }
  return rules
}

function serialize(doc: Document, body: string) {
  const fields = Object.entries(doc).map(([key, value]) => key + ": " + JSON.stringify(value))
  const content = marker + fields.join("\n") + "\n---\n" + body + "\n"
  if (Buffer.byteLength(content) > limit) throw new ClientError("文件含配置最多 64 KiB，请缩短正文")
  return content
}

function read(path: string, kind: Kind, id: string) {
  const stat = lstatSync(path, { throwIfNoEntry: false })
  if (!stat) return
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) throw new ClientError("本机文件异常，已停止操作")
  const content = readFileSync(path, "utf8")
  if (!content.startsWith(marker)) return
  const end = content.indexOf("\n---\n", marker.length)
  if (end < 0) throw new ClientError("本机文件格式异常")
  const doc = Bun.YAML.parse(content.slice(marker.length, end)) as Document
  const body = content.slice(end + 5).trim()
  // Don't discard hand-written frontmatter, patterns or additional rules during an edit.
  const rules = doc.permissions ?? []
  const tools = Object.fromEntries(rules.filter((rule) => rule.action !== "skill").map((rule) => [rule.action, rule.effect]))
  const allowed = rules.filter((rule) => rule.action === "skill")
  const skills = allowed.length ? allowed.slice(1).map((rule) => rule.resource) : null
  const item = {
    id, kind, name: doc.name ?? id, description: doc.description, body,
    mode: doc.mode, model: doc.model, agent: doc.agent, tools, skills, auto: !doc["disable-model-invocation"],
    revision: new Bun.CryptoHasher("sha256").update(content).digest("hex"),
  }
  if (content !== serialize(document(kind, item), body))
    throw new ClientError("文件已在智能体中心之外更改")
  return item
}

function document(kind: Kind, input: Input, skills?: Option[]) {
  const doc: Document = { description: label(input.description, 300) }
  if (kind === "skill") {
    doc.name = label(input.name || input.id, 64)
    if (input.auto === false) doc["disable-model-invocation"] = true
    return doc
  }
  if (input.model) doc.model = label(input.model, 256)
  if (kind === "command") {
    if (input.agent) doc.agent = label(input.agent, 64)
    return doc
  }
  if (input.mode !== "primary" && input.mode !== "subagent" && input.mode !== "all") throw new ClientError("请选择智能体类型")
  doc.mode = input.mode
  doc.permissions = permissions(input, skills)
  return doc
}

// Use only the profile and native project overlay. Never accept a directory from the renderer.
function directory(root: string, parts: string[], create = false) {
  let path = root
  for (const part of ["config", "opencode", ...parts]) {
    path = join(path, part)
    const stat = lstatSync(path, { throwIfNoEntry: false })
    if (!stat && !create) return
    if (!stat) mkdirSync(path, { mode: 0o700 })
    if (stat && !stat.isDirectory()) throw new ClientError("本机配置目录异常，已停止操作")
  }
  return path
}

export function prepareCenter(root: string) {
  // Watch the parent before the first overlay is created. Some watchers coalesce new nested directories.
  directory(root, ["project"], true)
}

export function agentCenter(root: string, options: {
  projects: () => Promise<Project[]>
  models: () => Option[]
  installed: () => Option[]
}) {
  const folder = (scope: string, kind: Kind, create = false) =>
    directory(root, scope ? ["project", scope, kind + "s"] : [kind + "s"], create)

  function list(scope: string, notices: string[]) {
    return kinds.flatMap((kind) => {
      const dir = folder(scope, kind)
      if (!dir) return []
      return readdirSync(dir).sort().flatMap((file) => {
        const id = file.endsWith(".md") && file.slice(0, -3)
        if (!valid(id)) return []
        try {
          const item = read(join(dir, file), kind, id)
          if (!item) return []
          const { body, ...summary } = item
          return [summary]
        } catch {
          notices.push(file + " 无法读取，已保留原文件。")
          return []
        }
      })
    })
  }

  async function handle(input: Input) {
    if (input.action === "center-import") return { item: preview(input.content) }
    const notices: string[] = []
    const projects = (await options.projects().catch(() => {
      notices.push("暂时无法读取项目列表，请稍后刷新。")
      return []
    })).filter((p) => p.id !== "global" && /^[a-z0-9][a-z0-9_-]{0,127}$/i.test(p.id) && !/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(p.id))
      .map(({ id, name, canonical }) => ({ id, name, canonical }))
    const scope = input.scope ?? ""
    if (typeof scope !== "string" || (scope && !projects.some((p) => p.id === scope)))
      throw new ClientError("项目不可用，请重新选择作用范围")
    const models = options.models()
    const catalog = () => {
      const warnings = [...notices]
      const items = list(scope, warnings)
      const available = scope ? [...list("", warnings), ...items] : items
      const agents = [...builtins, ...available.filter((item) => item.kind === "agent").map((item) => item.id)]
      const skills = [
        ...options.installed(),
        ...available.filter((item) => item.kind === "skill").map(({ id, name }) => ({ id, name })),
      ]
      return {
        items, projects, scope, models, agents: [...new Set(agents)],
        skills: [...new Map(skills.map((skill) => [skill.id, skill])).values()],
        notice: warnings.join("\n"),
      }
    }
    if (input.action === "center-list") return catalog()
    const { kind, id, revision } = input
    if (kind !== "agent" && kind !== "command" && kind !== "skill") throw new ClientError("未知配置类型")
    if (!valid(id) || (kind === "command" && !/^[a-z][a-z0-9-]*$/.test(id)))
      throw new ClientError("标识最长 64 字，支持小写字母、数字、中文和单个连接符。指令请用小写英文开头且不含中文。")
    if (id === "prism" || id.startsWith("prism-") || reserved[kind].some((name) => name === id))
      throw new ClientError("此名称由系统保留，请换一个名称")
    const existing = folder(scope, kind)
    const previous = existing ? read(join(existing, id + ".md"), kind, id) : undefined
    if (previous ? previous.revision !== revision : revision || input.action !== "center-save")
      throw new ClientError(previous && !revision ? "名称已存在，请换一个名称" : "本机配置已变化，请刷新后重试")
    if (input.action === "center-read") return { item: previous }
    if (input.action === "center-remove" && existing && previous) {
      unlinkSync(join(existing, id + ".md"))
      return catalog()
    }
    if (input.action !== "center-save") throw new ClientError("未知操作")
    if (existing && kind === "skill" && lstatSync(join(existing, "SKILL.md"), { throwIfNoEntry: false }))
      throw new ClientError("技能目录顶层的 SKILL.md 会遮蔽其他技能，请先将它移至独立子目录")
    if (!previous) {
      // OpenCode merges definitions with the same ID across layers, including their permissions.
      const overlaps = scope ? [""] : projects.map((p) => p.id)
      for (const other of [scope, ...overlaps]) {
        const base = folder(other, kind)
        if (!base) continue
        if (lstatSync(join(base, id + ".md"), { throwIfNoEntry: false }) ||
          (kind === "skill" && lstatSync(join(base, id), { throwIfNoEntry: false })))
          throw new ClientError("已有同名的工作区或项目配置，请换一个名称")
      }
    }
    if (input.model && !models.some((model) => model.id === input.model))
      throw new ClientError("所选模型已不可用，请重新选择模型")
    if (kind === "command" && input.agent && !catalog().agents.some((name) => name === input.agent))
      throw new ClientError("所选智能体已不可用，请重新选择")
    const body = markdown(input.body)
    // OpenCode runs inline shell expansions before dispatching the prompt, outside agent tool approval.
    if (kind === "command" && /!`[^`]+`/.test(body)) throw new ClientError("指令模板不支持内联 Shell，请删除 !`…`")
    const skills = kind === "agent" && Array.isArray(input.skills) ? catalog().skills : undefined
    const content = serialize(document(kind, input, skills), body)
    const dir = existing ?? folder(scope, kind, true)
    if (!dir) throw new ClientError("无法创建配置目录")
    const path = join(dir, id + ".md")
    if (!previous) writeFileSync(path, content, { flag: "wx", mode: 0o600 })
    else {
      const temp = join(dir, "." + crypto.randomUUID() + ".tmp")
      try {
        writeFileSync(temp, content, { flag: "wx", mode: 0o600 })
        renameSync(temp, path)
      } finally {
        rmSync(temp, { force: true })
      }
    }
    return catalog()
  }
  return { handle }
}
