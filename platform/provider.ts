import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { isIPv4 } from "node:net"
import { dialect, fail, rows, run } from "./store"
import { priority } from "./client/model-order"

type Input = Record<string, unknown>
type Provider = { name: string; slot: string; enabled: number; url: string | null }
type Credentials = { url: string; key: string }

// Approval belongs to the deployment, not to callers of the console API.
const approved = new Set(
  (Bun.env.PLATFORM_HTTP_UPSTREAMS || "").split(",").map((s) => s.trim().replace(/\/+$/, "")),
)

function address(value: string) {
  const url = URL.parse(value)
  if (
    !url ||
    value.length > 2048 ||
    /[\s\\?#]/.test(value) ||
    url.username ||
    url.password ||
    !["https:", "http:"].includes(url.protocol)
  )
    fail(400, "请填写 HTTP 或 HTTPS 基础地址，不含用户名、密码、查询参数或锚点")
  const base = url.href.replace(/\/+$/, "")
  if (/\/(chat\/completions|models)$/i.test(base)) fail(400, "请填写基础地址，去掉末尾的 /models 或 /chat/completions")
  if (url.protocol === "http:" && !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname)) {
    const host = url.hostname
    if (!isIPv4(host) || !/^(10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host))
      fail(400, "请使用 HTTPS。HTTP 仅限本机或经批准的私有 IPv4 地址")
    if (!approved.has(base))
      fail(400, "该内网 HTTP 地址未获批准。请核对端口和路径，或由部署管理员将完整基础地址加入 PLATFORM_HTTP_UPSTREAMS")
  }
  return base
}

function environment(slot: string) {
  if (!/^[A-Z0-9_]{1,40}$/.test(slot)) fail(400, "供应商代号格式错误")
  const url = Bun.env["UPSTREAM_" + slot + "_URL"]
  const key = Bun.env["UPSTREAM_" + slot + "_KEY"]
  if (!url || !key) fail(503, "请检查供应商环境变量，或填写 API 地址和 Key")
  return { url: address(url), key }
}

// The wrapping key never goes into the database, including for single-file installs.
let master: Buffer | undefined
async function masterKey(): Promise<Buffer> {
  if (master) return master
  const dbPath = Bun.env.PLATFORM_DB || "platform.sqlite"
  const file = Bun.env.PLATFORM_MASTER_KEY_FILE
  const path = file || dbPath + ".key"
  try {
    if (!Bun.env.PLATFORM_MASTER_KEY && !file && !existsSync(path)) {
      const stored = await rows("select 1 from provider_credentials union all select 1 from login_providers limit 1")
      if (master) return master
      if (stored.length) fail(503, "请恢复供应商加密密钥")
      if (dbPath === ":memory:" && dialect === "sqlite") return (master = randomBytes(32))
      writeFileSync(path, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" })
    }
    const hex = Bun.env.PLATFORM_MASTER_KEY || readFileSync(path, "utf8").trim()
    if (!/^[0-9a-f]{64}$/i.test(hex)) fail(503, "供应商加密密钥格式不正确")
    master = Buffer.from(hex, "hex")
    return master
  } catch (err) {
    if (err instanceof Response) throw err
    fail(503, "无法读取或创建供应商加密密钥，请检查服务端配置")
  }
}

export async function seal(name: string, credentials: Credentials) {
  const iv = randomBytes(12)
  const cipher = createCipheriv("aes-256-gcm", await masterKey(), iv)
  cipher.setAAD(Buffer.from(JSON.stringify([name, credentials.url])))
  const encrypted = Buffer.concat([cipher.update(credentials.key, "utf8"), cipher.final()])
  return Buffer.concat([iv, cipher.getAuthTag(), encrypted]).toString("base64")
}

export async function connection(name: string): Promise<Credentials> {
  const [row] = await rows<Provider & { sealed: string | null }>(
    "select p.name,p.slot,p.enabled,c.url,c.sealed from providers p left join provider_credentials c using(name) where p.name=?",
    name,
  )
  if (!row) fail(404, "供应商不存在")
  if (row.url === null) return environment(row.slot)
  return unseal(name, address(row.url), row.sealed!, await masterKey())
}

export async function loginSecret(id: string, config: string, sealed: string) {
  return unseal("oauth:" + id, config, sealed, await masterKey()).key
}

function unseal(name: string, url: string, sealed: string, secret: Buffer) {
  try {
    const data = Buffer.from(sealed, "base64")
    const cipher = createDecipheriv("aes-256-gcm", secret, data.subarray(0, 12))
    cipher.setAAD(Buffer.from(JSON.stringify([name, url])))
    cipher.setAuthTag(data.subarray(12, 28))
    const key = Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString("utf8")
    return { url, key }
  } catch {
    fail(503, "无法解密供应商凭据，请核对服务端加密密钥")
  }
}

export async function providers() {
  const list = await rows<Provider & { modelCount: number; sealed: string | null }>(
    `select p.name,p.slot,p.enabled,c.url,c.sealed,(select count(*) from models where provider=p.name) as "modelCount" from providers p left join provider_credentials c using(name) order by p.name`,
  )
  const secret = list.some((p) => p.url !== null) ? await masterKey() : undefined
  return list.map(({ sealed, url, ...p }) => {
    const managed = url !== null
    const auth = managed && !unseal(p.name, url, sealed!, secret!).key ? "none" : "bearer"
    try {
      const base = managed ? address(url) : environment(p.slot).url
      return { ...p, url: base, auth, managed, configured: true }
    } catch {
      return { ...p, url: url ?? "", auth, managed, configured: false }
    }
  })
}

async function credentials(name: string, input: Input) {
  if (input.auth !== undefined && input.auth !== "bearer" && input.auth !== "none") fail(400, "请选择鉴权方式")
  if (input.url !== undefined && typeof input.url !== "string") fail(400, "API 地址格式错误")
  if (input.key !== undefined && typeof input.key !== "string") fail(400, "API Key 格式错误")
  const url = input.url?.trim() ? address(input.url.trim()) : ""
  const key = input.key?.trim()
  if (input.auth === "none") {
    if (key) fail(400, "无鉴权连接不能同时填写 API Key")
    if (!url && !name) fail(400, "请填写 API 地址")
    // An authenticated empty value means no header. Literal "empty" remains a Bearer key.
    return { url: url || (await connection(name)).url, key: "" }
  }
  if (key) {
    if (!url) fail(400, "请填写 API 地址")
    if (!/^[\x21-\x7e]{1,4096}$/.test(key)) fail(400, "请只填写 API Key，去掉 Bearer 前缀和空格")
    if (name === key || (key.length >= 8 && url.includes(key))) fail(400, "请勿在名称或地址中填写 API Key")
    return { url, key }
  }
  if (!name) fail(400, "请填写 API Key")
  const saved = await connection(name)
  if (input.auth === "bearer" && !saved.key) fail(400, "切换到密钥鉴权时请填写 API Key")
  if (url && url !== saved.url) fail(400, "更改 API 地址时必须重新填写 API Key")
  return saved
}

// Called inside the console write transaction. A slot-based provider stays intact
// until the administrator explicitly supplies credentials to replace it.
export async function saveProvider(name: string, input: Input) {
  if (input.enabled !== "启用" && input.enabled !== "停用") fail(400, "请选择供应商状态")
  const enabled = +(input.enabled === "启用")
  const exists = (await rows("select 1 from providers where name=?", name)).length > 0
  if (exists && input.editing === "0") fail(409, "供应商已存在，请从列表编辑")
  if (!exists && input.editing === "1") fail(404, "供应商不存在")
  if (input.slot !== undefined) {
    if (typeof input.slot !== "string" || input.url || input.key || input.auth !== undefined) fail(400, "请选择一种配置方式")
    if ((await rows("select 1 from provider_credentials where name=?", name)).length) fail(409, "此供应商已由后台管理")
    const slot = input.slot.trim()
    environment(slot)
    await run(
      "insert into providers(name,slot,enabled) values(?,?,?) on conflict(name) do update set slot=excluded.slot,enabled=excluded.enabled",
      name,
      slot,
      enabled,
    )
    return
  }
  if (typeof input.url !== "string" || !input.url.trim()) fail(400, "请填写 API 地址")
  const replace = input.auth === "none" || (typeof input.key === "string" && input.key.trim())
  if (!exists && !replace) fail(400, "新供应商需要 API Key")
  const config = await credentials(name, input)
  if (!replace) {
    await run("update providers set enabled=? where name=?", enabled, name)
    return
  }
  const sealed = await seal(name, config)
  await run(
    "insert into providers(name,slot,enabled) values(?,'',?) on conflict(name) do update set slot='',enabled=excluded.enabled",
    name,
    enabled,
  )
  await run(
    "insert into provider_credentials(name,url,sealed) values(?,?,?) on conflict(name) do update set url=excluded.url,sealed=excluded.sealed",
    name,
    config.url,
    sealed,
  )
}

async function catalog(response: Response, key: string) {
  if (!response.ok) {
    await response.body?.cancel()
    const code = response.status
    if (code === 401 || code === 403) fail(502, "供应商拒绝访问（HTTP " + code + "），请检查 API Key 和权限")
    if (code === 404 || code === 405) fail(502, "供应商不支持此模型列表接口，请核对地址是否需要 /v1，或手动填写模型 ID")
    if (code === 429) fail(502, "供应商限流（HTTP 429），请稍后重试")
    fail(502, "模型列表请求失败（HTTP " + code + "）")
  }
  if (!response.body) fail(502, "供应商未返回模型列表")
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body) {
    size += chunk.byteLength
    if (size > 2 * 1024 * 1024) fail(502, "供应商模型列表超过 2 MB，请手动填写模型 ID")
    chunks.push(chunk)
  }
  const body = JSON.parse(Buffer.concat(chunks).toString("utf8"))
  if (!Array.isArray(body?.data)) fail(502, "无法识别模型列表，请检查 OpenAI 兼容 API 基础地址")
  const ids = new Set<string>()
  for (const item of body.data) {
    const id = item?.id
    if (typeof id !== "string" || !id.trim() || id.length > 100 || /[\x00-\x1f]/.test(id)) continue
    if (id === key || (key.length >= 8 && id.includes(key))) continue
    ids.add(id.trim())
    if (ids.size > 2000) fail(502, "模型超过 2000 个，请手动填写模型 ID")
  }
  if (body.data.length && !ids.size) fail(502, "供应商没有返回有效的模型 ID")
  return [...ids].sort((a, b) => priority(a) - priority(b) || a.localeCompare(b))
}

export async function discover(input: Input, signal: AbortSignal) {
  const name = typeof input.name === "string" ? input.name.trim() : ""
  const source = await credentials(name, input)
  const start = performance.now()
  const timeout = AbortSignal.timeout(12000)
  try {
    const response = await fetch(source.url + "/models", {
      headers: source.key
        ? { Authorization: "Bearer " + source.key, Accept: "application/json" }
        : { Accept: "application/json" },
      redirect: "error",
      signal: AbortSignal.any([signal, timeout]),
    })
    const models = await catalog(response, source.key)
    return { models, latencyMs: Math.round(performance.now() - start) }
  } catch (err) {
    if (err instanceof Response) throw err
    if (timeout.aborted) fail(504, "供应商连接超时，请检查网络或 API 地址")
    if (err instanceof SyntaxError) fail(502, "供应商未返回 JSON，请检查 API 基础地址")
    fail(502, "无法连接供应商，请检查地址、网络和证书。仅支持直连，不跟随重定向")
  }
}
