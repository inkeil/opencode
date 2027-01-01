import { dialect, transaction, rows, run, month, hash, secret, fail, log } from "./store"
import { discover, providers } from "./provider"
import { catalogAction, catalog, matchModels, modelAccess } from "./catalog"
import { testModel } from "./model-test"
import { directory, directoryAction } from "./directory"
import { billingAction, billingView, changeBillingMode } from "./billing"
import { gateway } from "./gateway"
import { deviceAction } from "./device"
import { initializeSkills, skillAction } from "./skills"
import { account as actorFor, desktopRequest, desktopAction, exchange, newSession, revokeSession, sessions } from "./oauth"
import { identityAction, begin, callbackResponse, logoutUrl } from "./identity"
import { clientAction, clientRoute, settings, watchReleases } from "./management"
import { buildAction, downloadBuild, workerRoute } from "./builds"

const origin = new URL(Bun.env.PLATFORM_ORIGIN || "http://127.0.0.1:8787")
const secure = origin.protocol === "https:"
if (
  origin.username ||
  origin.password ||
  origin.search ||
  origin.hash ||
  origin.pathname !== "/" ||
  (!secure && (origin.protocol !== "http:" || !["localhost", "127.0.0.1"].includes(origin.hostname)))
)
  throw Error("外部访问需要 HTTPS")
// Local installations on different ports share the same browser cookie jar.
const cookie = secure ? "__Host-agent" : "prism-console-" + origin.port
function sessionCookie(token: string) {
  return (
    cookie +
    "=" +
    token +
    "; HttpOnly; SameSite=Strict; Max-Age=" +
    (token ? 43200 : 0) +
    (secure ? "; Secure; Path=/" : "; Path=/api/experimental/console")
  )
}
const validEmail = (email: string) =>
  email.length <= 100 &&
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/.test(
    email,
  )
const admin = Bun.env.ADMIN_EMAIL?.trim().toLowerCase()
if (!(await rows("select email from users where root=1")).length) {
  if (
    !admin ||
    !validEmail(admin) ||
    !Bun.env.ADMIN_PASSWORD ||
    Bun.env.ADMIN_PASSWORD.length < 12 ||
    Bun.env.ADMIN_PASSWORD.length > 256
  )
    throw Error("首次运行请设置有效的 ADMIN_EMAIL 和 12 至 256 位 ADMIN_PASSWORD")
  const digest = await Bun.password.hash(Bun.env.ADMIN_PASSWORD)
  await transaction(async () => {
    // A second instance may have completed setup while the password was being hashed.
    await run(
      "insert into users(email,password,root) select ?,?,1 where not exists(select 1 from users where root=1)",
      admin,
      digest,
    )
  })
}
await initializeSkills()
const attempts = new Map<string, number>()
setInterval(() => attempts.clear(), 60000).unref()
function reply(data: unknown, token?: string) {
  const headers = new Headers({ "cache-control": "no-store" })
  if (token !== undefined) headers.set("set-cookie", sessionCookie(token))
  return Response.json(data, { headers })
}
async function consoleApi(req: Request, ip: string, client = false) {
  if (
    req.method !== "POST" ||
    req.headers.get("origin") !== origin.origin ||
    req.headers.get("content-type") !== "application/json"
  )
    fail(403, "来源校验失败")
  const data = await req.json().catch(() => null)
  if (!data || typeof data !== "object") fail(400, "格式错误")
  function field(key: string, max = 100) {
    const value = data[key]
    if (typeof value !== "string" || !value.trim() || value.length > max || /[\x00-\x1f]/.test(value))
      fail(400, "请检查必填项及长度")
    return value.trim()
  }
  function count(key: string, max = 100000000) {
    const value = Number(field(key))
    if (!Number.isSafeInteger(value) || value < 1 || value > max) fail(400, "数值超出范围")
    return value
  }
  const action = field("action")
  if (client) {
    if (action === "登录") fail(400, "请升级桌面客户端并通过浏览器登录")
    return deviceAction(req, action, data)
  }
  const sid = hash(new Bun.CookieMap(req.headers.get("cookie") || "").get(cookie) || "")
  if (action === "授权信息" || action === "桌面授权")
    return reply(await desktopAction(action, data, sid, origin.origin, (await settings()).brand.name))
  if (action === "快捷登录列表") {
    const list = await rows<{ id: string; name: string; config: string; space: number | null }>(
      `select p.id,p.name,p.config,s.id space from login_providers p
       left join campus_enrollment e on e.provider=p.id
       left join spaces s on s.id=e.space and s.status='正常' where p.enabled=1 order by p.id`,
    )
    return reply({
      providers: list.map(({ id, name, config, space }) => {
        const type = JSON.parse(config).type
        return { id, name, type, autoRegister: type === "cas" && !!space }
      }),
    })
  }
  if (action === "发起快捷登录") {
    const key = "oauth:" + ip
    const n = (attempts.get(key) || 0) + 1
    attempts.set(key, n)
    if (n > 120) fail(429, "尝试次数过多，请稍后重试")
    return begin(data, sid, origin.origin)
  }
  if (action === "登录") {
    const email = field("email").toLowerCase()
    for (const k of ["ip:" + ip, "user:" + email]) {
      const n = (attempts.get(k) || 0) + 1
      attempts.set(k, n)
      if (n > 20) fail(429, "尝试次数过多，请稍后重试")
    }
    const account = (
      await rows<{ password: string | null }>("select password from users where status='正常' and email=?", email)
    )[0]
    if (
      !account?.password ||
      typeof data.password !== "string" ||
      data.password.length > 256 ||
      !(await Bun.password.verify(data.password, account.password))
    )
      fail(401, "邮箱或密码错误")
    return transaction(async () => {
      if (
        !(await rows("select 1 from users where email=? and status='正常' and password=?", email, account.password))
          .length
      )
        fail(401, "密码已修改")
      return reply({}, await newSession(email, "控制台"))
    })
  }
  if (action === "退出") {
    return transaction(async () => {
      const session = (await rows<{ email: string }>("select email from sessions where hash=?", sid))[0]
      if (session) await log(0, session.email, action, "控制台")
      const leave = session ? await logoutUrl(sid) : undefined
      await run("delete from sessions where hash=?", sid)
      return reply({ logoutUrl: leave }, "")
    })
  }
  async function current() {
    const user = await actorFor(sid)
    if (!user) fail(401, "请重新登录")
    return user
  }
  // Keep network requests and password hashing outside write transactions.
  if (["客户端管理", "保存客户端配置", "发布客户端版本", "撤回客户端版本"].includes(action))
    return reply(await clientAction(action, data, current, origin.origin))
  if (["打包记录", "创建打包任务", "取消打包任务", "导出打包配置"].includes(action))
    return reply(await buildAction(action, data, current, origin.origin))
  if (action === "匹配模型") {
    if (!(await current()).root) fail(403, "需要平台管理员权限")
    return reply(await matchModels(data))
  }
  if (action === "拉取模型" || action === "测试模型能力") {
    const actor = await current()
    if (!actor.root) fail(403, "需要平台管理员权限")
    const result =
      action === "拉取模型" ? await discover(data, req.signal) : await testModel(data, actor.email, req.signal)
    if (!(await current()).root) fail(403, "需要平台管理员权限")
    return reply(result)
  }
  let digest = ""
  if (["修改密码", "创建账号", "重置密码"].includes(action)) {
    const actor = await current()
    if (action !== "修改密码" && !actor.root) fail(403, "需要平台管理员权限")
    if (typeof data.password !== "string" || data.password.length < 12 || data.password.length > 256)
      fail(400, "密码应为 12–256 位")
    digest = await Bun.password.hash(data.password)
  }
  return transaction(async () => {
    const user = await current()
    const identity = await identityAction(action, data, user, origin.origin)
    if (identity) return reply(identity)
    const email = user.email
    const spaces = await rows<{ id: number; name: string; role: string }>(
      `select s.id,s.name,case when ?=1 then '平台管理员' else m.role end role from spaces s left join members m on m.space=s.id and m.email=? where s.status='正常' and (?=1 or m.email is not null) order by s.id`,
      user.root,
      email,
      user.root,
    )
    const space = data.space ? count("space") : (spaces[0]?.id ?? 0)
    const active = spaces.find((x) => x.id === space)
    if (space && !active) fail(403, "无工作区权限")
    const manager = !!user.root || active?.role === "管理员"
    const root = () => {
      if (!user.root) fail(403, "需要平台管理员权限")
    }
    if (action === "设置计费模式") {
      root()
      return reply(await changeBillingMode(data, email))
    }
    if (["技能管理", "读取技能", "保存技能", "发布技能", "下架技能"].includes(action)) {
      root()
      return reply(await skillAction(action, data, email))
    }
    if (action === "读取") {
      return reply({
        user,
        spaces,
        active,
        manager,
        info: (await rows("select * from spaces where id=?", space))[0],
        budgets: await rows(
          `select m.email,m.budget,cast(coalesce(sum(coalesce(l.cost,-l.amount)),0) as bigint) spent from members m left join ledger l on l.space=m.space and m.email=l.email and l.state in ('预占','已结算') and l.time>=? where m.space=? and (?=1 or m.email=?) group by m.email,m.budget`,
          month(),
          space,
          +manager,
          email,
        ),
        spent: (
          await rows(
            "select cast(coalesce(sum(coalesce(cost,-amount)),0) as bigint) spent from ledger where space=? and state in ('预占','已结算') and time>=?",
            space,
            month(),
          )
        )[0].spent,
        reset: new Date(month()).setUTCMonth(new Date(month()).getUTCMonth() + 1),
        members: manager
          ? await rows("select email,role,root,status from members join users using(email) where space=?", space)
          : [],
        keys: await rows(
          "select id,name,prefix,email,revoked from keys where hidden=0 and space=? and (?=1 or email=?) order by id desc",
          space,
          +manager,
          email,
        ),
        models: await modelAccess(space, user.root),
        sessions: await sessions(email, sid),
        ...(await billingView(data, user, space, manager)),
        ...(user.root
          ? {
              database: dialect,
              providers: await providers(),
              catalog: await catalog(),
              ...(await directory()),
            }
          : {}),
      })
    }
    async function done(target: string, result = {}, scope = space) {
      await log(scope, email, action, target)
      return reply(result)
    }
    if (action === "修改密码") {
      if (user.campus) fail(403, "校园账号的密码由学校统一管理")
      await run("update users set password=? where email=?", digest, email)
      await run("delete from sessions where email=?", email)
      return done(email, {}, 0)
    }
    if (action === "创建账号") {
      root()
      const account = field("email").toLowerCase()
      if (!validEmail(account)) fail(400, "邮箱格式错误")
      if (account.endsWith("@campus.invalid")) fail(400, "该后缀保留给校园自动开通账号")
      await run("insert into users(email,password) values(?,?)", account, digest)
      return done(account, {}, 0)
    }
    if (action === "创建工作区") {
      root()
      const name = field("name")
      const id = Number((await run("insert into spaces(name) values(?)", name)).lastInsertRowid)
      await run("insert into members(space,email,role) values(?,?,'管理员')", id, email)
      return done(name, { space: id }, id)
    }
    if (action === "撤销会话") {
      await revokeSession(email, sid, field("id", 64))
      return done("1 个会话", {}, 0)
    }
    if (action === "退出其他会话") {
      const count = (await run("delete from sessions where email=? and hash<>?", email, sid)).changes
      return done(count + " 个会话", {}, 0)
    }
    if (user.root) {
      const result =
        (await directoryAction(action, data, email, digest)) ??
        (await catalogAction(action, data, email)) ??
        (await billingAction(action, data, space, email))
      if (result) return reply(result)
    }
    if (!active) fail(400, "请先创建工作区")
    if (action === "生成密钥") {
      const token = "ap_" + secret()
      const prefix = token.slice(0, 11)
      await run(
        "insert into keys(space,email,name,prefix,hash) values(?,?,?,?,?)",
        space,
        email,
        field("name"),
        prefix,
        hash(token),
      )
      return done(prefix, { token })
    }
    if (["撤销密钥", "重命名密钥", "删除密钥"].includes(action)) {
      const id = count("id")
      const key = (
        await rows(
          "select revoked from keys where space=? and id=? and hidden=0 and (?=1 or email=?)",
          space,
          id,
          +manager,
          email,
        )
      )[0]
      if (!key) fail(403, "密钥不可用")
      if (action === "删除密钥") {
        if (!key.revoked) fail(409, "请先撤销密钥")
        await run("update keys set hidden=1 where id=?", id)
      } else {
        if (key.revoked) fail(409, "密钥已撤销")
        if (action === "撤销密钥") await run("update keys set revoked=1 where id=?", id)
        else await run("update keys set name=? where id=?", field("name"), id)
      }
      return done("#" + id)
    }
    if (!manager) fail(403, "需要工作区管理员权限")
    if (action === "成员预算" || action === "工作区预算") {
      const limit = field("budget") === "0" ? 0 : count("budget")
      if (action === "工作区预算") {
        root()
        await run("update spaces set budget=? where id=?", limit, space)
        return done(limit + " 点/月")
      }
      const target = field("email")
      if (
        !user.root &&
        !(await rows("select email from members where space=? and email=? and role='成员'", space, target)).length
      )
        fail(403, "仅可设置普通成员预算")
      if (!(await run("update members set budget=? where space=? and email=?", limit, space, target)).changes)
        fail(404, "成员不存在")
      return done(target + " " + limit + " 点/月")
    }
    if (action === "设置成员" || action === "移除成员") {
      const target = field("email").toLowerCase()
      if (!(await rows("select email from users where email=? and root=0", target)).length || target === email)
        fail(400, "仅可管理其他普通账号，请确认账号已创建")
      const member = (
        await rows<{ role: string; budget: number }>(
          "select role,budget from members where space=? and email=?",
          space,
          target,
        )
      )[0]
      if (!user.root && (member?.role === "管理员" || data.role === "管理员"))
        fail(403, "仅平台管理员可以任免工作区管理员")
      if (action === "移除成员") {
        if (!member) fail(404, "成员不存在")
        await run(
          "insert into removed_budgets(space,email,budget) values(?,?,?) on conflict(space,email) do update set budget=excluded.budget",
          space,
          target,
          member.budget,
        )
        await run("delete from members where space=? and email=?", space, target)
        await run("update keys set revoked=1 where space=? and email=?", space, target)
        return done(target)
      }
      if (!(await rows("select 1 from users where email=? and status='正常'", target)).length) fail(409, "请先恢复账号")
      if (data.editing === "0" && member) fail(409, "该账号已是成员，请从列表调整角色")
      if (data.editing === "1" && !member) fail(409, "成员已被移除，请刷新")
      if (data.role !== "管理员" && data.role !== "成员") fail(400, "无效的工作区角色")
      await run(
        `insert into members(space,email,role,budget)
           values(?,?,?,coalesce((select budget from removed_budgets where space=? and email=?),0))
           on conflict(space,email) do update set role=excluded.role`,
        space,
        target,
        data.role,
        space,
        target,
      )
      await run("delete from removed_budgets where space=? and email=?", space, target)
      return done(target + " " + data.role)
    }
    root()
    if (action === "授权" || action === "取消授权") {
      await run(
        action === "授权" ? "insert into grants values(?,?)" : "delete from grants where space=? and model=?",
        space,
        field("model"),
      )
      return done(field("model"))
    }
    fail(404, "操作不存在")
  }, ["读取", "技能管理", "读取技能"].includes(action))
}

// Render the same public fields as /api/client/bootstrap on the first paint.
// No origin override, worker credentials, or release information is embedded in HTML.
async function consolePage(authorize: boolean) {
  const { brand, config } = await settings()
  const icon = brand.iconUrl || brand.logoUrl || "/huanghuai.png"
  const title = Bun.escapeHTML(brand.name) + (authorize ? " · 桌面授权" : " · 管理控制台")
  const display = Bun.escapeHTML(JSON.stringify({ brand, config }))
  const page = await Bun.file(import.meta.dir + "/web/index.html").text()
  return page
    .replace(/<title>[^<]*<\/title>/, () => "<title>" + title + "</title>")
    .replace(
      /<meta name="theme-color"[^>]*>/,
      () => '<meta name="theme-color" content="' + Bun.escapeHTML(brand.accent) + '">',
    )
    .replace(/<link rel="icon"[^>]*>/, () => '<link rel="icon" href="' + icon + '">')
    .replace('<div id="app">', () => '<div id="app" data-display="' + display + '">')
}

export const server = Bun.serve({
  hostname: Bun.env.PLATFORM_CONTAINER === "1" ? "0.0.0.0" : "127.0.0.1",
  port: Number(Bun.env.PORT || 8787),
  development: false,
  idleTimeout: 200,
  maxRequestBodySize: 8388608,
  async fetch(req, server) {
    const path = new URL(req.url).pathname
    if (path.startsWith("/api/worker/")) return workerRoute(req, path.slice("/api/worker/".length))
    if (path.startsWith("/api/experimental/console/builds/")) {
      const sid = hash(new Bun.CookieMap(req.headers.get("cookie") || "").get(cookie) || "")
      return downloadBuild(req, path.slice("/api/experimental/console/builds/".length), await actorFor(sid))
    }
    if (path.startsWith("/v1/")) return gateway(req, path)
    if (path.startsWith("/api/client/")) return clientRoute(req)
    if (path === "/api/experimental/client/action")
      return consoleApi(req, server.requestIP(req)?.address || "local", true)
    if (path === "/api/experimental/console/action") return consoleApi(req, server.requestIP(req)?.address || "local")
    if (path === "/oauth/token") return exchange(req)
    if (path === "/oauth/revoke") return exchange(req, true)
    if (path.startsWith("/oauth/providers/")) return callbackResponse(req, origin.origin, sessionCookie)
    if (path === "/oauth/authorize") {
      if (req.method !== "GET") fail(405, "请通过浏览器打开授权页面")
      desktopRequest(new URL(req.url).search)
    }
    const html = path === "/" || path === "/oauth/authorize"
    if (html || ["/app.js", "/console.css", "/huanghuai.png", "/huanghuai-university.png"].includes(path))
      return new Response(
        html ? await consolePage(path === "/oauth/authorize") : Bun.file(import.meta.dir + "/web" + path),
        {
          headers: {
            ...(html ? { "Content-Type": "text/html; charset=utf-8" } : {}),
            "Content-Security-Policy":
              "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
            "X-Content-Type-Options": "nosniff",
            "Referrer-Policy": "no-referrer",
            ...(!secure && (path === "/" || path === "/oauth/authorize")
              ? {
                  "set-cookie":
                    (origin.port === "8787" ? "agent" : "agent-" + origin.port) +
                    "=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0",
                }
              : {}),
            "Cache-Control": "no-store",
          },
        },
      )
    return new Response(null, { status: 404 })
  },
  error(err) {
    if (err instanceof Response) return err
    const code = "code" in err ? String(err.code) : ""
    const sqlstate = "errno" in err ? String(err.errno) : code
    const conflict = code.startsWith("SQLITE_CONSTRAINT") || ["23503", "23505", "23514"].includes(sqlstate)
    return Response.json(
      { error: { message: conflict ? "记录重复或关联项无效，请检查名称和流水号" : "服务异常，请稍后再试" } },
      { status: conflict ? 409 : 500 },
    )
  },
})
if (Bun.env.PORT === "0" && origin.origin === "http://127.0.0.1:0") origin.port = String(server.port)
watchReleases()
console.log("Smart Huanghuai", server.url.href)
