import { fail, log, rows, run } from "./store"
import { saveProvider } from "./provider"
import { match, manual, resolve, type Route } from "./profile"
import type { BillingMode } from "./billing"
import { codeModeEnabled, priority, type CodeMode } from "./client/model-order"

type Input = Record<string, unknown>

function field(value: unknown) {
  if (typeof value !== "string" || !value.trim() || value.length > 100 || /[\x00-\x1f]/.test(value))
    fail(400, "请检查名称、上游模型 ID 和供应商")
  return value.trim()
}
function enabled(value: unknown) {
  if (value !== "启用" && value !== "停用") fail(400, "请选择启用或停用")
  return +(value === "启用")
}

type RecordRow = Route & {
  name: string
  remote: string
  enabled: number
  price: number
  grantCount: number
  source: string | null
  snapshot: string | null
  codeMode: CodeMode
}
const columns = `m.name,m.provider,m.remote,m.enabled,m.price,p.slot,c.url,mp.profile as snapshot,mp.source,
  coalesce(cm.mode,'auto') as "codeMode"`
const joins = `from models m join providers p on p.name=m.provider
  left join provider_credentials c on c.name=p.name left join model_profiles mp on mp.model=m.name
  left join model_code_modes cm on cm.model=m.name`

// Rank before projecting member-visible fields. Never expose private routes to aid sorting.
function ordered<T extends { name: string; remote: string; provider: string; url: string | null }>(entries: T[]) {
  const groups: [T[], T[]] = [[], []]
  for (const row of entries) groups[priority([row.name, row.remote, row.provider].join(" "), row.url)].push(row)
  return groups[0].concat(groups[1])
}

export async function modelAccess(space: number, root: number) {
  const entries = await rows<{
    name: string; remote: string; provider: string; url: string | null
    price: number; enabled: number; online: number; granted: number | null
  }>(
    `select m.name,m.remote,m.provider,c.url,m.price,m.enabled,p.enabled as online,g.space as granted
     from models m join providers p on m.provider=p.name left join provider_credentials c on c.name=p.name
     left join grants g on g.space=? and g.model=m.name where ?=1 or g.space is not null order by m.name`,
    space,
    root,
  )
  return ordered(entries).map(({ name, price, enabled, online, granted }) => ({ name, price, enabled, online, granted }))
}

export async function catalog() {
  const entries = await rows<RecordRow>(`select ${columns},
    (select count(*) from grants g where g.model=m.name) "grantCount" ${joins} order by m.name`)
  return ordered(entries).map((row) => {
    const { name, provider, remote, enabled, price, grantCount, codeMode } = row
    return { name, provider, remote, enabled, price, grantCount, codeMode, ...resolve(row) }
  })
}

export async function workspaceModels(space: number, billingMode: BillingMode) {
  const entries = await rows<RecordRow>(
    `select ${columns} ${joins}
    join grants g on g.model=m.name join spaces s on s.id=g.space
    where g.space=? and (?=1 or s.expires>?) and s.status='正常' and m.enabled=1 and p.enabled=1 order by m.name`,
    space,
    +(billingMode === "internal"),
    Date.now(),
  )
  return ordered(entries).map((row) => {
    const { profile } = resolve(row)
    return {
      name: row.name,
      price: row.price,
      profile,
      codeModeEnabled: codeModeEnabled(row.remote, profile.tools, row.codeMode),
    }
  })
}

async function route(name: unknown) {
  const [provider] = await rows<Route>(
    "select p.name as provider,p.slot,c.url from providers p left join provider_credentials c on c.name=p.name where p.name=?",
    field(name),
  )
  if (!provider) fail(404, "供应商不存在")
  return provider
}

export async function matchModels(data: Input) {
  if (!Array.isArray(data.remotes) || !data.remotes.length || data.remotes.length > 100)
    fail(400, "每次可匹配 1 至 100 个模型")
  const provider = await route(data.provider)
  return { results: data.remotes.map((remote: unknown) => match(provider, field(remote))) }
}

async function saveModel(target: Route, data: Input, create: boolean) {
  const { provider } = target
  const remote = field(data.remote)
  const name = field(data.name)
  if (!/^[\w.-]+$/.test(name)) fail(400, "模型别名仅限英文、数字、点、下划线和短横线")
  if (typeof data.price !== "string" || !/^\d+$/.test(data.price) || +data.price < 1 || +data.price > 100000000)
    fail(400, "模型单价应为 1 至 100000000 的整数")
  const [found] = await rows<RecordRow>(`select ${columns} ${joins} where m.name=?`, name)
  if ((create || data.editing === "0") && found) fail(409, "模型别名已存在，请修改别名或从目录编辑")
  if (!create && data.editing === "1" && !found) fail(404, "模型已删除，请刷新目录")
  // Legacy consoles omit these fields. Keep overrides for the same route only.
  const same = found && found.provider === provider && found.remote === remote
  const codeMode = data.codeMode === undefined ? (same ? found.codeMode : "auto") : data.codeMode
  if (codeMode !== "auto" && codeMode !== "on" && codeMode !== "off") fail(400, "请选择有效的 Code Mode 设置")
  const mode = data.profileMode === undefined ? "auto" : data.profileMode
  if (mode !== "auto" && mode !== "manual") fail(400, "请选择自动匹配或手动设置")
  const keep = same && data.profileMode === undefined
  const pinned = mode === "auto" && data.profileSource != null && data.profileSource !== ""
  const choice =
    mode === "manual"
      ? { source: null, profile: manual(data.profile) }
      : pinned
        ? match(target, remote).candidates.find((item) => item.source === data.profileSource)
        : undefined
  if (pinned && !choice) fail(400, "所选能力来源与模型不匹配，请重新选择")
  if (codeMode === "on") {
    const profile = keep ? resolve(found).profile : (choice?.profile ?? match(target, remote).profile)
    if (!profile.tools) fail(400, "开启 Code Mode 需要模型支持工具调用")
  }
  await run(
    "insert into models values(?,?,?,?,?) on conflict(name) do update set provider=excluded.provider,remote=excluded.remote,price=excluded.price,enabled=excluded.enabled",
    name,
    provider,
    remote,
    +data.price,
    create ? 1 : enabled(data.enabled),
  )
  if (codeMode === "auto" && found && found.codeMode !== "auto")
    await run("delete from model_code_modes where model=?", name)
  if (codeMode !== "auto" && codeMode !== found?.codeMode)
    await run(
      "insert into model_code_modes(model,mode) values(?,?) on conflict(model) do update set mode=excluded.mode",
      name,
      codeMode,
    )
  if (keep) return name
  if (!choice) {
    if (found?.snapshot) await run("delete from model_profiles where model=?", name)
    return name
  }
  await run(
    `insert into model_profiles(model,source,profile) values(?,?,?)
    on conflict(model) do update set source=excluded.source,profile=excluded.profile`,
    name,
    choice.source,
    JSON.stringify(choice.profile),
  )
  return name
}

// Only invoked by a platform administrator in the console transaction.
export async function catalogAction(action: string, data: Input, email: string) {
  async function done(target: string) {
    await log(0, email, action, target)
    return {}
  }
  if (action === "保存模型" || action === "批量导入模型") {
    const target = await route(data.provider)
    const provider = target.provider
    if (action === "保存模型") {
      const alias = await saveModel(target, data, false)
      return done(alias + " · " + provider + " " + data.price + " 点 " + data.enabled)
    }
    if (!Array.isArray(data.models) || !data.models.length || data.models.length > 100)
      fail(400, "每次可导入 1 至 100 个模型")
    const names: string[] = []
    for (const item of data.models) {
      if (!item || typeof item !== "object" || Array.isArray(item)) fail(400, "请核对模型列表")
      names.push(await saveModel(target, item as Input, true))
    }
    return done(provider + " · " + names.join("、"))
  }
  if (!["保存供应商", "供应商状态", "模型状态", "删除供应商", "删除模型"].includes(action)) return
  const name = field(data.name)
  if (action === "保存供应商") {
    await saveProvider(name, data)
    return done(name + " · " + data.enabled)
  }
  if (action === "供应商状态" || action === "模型状态") {
    const table = action === "供应商状态" ? "providers" : "models"
    if (!(await run("update " + table + " set enabled=? where name=?", enabled(data.enabled), name)).changes)
      fail(404, "记录不存在，请刷新页面")
    return done(name + " · " + data.enabled)
  }
  if (action === "删除供应商") {
    if ((await rows("select 1 from models where provider=? limit 1", name)).length) fail(409, "请先迁移或删除关联模型")
    if (!(await run("delete from providers where name=?", name)).changes) fail(404, "供应商不存在")
    return done(name)
  }
  if ((await rows("select 1 from ledger where model=? and state='预占' limit 1", name)).length)
    fail(409, "该模型还有请求处理中，请稍后再试")
  const grants = (await rows("select count(*) n from grants where model=?", name))[0].n
  if (String(grants) !== data.grantCount) fail(409, "请刷新并重新确认工作区授权数量")
  await run("delete from grants where model=?", name)
  if (!(await run("delete from models where name=?", name)).changes) fail(404, "模型不存在")
  return done(name + " · 撤销 " + grants + " 个工作区授权")
}
