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
type Device = { rememberDevice: boolean | null; deviceName: string | null }
const codes = pending<{ sid: string; redirect: string; challenge: string } & Device>(60000)
const hour = 3600_000
const idle = 7 * 24 * hour
const lifetime = 30 * 24 * hour

export async function account(sid: string) {
  const [actor] = await rows<{ email: string; root: number; campusId: string | null }>(
    `select u.email,u.root,i.subject "campusId" from sessions s join users u using(email)
     left join campus_accounts c on c.email=u.email
     left join login_identities i on i.provider=c.provider and i.email=c.email
     where u.status='正常' and s.hash=? and s.expires>?`,
    sid,
    Date.now(),
  )
  return actor && { ...actor, campus: !!actor.campusId }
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

// A second digest with its own domain identifies sessions across rotations.
// Neither access/refresh digests nor the database join key leave this module.
function publicId(key: string) {
  return hash("prism-session:" + key)
}

export async function sessions(email: string, sid: string) {
  const devices = await rows<{
    hash: string
    expires: number
    device_name: string | null
    remembered: number | null
    created: number | null
    refreshed: number | null
  }>(
    `select s.hash,s.expires,d.device_name,d.remembered,d.created,d.refreshed from sessions s
     left join device_sessions d on d.session=s.hash where s.email=? and s.expires>? order by s.expires desc`,
    email,
    Date.now(),
  )
  return devices.map((item) => ({
    id: publicId(item.hash),
    currentSession: Number(item.hash === sid),
    kind: item.hash.startsWith("client:") || item.hash.startsWith("device:") ? "桌面客户端" : "控制台",
    expires: item.expires,
    deviceName: item.device_name,
    remembered: !!item.remembered,
    created: item.created,
    refreshed: item.refreshed,
    absoluteExpires: item.created === null ? null : item.created + lifetime,
  }))
}

export async function revokeSession(email: string, sid: string, id: string) {
  const owned = await rows<{ hash: string }>(
    "select hash from sessions where email=? and hash<>? and expires>?",
    email,
    sid,
    Date.now(),
  )
  const item = owned.find((row) => publicId(row.hash) === id)
  if (!item) fail(404, "会话不存在或已失效，请刷新列表")
  await run("delete from sessions where hash=?", item.hash)
}

export function desktopRequest(query: unknown) {
  if (typeof query !== "string" || !query.startsWith("?") || query.length > 2048) fail(400, "无效的授权请求")
  const params = new URLSearchParams(query)
  const redirect = params.get("redirect_uri") || ""
  const state = params.get("state") || ""
  const challenge = params.get("code_challenge") || ""
  const remember = params.get("remember_device")
  const deviceName = params.get("device_name")
  const port = /^http:\/\/127\.0\.0\.1:([1-9]\d{3,4})\/oauth\/callback$/.exec(redirect)?.[1]
  if (
    params.size !== 7 + Number(remember !== null) + Number(deviceName !== null) ||
    (remember !== null && remember !== "1" && remember !== "0") ||
    (deviceName !== null && (remember === null || !/^[\p{L}\p{N}_.-]{1,64}$/u.test(deviceName))) ||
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
    fail(400, "授权请求无效，请从桌面客户端重新发起登录")
  return {
    redirect,
    state,
    challenge,
    rememberDevice: remember === null ? null : remember === "1",
    deviceName,
    query: "?" + params.toString(),
  }
}

export async function desktopAction(
  action: string,
  input: Record<string, unknown>,
  sid: string,
  origin: string,
  client: string,
) {
  const request = desktopRequest(input.query)
  const user = await account(sid)
  const { redirect, challenge, rememberDevice, deviceName } = request
  if (action === "授权信息")
    return { email: user?.email ?? null, campusId: user?.campusId, origin, client, redirect, rememberDevice, deviceName }
  if (typeof input.approve !== "boolean") fail(400, "请确认或拒绝授权")
  const callback = new URL(request.redirect)
  callback.searchParams.set("state", request.state)
  callback.searchParams.set("iss", origin)
  if (input.approve) {
    if (!user) fail(401, "请重新登录")
    if (user.email !== input.email) fail(409, "登录账号已变更，请重新确认")
    callback.searchParams.set("code", codes.issue({ sid, redirect, challenge, rememberDevice, deviceName }))
  } else callback.searchParams.set("error", "access_denied")
  return { location: callback.href }
}

// Keep the family ID stable for the existing gateway passes. Never use a
// refresh token as an access token, a console cookie or a public device ID.
async function issue(session: string, remembered: boolean, created: number, now: number) {
  const until = Math.min(now + idle, created + lifetime)
  const seconds = Math.floor((until - now) / 1000)
  if (seconds <= 0) {
    await run("delete from sessions where hash=?", session)
    return
  }
  const token = secret()
  const refresh = secret()
  const expires = Math.min(2 * hour / 1000, seconds)
  await run("update sessions set expires=? where hash=?", until, session)
  await run(
    "update device_sessions set access_hash=?,access_expires=?,refreshed=? where session=?",
    hash(token),
    now + expires * 1000,
    now,
    session,
  )
  await run("insert into device_refreshes(hash,session) values(?,?)", hash(refresh), session)
  return {
    access_token: token,
    token_type: "Bearer",
    expires_in: expires,
    scope,
    refresh_token: refresh,
    refresh_expires_in: seconds,
    remember_device: remembered,
  }
}

async function rotate(token: string, revoke: boolean) {
  const digest = hash(token)
  const [device] = await rows<{
    session: string
    used: number
    remembered: number
    created: number
    expires: number
    email: string
    status: string
  }>(
    `select d.session,r.used,d.remembered,d.created,s.expires,u.email,u.status from device_refreshes r
     join device_sessions d on d.session=r.session join sessions s on s.hash=d.session
     join users u on u.email=s.email where r.hash=?`,
    digest,
  )
  if (!device) return
  const now = Date.now()
  // Both stores serialize writers. Commit family revocation on reuse rather
  // than throwing an error that would roll the deletion back.
  if (revoke || device.used || device.expires <= now || device.status !== "正常") {
    await run("delete from sessions where hash=?", device.session)
    if (revoke || device.used) await log(0, device.email, revoke ? "退出" : "刷新令牌重复使用", "桌面客户端")
    return
  }
  await run("update device_refreshes set used=1 where hash=?", digest)
  return issue(device.session, !!device.remembered, device.created, now)
}

export async function exchange(req: Request, revoke = false) {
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
  if (params.get("client_id") !== client) return error("invalid_request")
  if (revoke || params.get("grant_type") === "refresh_token") {
    const token = params.get(revoke ? "token" : "refresh_token") || ""
    if (params.size !== (revoke ? 2 : 3) || !/^[a-f0-9]{64}$/.test(token)) return error("invalid_request")
    const result = await transaction(() => rotate(token, revoke))
    if (revoke) return Response.json({}, { headers })
    return result ? Response.json(result, { headers }) : error("invalid_grant")
  }
  const verifier = params.get("code_verifier") || ""
  if (
    params.size !== 5 ||
    params.get("grant_type") !== "authorization_code" ||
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
    if (grant.rememberDevice !== null) {
      const now = Date.now()
      const session = "device:" + hash(secret())
      await run("insert into sessions values(?,?,?)", session, actor.email, now + idle)
      await run(
        "insert into device_sessions(session,device_name,remembered,created,refreshed,access_expires) values(?,?,?,?,?,0)",
        session,
        grant.deviceName,
        +grant.rememberDevice,
        now,
        now,
      )
      await log(0, actor.email, "登录", "桌面客户端")
      return Response.json(await issue(session, grant.rememberDevice, now, now), { headers })
    }
    // Clients through 2.6.10 have no refresh loop and require the original twelve hours.
    const token = await newSession(actor.email, "桌面客户端", true)
    return Response.json({ access_token: token, token_type: "Bearer", expires_in: 43200, scope }, { headers })
  })
}
