import { fail, hash, log, month, rows, run, secret, transaction } from "./store"

export function deviceAction(req: Request, action: string, data: Record<string, unknown>) {
  const token = req.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
  if (!token) fail(401, "请先登录客户端")
  // The prefix is outside the digest, so this session can never match a console cookie.
  const sid = "client:" + hash(token)
  return transaction(async () => {
    const account = (
      await rows<{ email: string; expires: number }>(
        "select email,expires from sessions join users using(email) where status='正常' and hash=? and expires>?",
        sid,
        Date.now(),
      )
    )[0]
    if (!account) fail(401, "登录已失效，请重新登录")
    const json = (body: unknown) => Response.json(body, { headers: { "Cache-Control": "no-store" } })
    if (action === "退出") {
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
    if (action === "状态") {
      if (!active) return json({ ...account, spaces, models: [] })
      const info = (
        await rows(
          `select s.balance,s.plan,s.expires,s.quota,s.used,s.budget,m.budget personal,
 cast(coalesce(-sum(l.amount),0) as bigint) spent,
 cast(coalesce(-sum(case when l.email=m.email then l.amount end),0) as bigint) mine,
 cast(coalesce(sum(case when l.email=m.email then l.tokens end),0) as bigint) tokens
 from spaces s join members m on m.space=s.id left join ledger l on l.space=s.id and l.time>=? and l.state in ('预占','已结算')
 where s.id=? and m.email=?
 group by s.balance,s.plan,s.expires,s.quota,s.used,s.budget,m.budget,m.email`,
          month(),
          active.id,
          account.email,
        )
      )[0]
      const models =
        Number(info.expires) > Date.now()
          ? await rows(
              `select m.name,m.price from grants g join models m on g.model=m.name join providers p on p.name=m.provider
 where g.space=? and m.enabled=1 and p.enabled=1 order by m.name`,
              active.id,
            )
          : []
      return json({ ...account, spaces, active, info, models })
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
  }, action === "状态")
}
