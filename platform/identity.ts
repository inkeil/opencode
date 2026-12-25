import { account, challenge, desktopRequest, newSession, nonce, pending } from "./oauth"
import { loginSecret, seal } from "./provider"
import { fail, hash, log, rows, run, transaction } from "./store"

type Input = Record<string, unknown>
type Provider = {
  id: string
  name: string
  config: string
  scope: string
  enabled: number
  sealed: string
  revision: string
}
type Config = {
  type: "github" | "oauth2"
  clientId: string
  authorizeUrl: string
  tokenUrl: string
  userUrl: string
  subjectField: string
}
const github = {
  authorizeUrl: "https://github.com/login/oauth/authorize",
  tokenUrl: "https://github.com/login/oauth/access_token",
  userUrl: "https://api.github.com/user",
  subjectField: "id",
}
const base = "/oauth/providers/"
const callback = (id: string) => base + id + "/callback"

function field(input: Input, key: string, max: number, optional = false) {
  const raw = input[key] ?? ""
  if (typeof raw !== "string" || (!optional && !raw.trim()) || raw.length > max || /[\x00-\x1f\x7f]/.test(raw))
    fail(400, "请检查登录方式必填项及长度")
  return raw.trim()
}
function endpoint(input: Input, key: string) {
  const raw = field(input, key, 2048)
  const url = URL.parse(raw)
  if (!url || url.protocol !== "https:" || url.username || url.password || /[\\?#\s]/.test(raw))
    fail(400, "请填写 HTTPS 地址，不含用户名、密码、查询参数或锚点")
  return url.href
}

function config(input: Input): Config {
  const type = input.type
  const clientId = field(input, "clientId", 255)
  if (!/^[!-~]+$/.test(clientId)) fail(400, "Client ID 格式错误")
  if (type === "github") return { type, clientId, ...github }
  if (type !== "oauth2") fail(400, "请选择登录类型")
  const subjectField = field(input, "subjectField", 64, true) || "sub"
  if (
    !/^[A-Za-z_][A-Za-z0-9_-]*$/.test(subjectField) ||
    /^(email|login|name|preferred_username|username|phone|phone_number|constructor|prototype|__proto__)$/i.test(
      subjectField,
    )
  )
    fail(400, "请指定稳定、唯一的用户 ID 字段")
  return {
    type,
    clientId,
    authorizeUrl: endpoint(input, "authorizeUrl"),
    tokenUrl: endpoint(input, "tokenUrl"),
    userUrl: endpoint(input, "userUrl"),
    subjectField,
  }
}

async function get(id: string) {
  return (await rows<Provider>("select * from login_providers where id=?", id))[0]
}

async function save(input: Input, id: string, previous?: Provider) {
  if (input.editing !== !!previous) fail(409, "标识已存在或登录方式已删除，请刷新")
  const name = field(input, "name", 50)
  const cfg = config(input)
  const json = JSON.stringify(cfg)
  if (previous && previous.config !== json) fail(409, "应用或身份来源变更时，请使用新的登录方式标识")
  const scope = cfg.type === "github" ? "read:user" : field(input, "scope", 500, true)
  if (scope && !/^[\x21\x23-\x5b\x5d-\x7e]+(?: [\x21\x23-\x5b\x5d-\x7e]+)*$/.test(scope))
    fail(400, "请用空格分隔授权范围")
  const key = field(input, "clientSecret", 4096, !!previous)
  if (
    key &&
    (!/^[!-~]+$/.test(key) ||
      [id, name, scope, ...Object.values(cfg)].some((v) => v === key || (key.length >= 8 && v.includes(key))))
  )
    fail(400, "请检查 Client Secret 格式，勿将密钥填入公开字段")
  const sealed = key ? await seal("oauth:" + id, { url: json, key }) : previous!.sealed
  await run(
    "insert into login_providers(id,name,config,scope,sealed,enabled,revision) values(?,?,?,?,?,?,?) on conflict(id) do update set name=excluded.name,scope=excluded.scope,sealed=excluded.sealed,enabled=excluded.enabled,revision=excluded.revision",
    id,
    name,
    json,
    scope,
    sealed,
    Number(input.enabled),
    nonce(),
  )
}

export async function identityAction(
  action: string,
  input: Input,
  user: { email: string; root: number },
  origin: string,
) {
  if (action === "登录方式") {
    const list = await rows<Provider & { bound: number }>(
      "select p.*,case when i.email is null then 0 else 1 end as bound from login_providers p left join login_identities i on i.provider=p.id and i.email=? where ?=1 or p.enabled=1 or i.email is not null order by p.id",
      user.email,
      user.root,
    )
    return {
      admin: !!user.root,
      callbackBase: origin + base,
      providers: list.map((p) => ({
        ...(user.root ? { ...config(JSON.parse(p.config)), scope: p.scope, configured: !!p.sealed } : {}),
        id: p.id,
        name: p.name,
        enabled: !!p.enabled,
        bound: !!p.bound,
      })),
    }
  }
  if (!["保存登录方式", "登录方式状态", "删除登录方式", "解绑登录方式"].includes(action)) return
  if (action !== "解绑登录方式" && !user.root) fail(403, "需要平台管理员权限")
  const id = field(input, "id", 40)
  if (!/^[a-z][a-z0-9-]*$/.test(id)) fail(400, "标识须以小写字母开头，仅允许小写字母、数字和短横线")
  if ((action === "保存登录方式" || action === "登录方式状态") && typeof input.enabled !== "boolean")
    fail(400, "请选择启用状态")
  const previous = await get(id)
  if (action === "保存登录方式") await save(input, id, previous)
  else if (!previous) fail(404, "登录方式不存在")
  else if (action === "解绑登录方式") {
    if (!(await run("delete from login_identities where provider=? and email=?", id, user.email)).changes)
      fail(409, "当前账号尚未绑定")
  } else if (action === "删除登录方式") {
    if ((await rows("select 1 from login_identities where provider=? limit 1", id)).length)
      fail(409, "还有用户绑定了该登录方式，请先停用并通知用户解绑")
    await run("delete from login_providers where id=?", id)
  } else await run("update login_providers set enabled=?,revision=? where id=?", Number(input.enabled), nonce(), id)
  await log(0, user.email, action, id + (action === "登录方式状态" ? (input.enabled ? " 启用" : " 停用") : ""))
  return { ok: true }
}

type Flow = { id: string; revision: string; verifier: string; browser: string; sid?: string; back: string }
const flows = pending<Flow>(300000)

function browserCookie(origin: string) {
  const url = new URL(origin)
  return url.protocol === "https:" ? "__Secure-prism-flow" : "prism-flow-" + url.port
}
function cookie(origin: string, id: string, value: string) {
  return (
    browserCookie(origin) +
    "=" +
    value +
    "; HttpOnly; Path=" +
    callback(id) +
    "; SameSite=Lax; Max-Age=" +
    (value ? 300 : 0) +
    (origin.startsWith("https:") ? "; Secure" : "")
  )
}

export async function begin(input: Input, sid: string, origin: string) {
  const id = field(input, "id", 40)
  const provider = await get(id)
  if (!provider?.enabled) fail(404, "登录方式已停用")
  const bind = input.mode === "bind"
  if (!bind && input.mode !== "login") fail(400, "请选择登录或绑定")
  if (bind && !(await account(sid))) fail(401, "请先登录再绑定")
  const back = !bind && input.query ? "/oauth/authorize" + desktopRequest(input.query).query : "/"
  const cfg = config(JSON.parse(provider.config))
  const verifier = nonce()
  const browser = nonce()
  const state = flows.issue({
    id,
    revision: provider.revision,
    verifier,
    browser: hash(browser),
    sid: bind ? sid : undefined,
    back,
  })
  const location = new URL(cfg.authorizeUrl)
  location.search = new URLSearchParams({
    response_type: "code",
    client_id: cfg.clientId,
    redirect_uri: origin + callback(id),
    state,
    code_challenge_method: "S256",
    code_challenge: challenge(verifier),
    ...(provider.scope ? { scope: provider.scope } : {}),
  }).toString()
  return Response.json(
    { location: location.href },
    { headers: { "cache-control": "no-store", "set-cookie": cookie(origin, id, browser) } },
  )
}

async function subjectFor(p: Provider, flow: Flow, code: string, origin: string) {
  const cfg = config(JSON.parse(p.config))
  const signal = AbortSignal.timeout(15000)
  const headers = { accept: "application/json", "user-agent": "OpenCode-Prism" }
  async function read(url: string, init: RequestInit) {
    const response = await fetch(url, { ...init, redirect: "error", signal })
    if (!response.ok || !response.body) throw Error()
    const reader = response.body.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > 262144) {
        await reader.cancel()
        throw Error()
      }
      chunks.push(value)
    }
    return JSON.parse(Buffer.concat(chunks).toString("utf8")) as Record<string, unknown>
  }
  const result = await read(cfg.tokenUrl, {
    method: "POST",
    headers,
    body: new URLSearchParams({
      grant_type: "authorization_code",
      client_id: cfg.clientId,
      client_secret: await loginSecret(p.id, p.config, p.sealed),
      redirect_uri: origin + callback(p.id),
      code,
      code_verifier: flow.verifier,
    }),
  })
  const token = result.access_token
  if (
    result.error ||
    typeof token !== "string" ||
    !/^[!-~]{1,16384}$/.test(token) ||
    (result.token_type !== undefined && String(result.token_type).toLowerCase() !== "bearer")
  )
    throw Error()
  const profile = await read(cfg.userUrl, { headers: { ...headers, authorization: "Bearer " + token } })
  if (!Object.hasOwn(profile, cfg.subjectField)) throw Error()
  const subject = profile[cfg.subjectField]
  if (typeof subject === "number" && Number.isSafeInteger(subject)) return String(subject)
  if (
    typeof subject === "string" &&
    subject.length <= 512 &&
    subject.trim() === subject &&
    subject &&
    !/[\x00-\x1f\x7f]/.test(subject)
  )
    return subject
  throw Error()
}

type Result = { status: "bound" | "conflict" | "login" | "unbound" | "failed" | "denied"; token?: string }
async function complete(flow: Flow, subject: string): Promise<Result> {
  const p = await get(flow.id)
  if (!p?.enabled || flow.revision !== p.revision) return { status: "failed" }
  const [owner] = await rows<{ email: string }>(
    "select email from login_identities where provider=? and subject=?",
    p.id,
    subject,
  )
  if (flow.sid) {
    const actor = await account(flow.sid)
    if (!actor) return { status: "failed" }
    if (owner || (await rows("select 1 from login_identities where provider=? and email=?", p.id, actor.email)).length)
      return { status: "conflict" }
    await run("insert into login_identities(provider,subject,email) values(?,?,?)", p.id, subject, actor.email)
    await log(0, actor.email, "绑定登录方式", p.id)
    return { status: "bound" }
  }
  if (!owner) return { status: "unbound" }
  if (!(await rows("select 1 from users where email=? and status='正常'", owner.email)).length)
    return { status: "failed" }
  return { status: "login", token: await newSession(owner.email, "快捷登录 " + p.id) }
}

// Bind the external response to this provider, this browser and the original
// console session. Never use an email from an identity provider for linkage.
export async function callbackResponse(req: Request, origin: string, sessionCookie: (token: string) => string) {
  const url = new URL(req.url)
  const params = url.searchParams
  const browser = new Bun.CookieMap(req.headers.get("cookie") || "").get(browserCookie(origin))
  if (req.method !== "GET" || !browser || params.getAll("state").length !== 1) fail(400, "无效的登录请求，请重新发起")
  const flow = flows.take(params.get("state")!, (f) => callback(f.id) === url.pathname && hash(browser) === f.browser)
  if (!flow) fail(400, "登录请求已失效，请重新发起")
  const headers = new Headers({
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "set-cookie": cookie(origin, flow.id, ""),
  })
  function redirect(result: Result) {
    if (result.token) headers.append("set-cookie", sessionCookie(result.token))
    headers.set("location", origin + flow!.back + "#oauth=" + result.status + (flow!.sid ? "&mode=bind" : ""))
    return new Response(null, { status: 303, headers })
  }
  if (params.has("error")) return redirect({ status: params.get("error") === "access_denied" ? "denied" : "failed" })
  const code = params.get("code")
  if (params.getAll("code").length !== 1 || !code || code.length > 4096) return redirect({ status: "failed" })
  try {
    const p = await get(flow.id)
    if (!p?.enabled || p.revision !== flow.revision) return redirect({ status: "failed" })
    const subject = await subjectFor(p, flow, code, origin)
    return redirect(await transaction(() => complete(flow, subject)))
  } catch {
    return redirect({ status: "failed" })
  }
}
