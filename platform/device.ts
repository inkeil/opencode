import { fail, hash, log, month, rows, run, secret, transaction } from "./store"
import { workspaceModels } from "./catalog"
import { billingSettings } from "./billing"
import { clientSkills } from "./skills"

export function deviceAction(req: Request, action: string, data: Record<string, unknown>) {
  const token = req.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
  if (!token) fail(401, "请先登录客户端")
  const digest = hash(token)
  return transaction(async () => {
    const now = Date.now()
    // A rotating access token resolves to a stable device session. Legacy tokens
    // use a separate prefix and can never resolve to a console cookie.
    const [session] = await rows<{ sid: string; email: string; expires: number; remembered: number | null }>(
      `select s.hash sid,s.email,coalesce(d.access_expires,s.expires) expires,d.remembered
       from sessions s join users u on u.email=s.email left join device_sessions d on d.session=s.hash
       where u.status='正常' and s.expires>? and s.hash=coalesce(
         (select session from device_sessions where access_hash=? and access_expires>?),?)`,
      now,
      digest,
      now,
      "client:" + digest,
    )
    if (!session) fail(401, "登录已失效，请重新登录")
    const { sid, email, expires } = session
    const account = { email, expires }
    const json = (body: unknown) => Response.json(body, { headers: { "Cache-Control": "no-store" } })
    if (action === "休眠" && session.remembered) {
      await run("delete from client_passes where session=?", sid)
      await run("update device_sessions set access_hash=null,access_expires=0 where session=?", sid)
      return json({})
    }
    if (action === "退出" || action === "休眠") {
      await run("delete from sessions where hash=?", sid)
      await log(0, account.email, action, "OpenCode 客户端")
      return json({})
    }
    if (action === "断开" && typeof data.pass === "string") {
      await run("delete from client_passes where session=? and hash=?", sid, hash(data.pass))
      return json({})
    }
    const spaces = await rows<{ id: number; name: string; role: string }>(
      `select s.id,s.name,m.role from spaces s join members m on s.id=m.space where s.status='正常' and m.email=? order by s.id`,
      account.email,
    )
    const active = data.space === undefined ? spaces[0] : spaces.find((x) => x.id === data.space)
    if (data.space !== undefined && !active) fail(403, "工作区不可用，请重新选择")
    if (action === "技能列表" || action === "下载技能") {
      if (!active || !data.space) fail(403, "请先加入并选择工作区")
      return json(await clientSkills(action, data))
    }
    if (action === "模型目录" || action === "状态") {
      const { mode: billingMode } = await billingSettings()
      const models = active ? await workspaceModels(active.id, billingMode) : []
      if (action === "模型目录") return json({ models, billingMode })
      if (!active) return json({ ...account, spaces, models, billingMode })
      const info = (
        await rows(
          `select s.balance,s.plan,s.expires,s.quota,s.used,s.budget,m.budget personal,
 cast(coalesce(sum(coalesce(l.cost,-l.amount)),0) as bigint) spent,
 cast(coalesce(sum(case when l.email=m.email then coalesce(l.cost,-l.amount) end),0) as bigint) mine,
 cast(coalesce(sum(case when l.email=m.email and l.state='已结算' then coalesce(l.cost,-l.amount) end),0) as bigint) cost,
 count(case when l.email=m.email and l.state='已结算' then 1 end) calls,
 cast(coalesce(sum(case when l.email=m.email then l.tokens end),0) as bigint) tokens
 from spaces s join members m on m.space=s.id left join ledger l on l.space=s.id and l.time>=? and l.state in ('预占','已结算')
 where s.id=? and m.email=?
 group by s.balance,s.plan,s.expires,s.quota,s.used,s.budget,m.budget,m.email`,
          month(),
          active.id,
          account.email,
        )
      )[0]
      return json({ ...account, spaces, active, info, models, billingMode })
    }
    if (action !== "连接" || !active || !data.space) fail(400, "请选择工作区")
    const pass = "pc_" + secret()
    const result = await run(
      "insert into client_passes(hash,session,space,email) values(?,?,?,?)",
      hash(pass),
      sid,
      active.id,
      account.email,
    )
    await log(active.id, account.email, "客户端连接", "D" + result.lastInsertRowid)
    return json({ pass })
  }, ["状态", "模型目录", "技能列表", "下载技能"].includes(action))
}
