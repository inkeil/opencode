import { fail, hash, log, rows, run } from "./store"

type Input = Record<string, unknown>
type Entry = {
  id: string
  name: string
  description: string
  version: number
  sha256: string
}
type AdminEntry = Entry & { published: number; revision: string; updated: number }
type Skill = AdminEntry & { body: string }

function summary({ id, name, description, version, sha256 }: Entry) {
  return { id, name, description, version: "1.0." + version, sha256 }
}

function admin(row: AdminEntry) {
  return { ...summary(row), published: !!row.published, revision: row.revision, updated: row.updated }
}

function identifier(value: unknown) {
  if (typeof value !== "string" || value.length > 48 || !/^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(value))
    fail(400, "标识需以小写英文字母开头，仅支持小写字母、数字和单个连接符，最长 48 个字符")
  return value
}

function line(value: unknown, max: number) {
  if (
    typeof value !== "string" ||
    !value.trim() ||
    value.length > max ||
    /[\x00-\x1f\x7f-\x9f\u2028-\u202e\u2066-\u2069\ud800-\udfff]/u.test(value)
  )
    fail(400, "请检查技能名称和说明，名称限 64 字，说明限 300 字，均需为单行文字")
  return value.trim()
}

// Keep the executable surface fixed. Only a single Markdown file with gateway-generated metadata can be downloaded.
function markdown({
  id,
  name,
  description,
  version,
  body,
}: Omit<Skill, "sha256" | "published" | "revision" | "updated">) {
  return [
    "---",
    "name: prism-" + id,
    "version: " + JSON.stringify("1.0." + version),
    "title: " + JSON.stringify(name),
    "description: " + JSON.stringify(description),
    "---",
    body,
    "",
  ].join("\n")
}

function document(id: string, data: Input, current?: Skill) {
  const name = line(data.name, 64)
  const description = line(data.description, 300)
  if (
    typeof data.body !== "string" ||
    !data.body.trim() ||
    /[\x00-\x08\x0b\x0c\x0e-\x1f\x7f\ud800-\udfff]/u.test(data.body)
  )
    fail(400, "请输入有效的 Markdown 正文")
  const body = data.body.replace(/\r\n?/g, "\n").trimEnd()
  const changed = current && (name !== current.name || description !== current.description || body !== current.body)
  const version = current ? current.version + Number(changed) : 0
  const file = { id, name, description, body, version }
  const content = markdown(file)
  if (Buffer.byteLength(content) > 65536) fail(400, "技能文件含名称和说明后不能超过 64 KiB")
  return { ...file, sha256: hash(content) }
}

export async function initializeSkills() {
  // Insert once. Editing or unpublishing the starter skill survives restarts and database migrations.
  const skill = document("debug-check", {
    name: "排错与回归验证",
    description: "遇到报错、错误结果或回归问题时，先定位复现条件和根因，再做最小修复并验证相关路径。",
    body: [
      "# 排错与回归验证",
      "",
      "1. 写清用户操作、预期和实际结果。核对版本、环境与输入，区分用户报告和自己复现的现象。",
      "2. 用不含敏感信息的最小样例复现。不能复现时，列出还缺的证据，保留现场数据。",
      "3. 从最早出现偏差的位置追踪调用链，用日志、源码和对照样例验证根因。说明哪些情况不受影响。",
      "4. 获准修改时，先运行能暴露原问题的检查，再做最小改动。不要覆盖工作区中已有的修改。",
      "5. 复跑原样例，补测正常路径和相邻边界。记录命令、结果和仍未验证的场景。",
    ].join("\n"),
  })
  await run(
    "insert into client_skills(id,name,description,body,version,sha256,published,revision,updated) values(?,?,?,?,0,?,1,?,?) on conflict(id) do nothing",
    skill.id,
    skill.name,
    skill.description,
    skill.body,
    skill.sha256,
    crypto.randomUUID(),
    Date.now(),
  )
}

export async function clientSkills(action: "技能列表" | "下载技能", data: Input) {
  if (action === "技能列表") {
    const list = await rows<Entry>(
      "select id,name,description,version,sha256 from client_skills where published=1 order by id",
    )
    return { skills: list.map(summary) }
  }
  const id = identifier(data.id)
  if (typeof data.sha256 !== "string" || !/^[a-f0-9]{64}$/.test(data.sha256)) fail(400, "请选择有效的技能版本")
  const [row] = await rows<Skill>("select * from client_skills where id=? and published=1", id)
  if (!row) fail(404, "技能不存在或已下架，请刷新技能列表")
  if (data.sha256 !== row.sha256) fail(409, "技能已更新，请刷新列表后重试")
  const content = markdown(row)
  if (hash(content) !== row.sha256) fail(500, "技能文件校验失败，请联系管理员")
  return { skill: { ...summary(row), content } }
}

export async function skillAction(action: string, data: Input, email: string) {
  if (action === "技能管理") {
    const list = await rows<AdminEntry>(
      "select id,name,description,version,sha256,published,revision,updated from client_skills order by updated desc,id",
    )
    return { skills: list.map(admin) }
  }
  const id = identifier(data.id)
  const [current] = await rows<Skill>("select * from client_skills where id=?", id)
  if (!current && action !== "保存技能") fail(404, "找不到技能，请刷新后重试")
  if (action === "读取技能") return { skill: { ...admin(current), body: current.body } }
  if (current && !data.revision) fail(409, "技能标识已存在，请换用其他标识或编辑已有技能")
  if ((current?.revision ?? "") !== (data.revision ?? "")) fail(409, "技能已变更，请刷新后重试")
  const file = action === "保存技能" ? document(id, data, current) : current
  const published = action === "保存技能" ? data.published : action === "发布技能"
  if (typeof published !== "boolean") fail(400, "请选择技能发布状态")
  const revision = crypto.randomUUID()
  const updated = Date.now()
  await run(
    "insert into client_skills(id,name,description,body,version,sha256,published,revision,updated) values(?,?,?,?,?,?,?,?,?) " +
      "on conflict(id) do update set name=excluded.name,description=excluded.description,body=excluded.body," +
      "version=excluded.version,sha256=excluded.sha256,published=excluded.published,revision=excluded.revision,updated=excluded.updated",
    id,
    file.name,
    file.description,
    file.body,
    file.version,
    file.sha256,
    +published,
    revision,
    updated,
  )
  const skill = { ...admin({ ...file, published: +published, revision, updated }), body: file.body }
  await log(0, email, action, id + " " + skill.version + (published ? " 已发布" : " 未发布"))
  return { skill }
}
