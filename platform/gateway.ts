import { chat } from "./client/model-response"
import { transaction, rows, run, month, fail, finish, hash } from "./store"
import { billingSettings } from "./billing"
import { modelAccess } from "./catalog"
import { connection } from "./provider"
import { resolve } from "./profile"

async function authorize(req: Request) {
  const { mode } = await billingSettings()
  const pass = req.headers.get("authorization")?.match(/^Bearer (pc_[a-f0-9]{64})$/i)?.[1]
  if (pass) {
    const now = Date.now()
    const [device] = await rows<{ id: number; space: number; email: string; expires: number }>(
      `select p.id,p.space,p.email,s.expires from client_passes p
      join sessions u on u.hash=p.session and u.email=p.email
      left join device_sessions d on d.session=u.hash
      join members m on m.space=p.space and m.email=p.email
      join spaces s on s.id=p.space join users a on a.email=p.email
      where a.status='正常' and s.status='正常' and p.hash=? and u.expires>?
      and (u.hash like 'client:%' or d.access_expires>?)`,
      hash(pass),
      now,
      now,
    )
    if (!device) fail(401, "客户端已退出或会话过期")
    if (mode === "commercial" && device.expires <= now) fail(403, "订阅未开通或已过期")
    return { ...device, prefix: "D", mode }
  }
  const token = req.headers.get("authorization")?.match(/^Bearer (ap_[a-f0-9]{64})$/i)?.[1]
  if (!token) fail(401, "无效或已撤销的密钥")
  const [key] = await rows<{ id: number; space: number; email: string; expires: number }>(
    `select k.id,k.space,k.email,s.expires from keys k join members m using(space,email)
     join spaces s on s.id=k.space join users a on a.email=k.email where a.status='正常' and s.status='正常' and k.hash=? and k.revoked=0`,
    hash(token),
  )
  if (!key) fail(401, "无效或已撤销的密钥")
  if (mode === "commercial" && key.expires <= Date.now()) fail(403, "订阅未开通或已过期")
  return { ...key, prefix: "K", mode }
}

async function reserve(req: Request, name: string) {
  const key = await authorize(req)
  const [model] = await rows<{
    remote: string
    provider: string
    slot: string
    price: number
    source: string | null
    snapshot: string | null
  }>(
    `select m.remote,m.provider,p.slot,m.price,mp.source,mp.profile as snapshot
      from grants g join models m on m.name=g.model join providers p on p.name=m.provider
      left join model_profiles mp on mp.model=m.name
      where g.space=? and m.enabled=1 and p.enabled=1 and m.name=?`,
    key.space,
    name,
  )
  if (!model) fail(403, "无模型访问权限")
  const upstream = await connection(model.provider)
  const nonce = req.headers.get("idempotency-key") ?? crypto.randomUUID()
  if (!/^[\w.:-]{1,128}$/.test(nonce)) fail(400, "请求标识无效")
  const ref = key.prefix + key.id + "-" + hash(nonce)
  if ((await rows("select id from ledger where space=? and ref=?", key.space, ref)).length)
    fail(409, "请求已受理，请勿重复提交")
  const start = Date.now()
  const [limits] = await rows<{ workspace: number; personal: number; total: number; spent: number }>(
    `
    select s.budget workspace,m.budget personal,cast(coalesce(sum(coalesce(l.cost,-l.amount)),0) as bigint) total,
    cast(coalesce(sum(case when l.email=m.email then coalesce(l.cost,-l.amount) end),0) as bigint) spent
    from spaces s join members m on m.space=s.id left join ledger l on l.space=s.id
    and l.time>=? and l.state in ('预占','已结算') where s.id=? and m.email=?
    group by s.budget,m.budget,m.email`,
    month(start),
    key.space,
    key.email,
  )
  if (limits.workspace && limits.total + model.price > limits.workspace)
    fail(429, "工作区月预算不足", "insufficient_quota")
  if (limits.personal && limits.spent + model.price > limits.personal) fail(429, "成员月预算不足", "insufficient_quota")
  if (key.mode === "commercial") {
    const debit = await run(
      "update spaces set used=used+1,balance=balance-? where id=? and used<quota and balance>=?",
      model.price,
      key.space,
      model.price,
    )
    if (!debit.changes) fail(429, "余额或套餐次数不足", "insufficient_quota")
  }
  const charge = await run(
    "insert into ledger(space,email,ref,route,model,amount,state,time,mode,cost) values(?,?,?,?,?,?,'预占',?,?,?)",
    key.space,
    key.email,
    ref,
    (model.slot || model.provider) + " / " + model.remote,
    name,
    key.mode === "commercial" ? -model.price : 0,
    start,
    key.mode,
    model.price,
  )
  const { profile, profileMode, profileSource } = resolve({ ...model, url: upstream.url })
  const output = profileMode === "manual" || profileSource ? profile.output : undefined
  return { id: Number(charge.lastInsertRowid), upstream, remote: model.remote, profile, output }
}

export async function gateway(req: Request, path: string) {
  if (path === "/v1/models" && req.method === "GET") {
    const models = await transaction(async () => {
      const key = await authorize(req)
      return (await modelAccess(key.space, 0)).filter((model) => model.enabled && model.online)
    }, true)
    return Response.json({
      object: "list",
      data: models.map((x) => ({
        id: x.name,
        object: "model",
        created: 0,
        owned_by: "platform",
      })),
    })
  }
  if (path !== "/v1/chat/completions" || req.method !== "POST") fail(404, "接口不存在")
  await authorize(req)
  const input = await req.json().catch(() => null)
  if (
    typeof input?.model !== "string" ||
    !Array.isArray(input.messages) ||
    !input.messages.length ||
    typeof (input.stream ?? false) !== "boolean" ||
    (input.n ?? 1) !== 1
  )
    fail(400, "请检查模型、消息与流式参数")
  const hold = await transaction(() => reserve(req, input.model))
  return chat(req, input, hold, (outcome, tokens) => finish(hold.id, tokens, outcome))
}
