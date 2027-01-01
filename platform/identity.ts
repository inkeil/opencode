import { account, challenge, desktopRequest, newSession, nonce, pending } from "./oauth"
import { type Cas, service, validateMobile, validateTicket } from "./cas"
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
type OAuth = {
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

function subjectName(input: Input) {
  const subjectField = field(input, "subjectField", 64, true) || "sub"
  if (
    !/^[A-Za-z_][A-Za-z0-9_-]*$/.test(subjectField) ||
    /^(email|login|name|preferred_username|username|phone|phone_number|constructor|prototype|__proto__)$/i.test(
      subjectField,
    )
  )
    fail(400, "请指定稳定、唯一的用户 ID 字段")
  return subjectField
}

function config(input: Input): OAuth | Cas {
  const type = input.type
  if (type === "cas") {
    const authorizeUrl = endpoint(input, "authorizeUrl")
    const login = new URL(authorizeUrl)
    const root = login.pathname.replace(/\/(?:login\/?)?$/, "") + "/"
    function related(name: string) {
      if (!field(input, name, 2048, true)) return ""
      const url = endpoint(input, name)
      if (new URL(url).origin !== login.origin) fail(400, "CAS 地址必须与登录入口同源")
      return url
    }
    const publicKeyUrl = related("publicKeyUrl")
    const subjectField = subjectName(input)
    if (/^(?:iss|aud|iat|exp|nbf|nonce|jti)$/i.test(subjectField)) fail(400, "请指定 JWT 中的用户 ID 字段")
    return {
      type,
      authorizeUrl,
      validateUrl: related("validateUrl") || login.origin + root + "serviceValidate",
      logoutUrl: related("logoutUrl"),
      publicKeyUrl,
      issuer: publicKeyUrl ? field(input, "issuer", 512) : "",
      audience: publicKeyUrl ? field(input, "audience", 512) : "",
      subjectField,
    }
  }
  const clientId = field(input, "clientId", 255)
  if (!/^[!-~]+$/.test(clientId)) fail(400, "Client ID 格式错误")
  if (type === "github") return { type, clientId, ...github }
  if (type !== "oauth2") fail(400, "请选择登录类型")
  return {
    type,
    clientId,
    authorizeUrl: endpoint(input, "authorizeUrl"),
    tokenUrl: endpoint(input, "tokenUrl"),
    userUrl: endpoint(input, "userUrl"),
    subjectField: subjectName(input),
  }
}

async function get(id: string) {
  return (await rows<Provider>("select * from login_providers where id=?", id))[0]
}

// Keep mutable admission policy separate from the sealed provider configuration.
async function saveEnrollment(input: Input, id: string, actor: string) {
  if (input.autoRegister === undefined) return
  if (typeof input.autoRegister !== "boolean" || input.type !== "cas")
    fail(400, "仅校园统一认证支持首次登录自动开通")
  if (!input.autoRegister) {
    if ((await run("delete from campus_enrollment where provider=?", id)).changes)
      await log(0, actor, "关闭校园自动开通", id)
    return
  }
  const { defaultSpace: space, initialBudget: budget } = input
  if (typeof space !== "number" || !Number.isSafeInteger(space) || space < 1 ||
      !(await rows("select 1 from spaces where id=? and status='正常'", space)).length)
    fail(400, "请选择正常使用的默认工作区")
  if (typeof budget !== "number" || !Number.isSafeInteger(budget) || budget < 1 || budget > 100000000)
    fail(400, "初始个人月预算须为 1 至 100000000 的整数")
  await run(
    `insert into campus_enrollment(provider,space,budget) values(?,?,?)
     on conflict(provider) do update set space=excluded.space,budget=excluded.budget`,
    id, space, budget,
  )
  await log(space, actor, "设置校园自动开通", id + " · 普通成员 · " + budget + " 点/月")
}

async function save(input: Input, id: string, previous?: Provider) {
  if (input.editing !== !!previous) fail(409, "标识已存在或登录方式已删除，请刷新")
  const name = field(input, "name", 50)
  const cfg = config(input)
  const json = JSON.stringify(cfg)
  if (previous && previous.config !== json) fail(409, "应用或身份来源变更时，请使用新的登录方式标识")
  const scope = cfg.type === "github" ? "read:user" : cfg.type === "cas" ? "" : field(input, "scope", 500, true)
  if (scope && !/^[\x21\x23-\x5b\x5d-\x7e]+(?: [\x21\x23-\x5b\x5d-\x7e]+)*$/.test(scope))
    fail(400, "请用空格分隔授权范围")
  const key = field(input, "clientSecret", 4096, !!previous || cfg.type === "cas")
  if (cfg.type === "cas" && key) fail(400, "CAS 不使用 Client Secret")
  if (
    key &&
    (!/^[!-~]+$/.test(key) ||
      [id, name, scope, ...Object.values(cfg)].some((v) => v === key || (key.length >= 8 && v.includes(key))))
  )
    fail(400, "请检查 Client Secret 格式，勿将密钥填入公开字段")
  const sealed = previous && !key ? previous.sealed : await seal("oauth:" + id, { url: json, key })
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
    const list = await rows<Provider & { bound: number; managed: string | null; space: number | null; budget: number | null }>(
      `select p.*,case when i.email is null then 0 else 1 end as bound,c.email managed,e.space,e.budget
       from login_providers p left join login_identities i on i.provider=p.id and i.email=?
       left join campus_accounts c on c.provider=i.provider and c.email=i.email
       left join campus_enrollment e on e.provider=p.id
       where ?=1 or p.enabled=1 or i.email is not null order by p.id`,
      user.email,
      user.root,
    )
    return {
      admin: !!user.root,
      callbackBase: origin + base,
      spaces: user.root ? await rows("select id,name,status from spaces order by id") : undefined,
      providers: list.map((p) => ({
        ...(user.root ? { ...config(JSON.parse(p.config)), scope: p.scope, configured: !!p.sealed } : {}),
        ...(user.root && JSON.parse(p.config).type === "cas"
          ? { autoRegister: !!p.space, defaultSpace: p.space ?? 0, initialBudget: p.budget ?? 1000 }
          : {}),
        id: p.id,
        name: p.name,
        enabled: !!p.enabled,
        bound: !!p.bound,
        managedBinding: !!p.managed,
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
  if (action === "保存登录方式") {
    await save(input, id, previous)
    await saveEnrollment(input, id, user.email)
  } else if (!previous) fail(404, "登录方式不存在")
  else if (action === "解绑登录方式") {
    if ((await rows("select 1 from campus_accounts where email=? and provider=?", user.email, id)).length)
      fail(403, "不能解绑用于开通账号的校园身份")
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

type Flow = {
  id: string
  revision: string
  verifier: string
  browser: string
  sid?: string
  back: string
  mobile: boolean
}
const flows = pending<Flow>(300000)

export async function logoutUrl(sid: string) {
  const [row] = await rows<{ config: string }>(
    "select p.config from cas_sessions s join login_providers p on s.provider=p.id where s.hash=? and p.enabled=1",
    sid,
  )
  if (!row) return
  const cfg = config(JSON.parse(row.config))
  if (cfg.type === "cas" && cfg.logoutUrl) return cfg.logoutUrl
}

function browserCookie(origin: string) {
  const url = new URL(origin)
  return url.protocol === "https:" ? "__Secure-prism-flow" : "prism-flow-" + url.port
}
const destination = (id: string, mobile: boolean) => (mobile ? base + id + "/mobile" : callback(id))
function cookie(origin: string, path: string, value: string) {
  return (
    browserCookie(origin) +
    "=" +
    value +
    "; HttpOnly; Path=" +
    path +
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
  if (bind) {
    const actor = await account(sid)
    if (!actor) fail(401, "请先登录再绑定")
    if (actor.campus) fail(403, "校园自动开通账号仅使用原校园身份登录")
  }
  const back = !bind && input.query ? "/oauth/authorize" + desktopRequest(input.query).query : "/"
  const cfg = config(JSON.parse(provider.config))
  const mobile = input.mobile === true
  if (mobile && (cfg.type !== "cas" || !cfg.publicKeyUrl)) fail(400, "此登录方式未启用移动端 JWT")
  const path = destination(id, mobile)
  const verifier = nonce()
  const browser = nonce()
  const state = flows.issue({
    id,
    mobile,
    revision: provider.revision,
    verifier,
    browser: hash(browser),
    sid: bind ? sid : undefined,
    back,
  })
  const headers = { "cache-control": "no-store", "set-cookie": cookie(origin, path, browser) }
  if (mobile) return Response.json({ nonce: state, callback: origin + path }, { headers })
  const location = new URL(cfg.authorizeUrl)
  if (cfg.type === "cas") {
    location.searchParams.set("service", service(origin, path, state))
    return Response.json({ location: location.href }, { headers })
  }
  location.search = new URLSearchParams({
    response_type: "code",
    client_id: cfg.clientId,
    redirect_uri: origin + callback(id),
    state,
    code_challenge_method: "S256",
    code_challenge: challenge(verifier),
    ...(provider.scope ? { scope: provider.scope } : {}),
  }).toString()
  return Response.json({ location: location.href }, { headers })
}

async function subjectFor(p: Provider, cfg: OAuth, flow: Flow, code: string, origin: string) {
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

// Called only inside the serialized callback transaction after successful verification.
// Existing links, including disabled accounts and removed members, never enter this path.
async function enroll(provider: string, subject: string) {
  const [policy] = await rows<{ space: number; budget: number; status: string }>(
    "select e.space,e.budget,s.status from campus_enrollment e join spaces s on s.id=e.space where e.provider=?",
    provider,
  )
  if (!policy) return
  if (policy.status !== "正常") fail(409, "默认工作区暂不可用")
  // An opaque, non-deliverable account ID cannot collide with a student's actual email.
  const email = crypto.randomUUID().replaceAll("-", "") + "@campus.invalid"
  await run("insert into users(email,password,root) values(?,null,0)", email)
  await run("insert into login_identities(provider,subject,email) values(?,?,?)", provider, subject, email)
  await run("insert into campus_accounts(email,provider) values(?,?)", email, provider)
  await run("insert into members(space,email,role,budget) values(?,?,'成员',?)", policy.space, email, policy.budget)
  await log(policy.space, email, "校园首次开通", provider + " · 成员 · " + policy.budget + " 点/月")
  return email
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
    if (!actor || actor.campus) return { status: "failed" }
    if (owner || (await rows("select 1 from login_identities where provider=? and email=?", p.id, actor.email)).length)
      return { status: "conflict" }
    await run("insert into login_identities(provider,subject,email) values(?,?,?)", p.id, subject, actor.email)
    await log(0, actor.email, "绑定登录方式", p.id)
    return { status: "bound" }
  }
  const campus = JSON.parse(p.config).type === "cas"
  const email = owner?.email ?? (campus ? await enroll(p.id, subject) : undefined)
  if (!email) return { status: "unbound" }
  if (owner && !(await rows("select 1 from users where email=? and status='正常'", email)).length)
    return { status: "failed" }
  const token = await newSession(email, "快捷登录 " + p.id)
  if (campus)
    await run("insert into cas_sessions(hash,provider) values(?,?)", hash(token), p.id)
  return { status: "login", token }
}

// Bind the external response to this provider, this browser and the original
// console session. Never use an email from an identity provider for linkage.
export async function callbackResponse(req: Request, origin: string, sessionCookie: (token: string) => string) {
  const url = new URL(req.url)
  const params = url.searchParams
  const browser = new Bun.CookieMap(req.headers.get("cookie") || "").get(browserCookie(origin))
  if (!browser) fail(400, "无效的登录请求，请重新发起")
  const mobile = url.pathname.endsWith("/mobile")
  let state = params.get("state") || ""
  let jwt = ""
  if (mobile) {
    if (
      req.method !== "POST" ||
      req.headers.get("origin") !== origin ||
      req.headers.get("content-type") !== "application/json" ||
      url.search
    )
      fail(403, "移动登录来源或格式错误")
    if (Number(req.headers.get("content-length")) > 18000) fail(400, "移动登录请求过长")
    const data = await req.json().catch(() => null)
    if (!data || typeof data !== "object") fail(400, "移动登录请求无效")
    state = field(data, "nonce", 43)
    jwt = field(data, "jwt", 16384)
  } else if (req.method !== "GET" || params.getAll("state").length !== 1) fail(400, "无效的登录请求，请重新发起")
  const flow = flows.take(
    state,
    (f) => f.mobile === mobile && destination(f.id, mobile) === url.pathname && hash(browser) === f.browser,
  )
  if (!flow) fail(400, "登录请求已失效，请重新发起")
  const headers = new Headers({
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
    "set-cookie": cookie(origin, url.pathname, ""),
  })
  function redirect(result: Result) {
    if (result.token) headers.append("set-cookie", sessionCookie(result.token))
    const location = origin + flow!.back + "#oauth=" + result.status + (flow!.sid ? "&mode=bind" : "")
    if (mobile) return Response.json({ status: result.status, location }, { headers })
    headers.set("location", location)
    return new Response(null, { status: 303, headers })
  }
  if (params.has("error")) return redirect({ status: params.get("error") === "access_denied" ? "denied" : "failed" })
  try {
    const p = await get(flow.id)
    if (!p?.enabled || p.revision !== flow.revision) return redirect({ status: "failed" })
    const cfg = config(JSON.parse(p.config))
    let subject: string
    if (cfg.type === "cas") {
      if (!mobile && (params.getAll("ticket").length !== 1 || params.has("code"))) return redirect({ status: "failed" })
      subject = mobile
        ? await validateMobile(cfg, state, jwt)
        : await validateTicket(cfg, service(origin, url.pathname, state), params.get("ticket")!)
    } else {
      const code = params.get("code")
      if (mobile || params.getAll("code").length !== 1 || !code || code.length > 4096)
        return redirect({ status: "failed" })
      subject = await subjectFor(p, cfg, flow, code, origin)
    }
    return redirect(await transaction(() => complete(flow, subject)))
  } catch {
    return redirect({ status: "failed" })
  }
}
