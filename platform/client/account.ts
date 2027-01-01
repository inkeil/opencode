import { homedir } from "node:os"
import { join } from "node:path"
import { mkdirSync, renameSync, writeFileSync, unlinkSync, readFileSync } from "node:fs"
import type { Profile } from "../profile"

export const defaultBrand = {
  name: "数智黄淮",
  subtitle: "黄淮学院智能体工作台",
  vendor: "黄淮学院",
  accent: "#004E8C",
}

export type Account = { token: string; expires: number; space?: number; model?: string }
type Space = { id: number; name: string; role: string }
export type Summary = {
  email: string
  // Legacy gateways enforce subscriptions and do not report a mode.
  billingMode?: "internal" | "commercial"
  spaces: Space[]
  active?: Space
  models: { name: string; price: number; profile?: Profile; codeModeEnabled?: boolean }[]
  model?: string
  info?: {
    plan: string | null
    balance: number
    expires: number
    quota: number
    used: number
    budget: number
    spent: number
    personal: number
    mine: number
    tokens: number
    calls?: number
    cost?: number
  }
}
export function address(input: string) {
  const url = URL.parse(input)
  if (
    !url ||
    url.href !== url.origin + "/" ||
    !(
      url.protocol === "https:" ||
      (url.protocol === "http:" && ["127.0.0.1", "localhost", "[::1]"].includes(url.hostname))
    )
  )
    throw Error("请使用 HTTPS 站点或本机 HTTP 地址，不含 /v1")
  return url.origin
}
export let origin = address(Bun.env.PRISM_URL || "http://127.0.0.1:8787")
const dir = join(homedir(), ".prism")
const file = join(dir, new Bun.CryptoHasher("sha256").update(origin).digest("hex") + ".json")

// Native login is private to the current desktop process, even on a shared CLI profile.
let native = false
let memory: Account | undefined
let renew: ((force: boolean) => Promise<void>) | undefined

export function nativeRenew(callback: typeof renew) {
  if (native) renew = callback
}

export function nativeSession(input: string, resume?: unknown) {
  try {
    origin = address(input)
  } catch {
    throw new ClientError("请填写 HTTPS 服务地址或本机 HTTP 地址，不含 /v1")
  }
  native = true
  memory = undefined
  renew = undefined
  if (resume === undefined) return
  const account = resume as Partial<Account> | null
  if (
    !account ||
    typeof account.token !== "string" ||
    !/^[a-f0-9]{64}$/i.test(account.token) ||
    typeof account.expires !== "number" ||
    !Number.isSafeInteger(account.expires) ||
    account.expires <= Date.now() ||
    (account.space !== undefined && !Number.isSafeInteger(account.space)) ||
    (account.model !== undefined && typeof account.model !== "string")
  )
    throw new ClientError("更新前的登录已失效，请重新登录", 401)
  memory = { token: account.token, expires: account.expires, space: account.space, model: account.model }
}
function forget() {
  if (native) memory = undefined
  else unlinkSync(file)
}

export function saved(): Account | undefined {
  if (native) return memory && (renew || memory.expires > Date.now()) ? memory : undefined
  if (!Bun.file(file).size) return
  const account = JSON.parse(readFileSync(file, "utf8"))
  if (account.expires > Date.now()) return account
  forget()
}
function save(account: Account) {
  if (native) {
    // The running relay and workspace selector share the same live access token.
    if (memory?.token === account.token) Object.assign(memory, account)
    else memory = account
    return
  }
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const tmp = file + "." + crypto.randomUUID()
  writeFileSync(tmp, JSON.stringify(account), { mode: 0o600, flag: "wx" })
  renameSync(tmp, file)
}
export class ClientError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}
export async function ensureAccess(account: Account) {
  if (account === memory && renew) await renew(false)
}
export async function request<T>(action: string, data: object, account?: Account): Promise<T> {
  const issuer = origin
  if (!account || account !== memory || !renew || ["退出", "休眠", "断开"].includes(action))
    return send<T>(issuer, action, data, account)
  await ensureAccess(account)
  const token = account.token
  try {
    return await send<T>(issuer, action, data, account)
  } catch (err) {
    if (!(err instanceof ClientError) || err.status !== 401 || account !== memory || !renew) throw err
    if (account.token === token) await renew(true)
    return send<T>(issuer, action, data, account)
  }
}
async function send<T>(issuer: string, action: string, data: object, account?: Account): Promise<T> {
  const res = await fetch(issuer + "/api/experimental/client/action", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: {
      origin: issuer,
      "content-type": "application/json",
      ...(account ? { authorization: "Bearer " + account.token } : {}),
    },
    body: JSON.stringify({ action, ...data }),
  }).catch(() => {
    throw new ClientError("无法连接 " + issuer + "，请检查平台地址和网络")
  })
  const body = await res.json().catch(() => null)
  if (res.status === 401 && !renew && issuer === origin && account && saved()?.token === account.token) forget()
  if (!res.ok || !body) throw new ClientError(body?.error?.message || "平台响应异常", res.status)
  return body
}
// Cancellation can race a token response after the user switches servers.
export async function discard(issuer: string, account: Account) {
  await send(issuer, "退出", {}, account).catch(() => {})
}
export async function login(account: Account) {
  const issuer = origin
  const old = saved()
  try {
    const data = await request<Summary>("状态", {}, account)
    const model = data.models[0]?.name
    if (origin !== issuer || saved()?.token !== old?.token) throw new ClientError("登录已变更，请刷新", 401)
    save({ token: account.token, expires: account.expires, space: data.active?.id, model })
    if (old && old.token !== account.token) await discard(issuer, old)
    return { ...data, model }
  } catch (err) {
    if (old?.token !== account.token) await discard(issuer, account)
    throw err
  }
}
export async function logout() {
  const account = saved()
  if (!account) return
  await request("退出", {}, account).catch((err) => {
    if (err.status !== 401) throw err
  })
  if (saved()?.token === account.token) forget()
}
export function current() {
  const account = saved()
  if (!account) throw new ClientError("请先登录客户端", 401)
  return account
}
export async function summary(account = current(), space = account.space, model = account.model, select = false) {
  const data = await request<Summary>("状态", { space }, account).catch((err) => {
    if (!select && err.status === 403 && space === account.space) return request<Summary>("状态", {}, account)
    throw err
  })
  if (select && model && !data.models.some((x) => x.name === model))
    throw new ClientError(data.billingMode === "internal" ? "此工作区未授权该模型" : "此工作区未授权该模型或订阅已过期")
  const selected = data.models.find((x) => x.name === model) ?? data.models[0]
  // A mode change can temporarily hide every model. Keep the preference, never expose an unavailable model.
  const expired = data.billingMode === "commercial" && data.info && data.info.expires <= Date.now()
  if (data.active?.id !== account.space || (!expired && selected?.name !== account.model)) {
    if (saved()?.token !== account.token) throw new ClientError("登录已变更，请刷新", 401)
    save({ ...account, space: data.active?.id, model: selected?.name })
  }
  return { ...data, model: selected?.name }
}
export function requireModel(data: Summary) {
  const info = data.info
  if (!info || !data.active) throw new ClientError("请联系管理员加入工作区")
  const commercial = data.billingMode !== "internal"
  if (commercial && info.expires <= Date.now()) throw new ClientError("订阅已过期或未开通")
  const model = data.models.find((x) => x.name === data.model)
  if (!model) throw new ClientError("当前工作区没有已授权模型")
  if (commercial && info.used >= info.quota) throw new ClientError("套餐次数已用完")
  if (commercial && info.balance < model.price) throw new ClientError("余额不足")
  if (info.budget && info.spent + model.price > info.budget) throw new ClientError("工作区月预算不足")
  if (info.personal && info.mine + model.price > info.personal) throw new ClientError("个人月预算不足")
  return { space: data.active.id, model: model.name }
}
