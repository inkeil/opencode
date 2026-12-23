import { db, rows, run, month, hash, secret, fail, log } from "./store"
import { discover, providers, saveProvider } from "./provider"
import { gateway } from "./gateway"
import { deviceAction } from "./device"

const origin = new URL(Bun.env.PLATFORM_ORIGIN || "http://127.0.0.1:8787")
const secure = origin.protocol === "https:"
if (!secure && !["localhost", "127.0.0.1"].includes(origin.hostname)) throw Error("外部访问需要 HTTPS")
const cookie = secure ? "__Host-agent" : "agent"
const validEmail = (email: string) =>
  email.length <= 100 && /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/.test(email)
const admin = Bun.env.ADMIN_EMAIL?.trim().toLowerCase()
if (!rows("select email from users where root=1").length) {
  if (
    !admin ||
    !validEmail(admin) ||
    !Bun.env.ADMIN_PASSWORD ||
    Bun.env.ADMIN_PASSWORD.length < 12 ||
    Bun.env.ADMIN_PASSWORD.length > 256
  )
    throw Error("首次运行请设置有效的 ADMIN_EMAIL 和 12 至 256 位 ADMIN_PASSWORD")
  run("insert into users values(?,?,1)", admin, await Bun.password.hash(Bun.env.ADMIN_PASSWORD))
}
const attempts = new Map<string, number>()
setInterval(() => attempts.clear(), 60000).unref()
function reply(data: unknown, token?: string) {
  const headers = new Headers({ "cache-control": "no-store" })
  if (token !== undefined)
    headers.set(
      "set-cookie",
      cookie +
        "=" +
        token +
        "; Path=/; HttpOnly; SameSite=Strict; Max-Age=" +
        (token ? 43200 : 0) +
        (secure ? "; Secure" : ""),
    )
  return Response.json(data, { headers })
}
type User = { email: string; root: number }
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
  if (client && action !== "登录") return deviceAction(req, action, data)
  const sid = hash(new Bun.CookieMap(req.headers.get("cookie") || "").get(cookie) || "")
  if (action === "登录") {
    const email = field("email").toLowerCase()
    for (const k of ["ip:" + ip, "user:" + email]) {
      const n = (attempts.get(k) || 0) + 1
      attempts.set(k, n)
      if (n > 20) fail(429, "尝试次数过多，请稍后重试")
    }
    const account = rows<{ password: string }>("select password from users where email=?", email)[0]
    if (
      !account ||
      typeof data.password !== "string" ||
      data.password.length > 256 ||
      !(await Bun.password.verify(data.password, account.password))
    )
      fail(401, "邮箱或密码错误")
    if (!rows("select 1 from users where email=? and password=?", email, account.password).length)
      fail(401, "密码已修改")
    const token = secret()
    const expires = Date.now() + 43200000
    if (client) {
      run("insert into sessions values(?,?,?)", "client:" + hash(token), email, expires)
      log(0, email, action, "OpenCode 客户端")
      return reply({ token, expires })
    }
    run("insert into sessions values(?,?,?)", hash(token), email, expires)
    log(0, email, action, "控制台")
    return reply({}, token)
  }
  if (action === "退出") {
    run("delete from sessions where hash=?", sid)
    return reply({}, "")
  }
  function current() {
    const user = rows<User>(
      "select u.email,u.root from sessions s join users u using(email) where hash=? and expires>?",
      sid,
      Date.now(),
    )[0]
    if (!user) fail(401, "请重新登录")
    return user
  }
  const actor = current()
  // Upstream I/O must never hold the SQLite writer lock.
  if (action === "拉取模型") {
    if (!actor.root) fail(403, "需要平台管理员权限")
    const result = await discover(data, req.signal)
    current()
    return reply(result)
  }
  const password = async () => {
    if (typeof data.password !== "string" || data.password.length < 12 || data.password.length > 256)
      fail(400, "密码应为 12–256 位")
    return Bun.password.hash(data.password)
  }
  const digest = action === "修改密码" || (action === "创建账号" && actor.root) ? await password() : ""
  return db
    .transaction(() => {
      const user = current()
      const email = user.email
      const spaces = rows<{ id: number; name: string; role: string }>(
        `select s.id,s.name,case when ? then '平台管理员' else m.role end role from spaces s left join members m on m.space=s.id and m.email=? where ? or m.email is not null order by s.id`,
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
      if (action === "读取") {
        const filter = typeof data.filter === "string" ? data.filter.slice(0, 100) : ""
        const page = data.page ? count("page", 1000000) : 1
        return reply({
          user,
          spaces,
          active,
          manager,
          info: rows("select * from spaces where id=?", space)[0],
          budgets: rows(
            `select m.email,m.budget,coalesce(-sum(l.amount),0) spent from members m left join ledger l on l.space=m.space and m.email=l.email and l.state in ('预占','已结算') and l.time>=? where m.space=? and (? or m.email=?) group by m.email`,
            month(),
            space,
            +manager,
            email,
          ),
          spent: rows(
            "select coalesce(-sum(amount),0) spent from ledger where space=? and state in ('预占','已结算') and time>=?",
            space,
            month(),
          )[0].spent,
          reset: new Date(month()).setUTCMonth(new Date(month()).getUTCMonth() + 1),
          members: manager
            ? rows("select email,role,root from members join users using(email) where space=?", space)
            : [],
          keys: rows(
            "select id,name,prefix,email,revoked from keys where space=? and (? or email=?) order by id desc",
            space,
            +manager,
            email,
          ),
          models: rows(
            `select m.name,m.price,m.enabled,p.enabled as online,g.space as granted from models m join providers p on m.provider=p.name left join grants g on g.space=? and g.model=m.name where ? or g.space is not null`,
            space,
            user.root,
          ),
          ledger: rows(
            "select id,space,email,ref,model,amount,state,tokens,time,closed,case when ? then route end route from ledger where space=? and (? or email=?) order by id desc limit 50 offset ?",
            user.root,
            space,
            +manager,
            email,
            (page - 1) * 50,
          ),
          audit: manager
            ? rows(
                "select * from audit where (space=? or (? and space=0)) and instr(email||action||target,?)>0 order by id desc limit 50 offset ?",
                space,
                user.root,
                filter,
                (page - 1) * 50,
              )
            : [],
          ...(user.root
            ? {
                providers: providers(),
                catalog: rows("select * from models"),
                plans: rows("select * from plans"),
                accounts: rows("select email,root from users"),
              }
            : {}),
        })
      }
      function done(target: string, result = {}, scope = space) {
        log(scope, email, action, target)
        return reply(result)
      }
      if (action === "修改密码") {
        run("update users set password=? where email=?", digest, email)
        run("delete from sessions where email=?", email)
        return done(email, {}, 0)
      }
      if (action === "创建账号") {
        root()
        const account = field("email").toLowerCase()
        if (!validEmail(account)) fail(400, "邮箱格式错误")
        run("insert into users(email,password) values(?,?)", account, digest)
        return done(account, {}, 0)
      }
      if (action === "创建工作区") {
        root()
        const name = field("name")
        const id = Number(run("insert into spaces(name) values(?)", name).lastInsertRowid)
        run("insert into members(space,email,role) values(?,?,'管理员')", id, email)
        return done(name, { space: id }, id)
      }
      if (action === "保存供应商") {
        root()
        const name = field("name")
        saveProvider(name, data)
        return done(name + " · " + field("enabled"), {}, 0)
      }
      if (action === "保存模型") {
        root()
        const name = field("name")
        if (!/^[\w.-]+$/.test(name)) fail(400, "模型别名仅限英文、数字、点、下划线和短横线")
        if (data.editing === "0" && rows("select 1 from models where name=?", name).length)
          fail(409, "模型别名已存在，请选择其他别名或从目录编辑")
        run(
          "insert into models values(?,?,?,?,?) on conflict(name) do update set provider=excluded.provider,remote=excluded.remote,price=excluded.price,enabled=excluded.enabled",
          name,
          field("provider"),
          field("remote"),
          count("price"),
          +(data.enabled === "启用"),
        )
        return done(name + " · " + field("provider") + " " + field("price") + " 点 " + field("enabled"), {}, 0)
      }
      if (action === "保存套餐") {
        root()
        run(
          "insert into plans values(?,?,?) on conflict(name) do update set days=excluded.days,quota=excluded.quota",
          field("name"),
          count("days", 3650),
          count("quota"),
        )
        return done(field("name") + " " + field("days") + " 天 " + field("quota") + " 次", {}, 0)
      }
      if (!active) fail(400, "请先创建工作区")
      if (action === "生成密钥") {
        const token = "ap_" + secret()
        const prefix = token.slice(0, 11)
        run(
          "insert into keys(space,email,name,prefix,hash) values(?,?,?,?,?)",
          space,
          email,
          field("name"),
          prefix,
          hash(token),
        )
        return done(prefix, { token })
      }
      if (action === "撤销密钥") {
        if (
          !run(
            "update keys set revoked=1 where space=? and id=? and revoked=0 and (? or email=?)",
            space,
            count("id"),
            +manager,
            email,
          ).changes
        )
          fail(403, "密钥不可用")
        return done("#" + field("id"))
      }
      if (!manager) fail(403, "需要工作区管理员权限")
      if (action === "成员预算" || action === "工作区预算") {
        const limit = field("budget") === "0" ? 0 : count("budget")
        if (action === "工作区预算") {
          root()
          run("update spaces set budget=? where id=?", limit, space)
          return done(limit + " 点/月")
        }
        const target = field("email")
        if (
          !user.root &&
          !rows("select email from members where space=? and email=? and role='成员'", space, target).length
        )
          fail(403, "仅可设置普通成员预算")
        if (!run("update members set budget=? where space=? and email=?", limit, space, target).changes)
          fail(404, "成员不存在")
        return done(target + " " + limit + " 点/月")
      }
      if (action === "设置成员" || action === "移除成员") {
        const target = field("email").toLowerCase()
        if (!rows("select email from users where email=? and root=0", target).length || target === email)
          fail(400, "仅可管理其他普通账号，请确认账号已创建")
        const member = rows<{ role: string; budget: number }>(
          "select role,budget from members where space=? and email=?",
          space,
          target,
        )[0]
        if (!user.root && (member?.role === "管理员" || data.role === "管理员"))
          fail(403, "仅平台管理员可以任免工作区管理员")
        if (action === "移除成员") {
          if (!member) fail(404, "成员不存在")
          run("insert or replace into removed_budgets values(?,?,?)", space, target, member.budget)
          run("delete from members where space=? and email=?", space, target)
          run("update keys set revoked=1 where space=? and email=?", space, target)
          return done(target)
        }
        if (data.role !== "管理员" && data.role !== "成员") fail(400, "无效的工作区角色")
        run(
          `insert into members(space,email,role,budget)
           values(?,?,?,coalesce((select budget from removed_budgets where space=? and email=?),0))
           on conflict(space,email) do update set role=excluded.role`,
          space,
          target,
          data.role,
          space,
          target,
        )
        run("delete from removed_budgets where space=? and email=?", space, target)
        return done(target + " " + data.role)
      }
      root()
      if (action === "授权" || action === "取消授权") {
        run(
          action === "授权" ? "insert into grants values(?,?)" : "delete from grants where space=? and model=?",
          space,
          field("model"),
        )
        return done(field("model"))
      }
      if (action === "开通套餐") {
        const plan = rows<{ days: number; quota: number; name: string }>(
          "select * from plans where name=?",
          field("name"),
        )[0]
        if (!plan) fail(400, "套餐不存在")
        if (rows("select id from ledger where space=? and state='预占'", space).length) fail(409, "尚有请求处理中")
        run(
          "update spaces set plan=?,expires=?,quota=?,used=0 where id=?",
          plan.name,
          Date.now() + plan.days * 86400000,
          plan.quota,
          space,
        )
        return done(plan.name + " " + plan.days + " 天 " + plan.quota + " 次")
      }
      if (action === "手动充值") {
        const amount = count("amount")
        const ref = "R-" + field("ref")
        run(
          "insert into ledger(space,email,ref,amount,state,time) values(?,?,?,?,'充值',?)",
          space,
          email,
          ref,
          amount,
          Date.now(),
        )
        // Keep room to refund every outstanding reservation, including after a restart.
        const credited = run(
          `update spaces set balance=balance+? where id=? and balance+? <= 9000000000000 +
           (select coalesce(sum(amount),0) from ledger where space=? and state='预占')`,
          amount,
          space,
          amount,
          space,
        )
        if (!credited.changes) fail(409, "充值后余额与预占点数之和超出上限")
        return done(ref + " +" + amount)
      }
      fail(404, "操作不存在")
    })
    .immediate()
}

export const server = Bun.serve({
  hostname: "127.0.0.1",
  port: Number(Bun.env.PORT || 8787),
  development: false,
  idleTimeout: 200,
  maxRequestBodySize: 8388608,
  async fetch(req, server) {
    const path = new URL(req.url).pathname
    if (path.startsWith("/v1/")) return gateway(req, path)
    if (path === "/api/experimental/client/action")
      return consoleApi(req, server.requestIP(req)?.address || "local", true)
    if (path === "/api/experimental/console/action") return consoleApi(req, server.requestIP(req)?.address || "local")
    if (["/", "/app.js", "/style.css"].includes(path))
      return new Response(Bun.file(import.meta.dir + (path === "/" ? "/index.html" : path)), {
        headers: {
          "Content-Security-Policy": "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
          "X-Content-Type-Options": "nosniff",
          "Cache-Control": "no-store",
        },
      })
    return new Response(null, { status: 404 })
  },
  error(err) {
    if (err instanceof Response) return err
    const conflict = "code" in err && String(err.code).startsWith("SQLITE_CONSTRAINT")
    return Response.json(
      { error: { message: conflict ? "记录重复或关联项无效，请检查名称和流水号" : "服务异常，请稍后再试" } },
      { status: conflict ? 409 : 500 },
    )
  },
})
if (Bun.env.PORT === "0" && origin.origin === "http://127.0.0.1:0") origin.port = String(server.port)
console.log("Agent Console", server.url.href)
