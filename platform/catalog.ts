import { fail, log, rows, run } from "./store"
import { saveProvider } from "./provider"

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

async function saveModel(provider: string, data: Input, create: boolean) {
  const name = field(data.name)
  if (!/^[\w.-]+$/.test(name)) fail(400, "模型别名仅限英文、数字、点、下划线和短横线")
  if (typeof data.price !== "string" || !/^\d+$/.test(data.price) || +data.price < 1 || +data.price > 100000000)
    fail(400, "模型单价应为 1 至 100000000 的整数")
  const found = (await rows("select 1 from models where name=?", name)).length
  if ((create || data.editing === "0") && found) fail(409, "模型别名已存在，请修改别名或从目录编辑")
  if (!create && data.editing === "1" && !found) fail(404, "模型已删除，请刷新目录")
  await run(
    "insert into models values(?,?,?,?,?) on conflict(name) do update set provider=excluded.provider,remote=excluded.remote,price=excluded.price,enabled=excluded.enabled",
    name,
    provider,
    field(data.remote),
    +data.price,
    create ? 1 : enabled(data.enabled),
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
    const provider = field(data.provider)
    if (!(await rows("select 1 from providers where name=?", provider)).length) fail(404, "供应商不存在")
    if (action === "保存模型") {
      const alias = await saveModel(provider, data, false)
      return done(alias + " · " + provider + " " + data.price + " 点 " + data.enabled)
    }
    if (!Array.isArray(data.models) || !data.models.length || data.models.length > 100)
      fail(400, "每次可导入 1 至 100 个模型")
    const names: string[] = []
    for (const item of data.models) {
      if (!item || typeof item !== "object" || Array.isArray(item)) fail(400, "请核对模型列表")
      names.push(await saveModel(provider, item as Input, true))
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
