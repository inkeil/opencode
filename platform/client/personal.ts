import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { ClientError } from "./account"
import { chat, httpFailure } from "./model-response"
import { presets, priority } from "./model-order"

type Input = Record<string, unknown>
export type PersonalModel = { id: string; url: string; model: string; name: string; tools: boolean; hasKey: boolean }
const digest = (value: string) => new Bun.CryptoHasher("sha256").update(value).digest("hex")
const validID = /^[\p{L}\p{N}_][\p{L}\p{N}_.:/@+-]{0,199}$/u
const label = /^[^\x00-\x1f\x7f<>]{1,100}$/u
const local = new Set(["localhost", "127.0.0.1", "[::1]"])
const privateHost = /^(?:10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)\d{1,3}(?:\.\d{1,3}){1,2}$/

function address(value: unknown, keyed: boolean) {
  const url = typeof value === "string" && value.length <= 512 && URL.parse(value)
  if (!url || !url.hostname || url.username || url.password || url.href.includes("?") || url.href.includes("#") ||
    !/^\/[A-Za-z0-9._~/-]*$/.test(url.pathname))
    throw new ClientError("请填写 API 基础地址，不含账号、密钥或查询参数。")
  if (url.protocol !== "https:" && !(url.protocol === "http:" &&
    (local.has(url.hostname) || (!keyed && privateHost.test(url.hostname)))))
    throw new ClientError("请使用 HTTPS。本机服务可使用 HTTP，内网 HTTP 服务请勿填写密钥。")
  return url.href.replace(/\/+$/, "").replace(/\/(?:chat\/completions|models)$/i, "")
}

function connection(input: Input) {
  const key = typeof input.key === "string" ? input.key.trim() : ""
  if (!/^[!-~]{0,1024}$/.test(key)) throw new ClientError("API 密钥格式无效，请只粘贴密钥本身。")
  const url = address(input.url, !!key)
  if (!key && presets.some((item) => item.url === url)) throw new ClientError("请填写所选供应商的 API 密钥。")
  if (key.length >= 8 && url.includes(key)) throw new ClientError("请从地址中移除密钥。")
  return { url, key }
}

function entry(data: Input, url: string, hasKey: boolean): PersonalModel {
  const model = typeof data.model === "string" ? data.model.trim() : ""
  if (!validID.test(model)) throw new ClientError("请填写有效的上游模型 ID，不能包含空格。")
  const name = typeof data.name === "string" && data.name.trim() ? data.name.trim() : model
  if (name !== model && !label.test(name)) throw new ClientError("显示名称过长或含有不支持的字符。")
  const id = "local-" + digest(JSON.stringify([url, model])).slice(0, 32)
  return { id, url, model, name, tools: data.tools !== false, hasKey }
}

async function discover(url: string, key: string) {
  const signal = AbortSignal.timeout(15000)
  try {
    const response = await fetch(url + "/models", {
      redirect: "error",
      signal,
      headers: key ? { authorization: "Bearer " + key } : {},
    })
    if (!response.ok) {
      if (response.status === 404 || response.status === 405) throw new ClientError("该接口不支持拉取模型，请手动填写模型 ID。")
      throw new ClientError((await httpFailure(response)).personalMessage())
    }
    if (!response.body) return []
    const chunks: Uint8Array[] = []
    let size = 0
    for await (const part of response.body) {
      if ((size += part.length) > 2097152) throw new ClientError("模型列表过大，请手动填写模型 ID。")
      chunks.push(part)
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"))
    if (!Array.isArray(body?.data)) throw new ClientError("没有收到有效的模型列表，请核对地址或手动填写模型 ID。")
    const models = new Set<string>()
    for (const row of body.data) {
      if (typeof row?.id === "string" && validID.test(row.id) && (!key || !row.id.includes(key))) models.add(row.id)
    }
    return [...models].sort((a, b) => priority(a) - priority(b) || a.localeCompare(b)).slice(0, 500)
  } catch (err) {
    if (err instanceof ClientError) throw err
    throw new ClientError(signal.aborted ? "拉取超时，可手动填写模型 ID。" : "无法拉取列表，请检查接口地址或手动填写模型 ID。")
  }
}

export function personalModels(root: string, profile: string, allowed: () => Promise<boolean | undefined>) {
  const directory = join(root, "personal")
  const file = (id: string) => join(directory, id + ".json")
  // Bind each credential to both the account profile and the original destination.
  // Editing a file cannot redirect a saved key to a different host, port or path.
  const vault = (item: PersonalModel) => ({ service: "Prism.model." + profile, name: item.id })
  function list() {
    if (!existsSync(directory)) return []
    const items: PersonalModel[] = []
    for (const name of readdirSync(directory)) {
      if (!/^local-[a-f0-9]{32}\.json$/.test(name)) continue
      try {
        const raw = JSON.parse(readFileSync(join(directory, name), "utf8"))
        const item = entry(raw, address(raw.url, raw.hasKey === true), raw.hasKey === true)
        if (item.id + ".json" === name) items.push(item)
      } catch {
        // A malformed local record must not take down the workspace models.
      }
    }
    return items.sort((a, b) => priority(a.model, a.url) - priority(b.model, b.url) || a.name.localeCompare(b.name))
  }
  async function handle(input: Input) {
    const enabled = await allowed()
    const before = list()
    const result = () => ({ enabled, models: list(), presets })
    if (enabled === undefined && input.action !== "personal-remove")
      return { ...result(), error: "暂时无法确认工作区权限，请检查网关连接后重试。" }
    if (input.action === "personal-list") return result()
    if (input.action === "personal-remove") {
      const item = before.find((candidate) => candidate.id === input.id)
      if (!item) throw new ClientError("模型已移除，请刷新列表。")
      if (item.hasKey) await Bun.secrets.delete(vault(item)).catch(() => {
        throw new ClientError("无法删除 Windows 凭据，请检查凭据管理器后重试。")
      })
      rmSync(file(item.id), { force: true })
      return result()
    }
    if (!enabled) return { ...result(), error: "当前工作区未开放个人模型，请确认计费模式和访问权限。" }
    const { url, key } = connection(input)
    if (input.action === "personal-discover") return { ...result(), discovered: await discover(url, key) }
    if (input.action !== "personal-save") throw new ClientError("未知的个人模型操作。")
    const item = entry(input, url, !!key)
    if (key.length >= 8 && (item.model.includes(key) || item.name.includes(key)))
      throw new ClientError("请从模型 ID 或显示名称中移除密钥。")
    const old = before.find((candidate) => candidate.id === item.id)
    if (!old && before.length >= 50) throw new ClientError("个人模型已达 50 个，请先移除不再使用的模型。")
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const tmp = file(item.id) + "." + crypto.randomUUID()
    try {
      writeFileSync(tmp, JSON.stringify(item), { flag: "wx", mode: 0o600 })
      if (key) await Bun.secrets.set({ ...vault(item), value: key })
      else if (old?.hasKey) await Bun.secrets.delete(vault(item))
      renameSync(tmp, file(item.id))
    } catch {
      throw new ClientError("无法保存个人模型，请检查 Windows 凭据管理器和本机目录权限。")
    } finally {
      rmSync(tmp, { force: true })
    }
    return result()
  }
  async function relay(req: Request) {
    const failure = (message: string, status = 400) =>
      Response.json({ error: { type: "platform_error", message } }, { status, headers: { "x-should-retry": "false" } })
    const input = await req.json().catch(() => null)
    if (!Array.isArray(input?.messages) || !input.messages.length || (input.n ?? 1) !== 1 ||
        typeof (input.stream ?? false) !== "boolean") return failure("请检查模型、消息与流式参数。")
    const item = list().find((candidate) => candidate.id === input.model)
    if (!item || !(await allowed())) return failure("个人模型不可用，请检查工作区使用模式和个人模型设置。", 403)
    const key = item.hasKey ? await Bun.secrets.get(vault(item)).catch(() => null) : undefined
    if (item.hasKey && !key) return failure("无法读取个人密钥，请在个人模型设置中重新保存。", 403)
    return chat(req, input, {
      remote: item.model,
      upstream: { url: item.url, key: key || undefined },
      profile: { tools: item.tools, temperature: true, maxTokensField: "auto" },
    })
  }
  return { list, handle, relay }
}
