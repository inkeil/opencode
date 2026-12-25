import { createHash, randomBytes } from "node:crypto"
import { fail, hash, log, rows, run, secret, transaction } from "./store"

const client = "prism-desktop"
const scope = "prism:client"
const opaque = /^[A-Za-z0-9_-]{43}$/
export const nonce = () => randomBytes(32).toString("base64url")
export const challenge = (verifier: string) => createHash("sha256").update(verifier).digest("base64url")

// Short-lived, single-use values are intentionally lost on restart. The platform
// owns one active server per store. Never persist browser state or raw codes.
export function pending<T>(ttl: number) {
  const entries = new Map<string, { expires: number; data: T }>()
  setInterval(() => {
    for (const [key, value] of entries) {
      if (value.expires > Date.now()) break
      entries.delete(key)
    }
  }, 15000).unref()
  return {
    issue(data: T) {
      if (entries.size >= 4096) fail(429, "授权请求过多，请稍后再试")
      const code = nonce()
      entries.set(hash(code), { data, expires: Date.now() + ttl })
      return code
    },
    take(code: string, matches: (data: T) => boolean) {
      if (!opaque.test(code)) return
      const key = hash(code)
      const value = entries.get(key)
      if (!value || value.expires <= Date.now() || !matches(value.data)) return
      entries.delete(key)
      return value.data
    },
  }
}
const codes = pending<{ sid: string; redirect: string; challenge: string }>(60000)

export async function account(sid: string) {
  const [actor] = await rows<{ email: string; root: number }>(
    "select u.email,u.root from sessions s join users u using(email) where u.status='正常' and hash=? and expires>?",
    sid,
    Date.now(),
  )
  return actor
}

export async function newSession(email: string, origin: string, desktop = false) {
  const token = secret()
  await run(
    "insert into sessions values(?,?,?)",
    (desktop ? "client:" : "") + hash(token),
    email,
    Date.now() + 43200000,
  )
  await log(0, email, "登录", origin)
  return token
}

export function desktopRequest(query: unknown) {
  if (typeof query !== "string" || !query.startsWith("?") || query.length > 2048) fail(400, "无效的授权请求")
  const params = new URLSearchParams(query)
  const redirect = params.get("redirect_uri") || ""
  const state = params.get("state") || ""
  const challenge = params.get("code_challenge") || ""
  const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})\/oauth\/callback$/.exec(redirect)?.[1]
  if (
    params.size !== 7 ||
    params.get("client_id") !== client ||
    params.get("response_type") !== "code" ||
    params.get("scope") !== scope ||
    params.get("code_challenge_method") !== "S256" ||
    !opaque.test(state) ||
    !opaque.test(challenge) ||
    !port ||
    Number(port) < 1024 ||
    Number(port) > 65535
  )
    fail(400, "授权请求无效，请从 Prism 客户端重新发起登录")
  return { redirect, state, challenge, query: "?" + params.toString() }
}

export async function desktopAction(action: string, input: Record<string, unknown>, sid: string, origin: string) {
  const request = desktopRequest(input.query)
  const user = await account(sid)
  if (action === "授权信息")
    return { email: user?.email ?? null, origin, client: "OpenCode Prism", redirect: request.redirect }
  if (typeof input.approve !== "boolean") fail(400, "请确认或拒绝授权")
  const callback = new URL(request.redirect)
  callback.searchParams.set("state", request.state)
  callback.searchParams.set("iss", origin)
  if (input.approve) {
    if (!user) fail(401, "请重新登录")
    if (user.email !== input.email) fail(409, "登录账号已变更，请重新确认")
    callback.searchParams.set("code", codes.issue({ sid, redirect: request.redirect, challenge: request.challenge }))
  } else callback.searchParams.set("error", "access_denied")
  return { location: callback.href }
}

export async function exchange(req: Request) {
  const headers = { "cache-control": "no-store", pragma: "no-cache" }
  const error = (error: string) => Response.json({ error }, { status: 400, headers })
  if (
    req.method !== "POST" ||
    req.headers.has("origin") ||
    req.headers.get("content-type")?.split(";")[0]?.toLowerCase() !== "application/x-www-form-urlencoded"
  )
    return error("invalid_request")
  const body = await req.text()
  if (body.length > 2048) return error("invalid_request")
  const params = new URLSearchParams(body)
  const verifier = params.get("code_verifier") || ""
  if (
    params.size !== 5 ||
    params.get("grant_type") !== "authorization_code" ||
    params.get("client_id") !== client ||
    !params.has("code") ||
    !params.has("redirect_uri") ||
    !/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)
  )
    return error("invalid_request")
  const grant = codes.take(params.get("code")!, () => true)
  if (!grant || grant.redirect !== params.get("redirect_uri") || grant.challenge !== challenge(verifier))
    return error("invalid_grant")
  return transaction(async () => {
    const actor = await account(grant.sid)
    if (!actor) return error("invalid_grant")
    const token = await newSession(actor.email, "OpenCode 客户端", true)
    return Response.json({ access_token: token, token_type: "Bearer", expires_in: 43200, scope }, { headers })
  })
}
