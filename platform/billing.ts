import { dialect, fail, log, outcomes, rows, run } from "./store"

const size = 50
const day = 86400000
const states = ["充值", "冲正", "已结算", "预占", "已释放"]
const position = dialect === "postgres" ? "strpos" : "instr"
type Plan = { name: string; days: number; quota: number }
type Subscription = { plan: string | null; expires: number; quota: number; used: number }
export type BillingMode = "internal" | "commercial"

export async function billingSettings() {
  const [setting] = await rows<{ mode: BillingMode; revision: string }>(
    "select mode,revision from billing_settings where slot='platform'",
  )
  return setting ?? { mode: "internal" as const, revision: "0" }
}

// Both the revision check and the audit event run inside the console write transaction.
export async function changeBillingMode(data: Record<string, unknown>, email: string) {
  const mode = data.mode
  if (mode !== "internal" && mode !== "commercial") fail(400, "请选择内部使用或商业计费")
  const current = await billingSettings()
  if (data.revision !== current.revision) fail(409, "计费模式已变更，请刷新后重试")
  if (current.mode === mode) return { billingMode: mode, billingRevision: current.revision }
  const revision = crypto.randomUUID()
  await run(
    `insert into billing_settings(slot,mode,revision) values('platform',?,?)
     on conflict(slot) do update set mode=excluded.mode,revision=excluded.revision`,
    mode,
    revision,
  )
  await log(0, email, "设置计费模式", mode === "internal" ? "商业计费 → 内部使用" : "内部使用 → 商业计费")
  return { billingMode: mode, billingRevision: revision }
}

function text(value: unknown, label: string) {
  if (typeof value !== "string" || !value.trim() || value.length > 100 || /[\x00-\x1f]/.test(value))
    fail(400, `${label}应为 1 至 100 个字符`)
  return value.trim()
}

function count(value: unknown, max = 100000000) {
  const n = Number(value)
  if ((typeof value !== "string" && typeof value !== "number") || !Number.isSafeInteger(n) || n < 1 || n > max)
    fail(400, `请输入 1 至 ${max} 的整数`)
  return n
}

// The console checks root access and runs this inside its write transaction.
export async function billingAction(
  action: string,
  data: Record<string, unknown>,
  space: number,
  email: string,
): Promise<object | undefined> {
  const catalog = action === "保存套餐" || action === "删除套餐"
  if (!catalog && !["开通套餐", "续订套餐", "终止套餐", "手动充值", "冲正充值"].includes(action)) return
  if ((await billingSettings()).mode === "internal") fail(409, "内部使用模式已停用套餐和充值操作")
  if (!catalog && !space) fail(400, "请先选择工作区")
  const now = Date.now()
  async function done(target: string) {
    await log(catalog ? 0 : space, email, action, target)
    return {}
  }
  if (action === "手动充值") {
    const amount = count(data.amount)
    const ref = "R-" + text(data.ref, "外部流水号")
    if ((await rows("select 1 from ledger where space=? and ref=?", space, ref)).length)
      fail(409, "该充值流水号已使用，请核对原记录")
    // Leave room for every pending reservation to be released.
    const result = await run(
      `update spaces set balance=balance+? where id=? and balance+? <= 9000000000000 +
       (select coalesce(sum(amount),0) from ledger where space=? and state='预占')`,
      amount,
      space,
      amount,
      space,
    )
    if (!result.changes) fail(409, "充值后余额与预占点数之和超出上限")
    await run(
      "insert into ledger(space,email,ref,amount,state,time) values(?,?,?,?,'充值',?)",
      space,
      email,
      ref,
      amount,
      now,
    )
    return done(`${ref} · +${amount} 点`)
  }
  if (action === "冲正充值") {
    const id = count(data.id, Number.MAX_SAFE_INTEGER)
    const reason = text(data.reason, "冲正原因")
    const credit = (
      await rows<{ amount: number; ref: string }>(
        "select amount,ref from ledger where space=? and id=? and state='充值' and amount>0",
        space,
        id,
      )
    )[0]
    if (!credit) fail(404, "当前工作区没有这笔充值")
    // A unique reference per source row makes retries safe without changing the original entry.
    const ref = "C-" + id
    if ((await rows("select 1 from ledger where space=? and ref=?", space, ref)).length) fail(409, "这笔充值已冲正")
    if (
      !(await run("update spaces set balance=balance-? where id=? and balance>=?", credit.amount, space, credit.amount))
        .changes
    )
      fail(409, "可用余额不足，无法全额冲正")
    await run(
      "insert into ledger(space,email,ref,amount,state,time) values(?,?,?,?,'冲正',?)",
      space,
      email,
      ref,
      -credit.amount,
      now,
    )
    return done(`#${id} ${credit.ref} · -${credit.amount} 点 · ${reason}`)
  }
  if (catalog) {
    const name = text(data.name, "套餐名称")
    const old = (await rows<Plan>("select * from plans where name=?", name))[0]
    if (!old && (action === "删除套餐" || data.editing === "1")) fail(404, "套餐已删除，请刷新目录")
    if (old && data.editing === "0") fail(409, "套餐名称已存在，请从目录中编辑")
    if (old && data.terms !== undefined && data.terms !== `${old.days}/${old.quota}`)
      fail(409, "套餐已变更，请刷新目录后重试")
    if (action === "删除套餐") {
      // Purchased terms live on spaces. Removing the offer must not cancel existing subscriptions.
      await run("delete from plans where name=?", name)
      return done(`${name} · ${old.days} 天 · ${old.quota} 次`)
    }
    const days = count(data.days, 3650)
    const quota = count(data.quota)
    await run(
      "insert into plans values(?,?,?) on conflict(name) do update set days=excluded.days,quota=excluded.quota",
      name,
      days,
      quota,
    )
    return done(`${name} · ${days} 天 · ${quota} 次`)
  }
  const current = (await rows<Subscription>("select plan,expires,quota,used from spaces where id=?", space))[0]
  if (!current) fail(404, "工作区不存在")
  if (data.expires !== undefined && String(current.expires) !== String(data.expires))
    fail(409, "订阅已变更，请刷新后重试")
  if ((await rows("select 1 from ledger where space=? and state='预占' limit 1", space)).length)
    fail(409, "尚有调用正在处理，请在结算后重试")
  const active = current.expires > now
  if (action === "终止套餐") {
    if (!current.plan || !active) fail(409, "没有生效中的订阅")
    await run("update spaces set plan=null,expires=0,quota=0,used=0 where id=?", space)
    return done(
      `${current.plan} · 原到期 ${new Date(current.expires).toISOString()} · 已用 ${current.used}/${current.quota} 次`,
    )
  }
  const renew = action === "续订套餐"
  const name = text(renew ? (data.name ?? current.plan) : data.name, "套餐名称")
  if (renew && name !== current.plan) fail(409, "只能续订当前套餐，请刷新后重试")
  const plan = (await rows<Plan>("select * from plans where name=?", name))[0]
  if (!plan) fail(400, "套餐已下架，请选择其他套餐")
  if (data.terms !== undefined && data.terms !== `${plan.days}/${plan.quota}`) fail(409, "套餐已变更，请刷新目录后重试")
  const carry = renew && active
  const expires = (carry ? current.expires : now) + plan.days * day
  const quota = (carry ? current.quota : 0) + plan.quota
  if (!Number.isSafeInteger(quota) || expires > 8640000000000000) fail(409, "续订超过可用范围")
  await run(
    "update spaces set plan=?,expires=?,quota=?,used=? where id=?",
    name,
    expires,
    quota,
    carry ? current.used : 0,
    space,
  )
  return done(`${name} · ${quota} 次 · 到期 ${new Date(expires).toISOString()}`)
}

export async function billingView(
  data: Record<string, unknown>,
  user: { email: string; root: number },
  space: number,
  manager: boolean,
) {
  const settings = await billingSettings()
  const page = data.page ? count(data.page, 1000000) : 1
  const offset = (page - 1) * size
  const raw = typeof data.filter === "string" ? data.filter : ""
  const filters = raw.startsWith("billing?") ? new URLSearchParams(raw.slice(8)) : undefined
  const keyword = (filters ? filters.get("q") || "" : raw).trim().slice(0, 100)
  const common = []
  const args: (number | string)[] = []
  if (filters?.get("from")) {
    common.push("time>=?")
    args.push(count(filters.get("from"), 8640000000000000))
  }
  if (filters?.get("until")) {
    common.push("time<?")
    args.push(count(filters.get("until"), 8640000000000000))
  }
  const range = common.length ? " and " + common.join(" and ") : ""
  const ledger = ["space=? and (?=1 or email=?)" + range]
  const params = [space, +manager, user.email, ...args]
  if (keyword) {
    ledger.push(`${position}(lower(email||' '||ref||' '||coalesce(model,'')||' '||state||' #'||id),lower(?))>0`)
    params.push(keyword)
  }
  const state = filters?.get("state")
  if (state) {
    if (!states.includes(state)) fail(400, "流水状态无效")
    ledger.push("state=?")
    params.push(state)
  }
  const outcome = filters?.get("outcome")
  if (outcome) {
    if (!outcomes.some((value) => value === outcome)) fail(400, "调用结果无效")
    ledger.push("outcome=?")
    params.push(outcome)
  }
  // Keep later pages of an export at the same upper id even if new requests arrive.
  if (data.ledgerMaxId !== undefined) {
    ledger.push("id<=?")
    params.push(count(data.ledgerMaxId, Number.MAX_SAFE_INTEGER))
  }
  const where = " from ledger where " + ledger.join(" and ")
  const stats = (
    await rows<{ total: number; credit: number; debit: number; held: number; tokens: number; cost: number }>(
      `select count(*) total,
     cast(coalesce(sum(case when state in ('充值','冲正') then amount else 0 end),0) as bigint) credit,
     cast(coalesce(sum(case when state='已结算' then -amount else 0 end),0) as bigint) debit,
     cast(coalesce(sum(case when state='已结算' then tokens else 0 end),0) as bigint) tokens,
     cast(coalesce(sum(case when state='已结算' then coalesce(cost,-amount) else 0 end),0) as bigint) cost,
     cast(coalesce(sum(case when state='预占' then -amount else 0 end),0) as bigint) held` + where,
      ...params,
    )
  )[0]
  const audit = ["((space=? and space>0) or (?=1 and space=0))" + range]
  const values = [space, user.root, ...args]
  if (keyword) {
    audit.push(`${position}(lower(email||' '||action||' '||target),lower(?))>0`)
    values.push(keyword)
  }
  if (filters?.get("scope") === "global") audit.push("space=0")
  if (filters?.get("scope") === "workspace") audit.push("space>0")
  const events = " from audit where " + audit.join(" and ")
  const since = Math.floor(Date.now() / day) * day - 6 * day
  return {
    billingMode: settings.mode,
    billingRevision: settings.revision,
    billingOutcomes: outcomes,
    ...(space && data.overview === "1"
      ? {
          since,
          trend: await rows(
            `select time/86400000 as bucket, count(*) as calls, cast(sum(coalesce(cost,-amount)) as bigint) as points,
             cast(coalesce(sum(tokens),0) as bigint) as tokens
             from ledger where space=? and (?=1 or email=?) and state='已结算' and time>=?
             group by time/86400000 order by bucket`,
            space, +manager, user.email, since,
          ),
        }
      : {}),
    billingPageSize: size,
    ledgerTotal: stats.total,
    ledgerStats: stats,
    ledger: await rows(
      `select id,space,email,ref,model,amount,state,tokens,time,closed,mode,outcome,
       case when state in ('已结算','预占') then coalesce(cost,-amount) else 0 end cost,case when ?=1 then route end route,
       case when state='充值' then (select c.id from ledger c where c.space=ledger.space and c.ref='C-'||ledger.id) end reversal` +
        where +
        " order by id desc limit ? offset ?",
      user.root,
      ...params,
      size,
      offset,
    ),
    auditTotal: manager ? (await rows<{ n: number }>("select count(*) n" + events, ...values))[0].n : 0,
    audit: manager
      ? await rows("select *" + events + " order by id desc limit ? offset ?", ...values, size, offset)
      : [],
    ...(user.root
      ? {
          plans: await rows(
            `select p.name,p.days,p.quota,
        (select count(*) from spaces where plan=p.name and expires>?) subscribers from plans p order by p.name`,
            Date.now(),
          ),
        }
      : {}),
  }
}
