import { createHash, randomBytes } from "node:crypto"
import { hostname } from "node:os"
import { address, ClientError, discard, type Account } from "./account"

const client = "prism-desktop"
const scope = "prism:client"
const callback = "/oauth/callback"

function page(title: string, message: string, status = 200) {
  const nonce = randomBytes(16).toString("base64")
  // Only static application text is rendered here. Never reflect a query value.
  return new Response(
    `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>${title} · 棱镜</title>
    <script nonce="${nonce}">history.replaceState(null, "", location.pathname)</script>
    <style nonce="${nonce}">body{margin:14vh auto;max-width:28rem;padding:2rem;font:16px/1.7 system-ui;color:#173b37;background:#f4f9f7}strong{color:#007965}h1{font-size:1.65rem}</style>
    <strong>◈ 棱镜 · OpenCode</strong><h1>${title}</h1><p>${message}</p></html>`,
    {
      status,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "referrer-policy": "no-referrer",
        "x-content-type-options": "nosniff",
        "content-security-policy": `default-src 'none'; script-src 'nonce-${nonce}'; style-src 'nonce-${nonce}'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`,
        connection: "close",
      },
    },
  )
}

export type Refresh = { refreshToken: string; expires: number; remember: boolean }
type Grant = Account & { refresh?: Refresh }

export async function supportsDeviceLogin(origin: string) {
  const res = await fetch(origin + "/api/client/bootstrap", {
    redirect: "error",
    signal: AbortSignal.timeout(5000),
  }).catch(() => undefined)
  return !!res?.ok && (await res.json().catch(() => null))?.supportsDeviceLogin === true
}

async function exchange(origin: string, fields: Record<string, string>, remember?: boolean): Promise<Grant> {
  const start = Date.now()
  const res = await fetch(origin + "/oauth/token", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: client, ...fields }),
  }).catch(() => {
    throw new ClientError("暂时无法连接登录服务，请检查网络后重试", 503)
  })
  const token = await res.json().catch(() => null)
  if (res.status === 400 && token?.error === "invalid_grant") throw new ClientError("登录已失效，请重新登录", 401)
  if (
    !res.ok ||
    typeof token?.access_token !== "string" ||
    !/^[a-f0-9]{64}$/i.test(token.access_token) ||
    token.token_type !== "Bearer" ||
    token.scope !== scope ||
    !Number.isSafeInteger(token.expires_in) ||
    token.expires_in <= 0 ||
    !Number.isSafeInteger(start + token.expires_in * 1000)
  )
    throw new ClientError("服务暂时无法完成登录，请稍后重试", 503)
  const account = { token: token.access_token as string, expires: start + token.expires_in * 1000 }
  if (remember === undefined) return account
  if (
    typeof token.refresh_token !== "string" ||
    !/^[a-f0-9]{64}$/i.test(token.refresh_token) ||
    token.remember_device !== remember ||
    !Number.isSafeInteger(token.refresh_expires_in) ||
    token.refresh_expires_in <= 0 ||
    !Number.isSafeInteger(start + token.refresh_expires_in * 1000)
  )
    throw new ClientError("服务返回的续期信息无效，请重新登录", 503)
  return {
    ...account,
    refresh: { refreshToken: token.refresh_token, expires: start + token.refresh_expires_in * 1000, remember },
  }
}

export async function refresh(origin: string, device: Refresh) {
  if (device.expires <= Date.now()) throw new ClientError("登录已到期，请重新登录", 401)
  return exchange(origin, { grant_type: "refresh_token", refresh_token: device.refreshToken }, device.remember)
}

export async function revoke(origin: string, device: Refresh) {
  await fetch(origin + "/oauth/revoke", {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(15000),
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: client, token: device.refreshToken }),
  }).catch(() => {})
}

export function authorize(input: string, remember?: boolean) {
  const origin = address(input)
  const state = randomBytes(32).toString("base64url")
  const verifier = randomBytes(32).toString("base64url")
  const expires = Date.now() + 300000
  const { promise, resolve, reject } = Promise.withResolvers<Grant>()
  let outcome: Grant | ClientError | undefined
  let exchanging = false

  function finish(value: Grant | ClientError) {
    if (outcome) return
    outcome = value
    clearTimeout(timer)
    if (value instanceof ClientError) reject(value)
    else resolve(value)
  }
  function poll() {
    if (outcome instanceof ClientError) throw outcome
    return outcome
  }
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    development: false,
    idleTimeout: 20,
    maxRequestBodySize: 4096,
    async fetch(req, listener) {
      const url = new URL(req.url)
      if (
        req.method !== "GET" ||
        req.headers.get("host") !== listener.url.host ||
        url.origin !== listener.url.origin ||
        url.pathname !== callback
      )
        return new Response(null, { status: 404 })
      const query = url.searchParams
      const code = query.get("code")
      const denied = query.get("error") === "access_denied"
      if (
        query.size !== 3 ||
        query.get("state") !== state ||
        query.get("iss") !== origin ||
        (!denied && (!code || !/^[A-Za-z0-9_-]{43}$/.test(code)))
      )
        return page("无法确认授权请求", "请返回发起登录的客户端，重新打开授权页。", 400)
      if (outcome || exchanging) return page("此请求已处理", "请返回客户端查看登录状态。", 409)
      if (!code) {
        finish(new ClientError("已拒绝授权，请重新登录"))
        return page("已拒绝授权", "你可以关闭此页，返回客户端重新登录。")
      }
      exchanging = true
      try {
        const account = await exchange(
          origin,
          {
            grant_type: "authorization_code",
            code,
            code_verifier: verifier,
            redirect_uri: redirect,
          },
          remember,
        )
        if (outcome) {
          void discard(origin, account)
          return page("授权已取消或超时", "请返回客户端重新登录。", 410)
        }
        finish(account)
        return page("授权成功", "请返回客户端继续使用。现在可以关闭此页。")
      } catch {
        if (outcome) return page("授权已取消或超时", "请返回客户端重新登录。", 410)
        finish(new ClientError("授权码兑换失败，请检查平台连接并重新登录"))
        return page("未能完成授权", "请检查平台连接并返回客户端重新登录。", 502)
      }
    },
    error: () => page("无法完成授权", "请返回客户端重新登录。", 500),
  })
  const redirect = server.url.origin + callback
  const timer = setTimeout(() => finish(new ClientError("授权已超时，请重新登录")), expires - Date.now())
  // Polling clients may not await the promise. Handle both outcomes and let the callback response drain.
  const close = () => void server.stop()
  void promise.then(close, close)
  const url = new URL(origin + "/oauth/authorize")
  url.search = new URLSearchParams({
    response_type: "code",
    client_id: client,
    scope,
    redirect_uri: redirect,
    state,
    code_challenge: createHash("sha256").update(verifier).digest("base64url"),
    code_challenge_method: "S256",
  }).toString()
  if (remember !== undefined) {
    url.searchParams.set("remember_device", remember ? "1" : "0")
    const name = hostname()
    if (/^[\p{L}\p{N}_.-]{1,64}$/u.test(name)) url.searchParams.set("device_name", name)
  }
  return {
    url: url.href,
    expires,
    result: promise,
    poll,
    cancel: () => finish(new ClientError("已取消授权")),
  }
}
