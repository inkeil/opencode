import { randomBytes, createHash } from "node:crypto"
import {
  constants,
  existsSync,
  copyFileSync,
  renameSync,
  writeFileSync,
  closeSync,
  openSync,
  fsyncSync,
  unlinkSync,
} from "node:fs"
import { resolve } from "node:path"
import { Database } from "bun:sqlite"
import {
  acquire,
  marker,
  open,
  path,
  settings,
  verifyCredentials,
  remember,
  type Backend,
  type Param,
  type Settings,
} from "./database"
import { tables, identities } from "./schema"

process.umask(0o077)
type Table = (typeof tables)[number]
type Row = Record<string, Param>
const keys: Record<Table, string> = {
  users: "email",
  login_providers: "id",
  login_identities: "provider,subject",
  spaces: "id",
  campus_enrollment: "provider",
  campus_accounts: "email",
  members: "space,email",
  removed_budgets: "space,email",
  sessions: "hash",
  device_sessions: "session",
  device_refreshes: "hash",
  cas_sessions: "hash",
  client_settings: "slot",
  client_skills: "id",
  client_releases: "channel,version",
  client_builds: "id",
  client_build_logs: "job,step",
  client_passes: "id",
  keys: "id",
  providers: "name",
  provider_credentials: "name",
  models: "name",
  model_profiles: "model",
  model_code_modes: "model",
  grants: "space,model",
  plans: "name",
  billing_settings: "slot",
  ledger: "id",
  audit: "id",
}
const nonce = randomBytes(12).toString("hex")
let phase = "无法读取数据库配置，请检查数据库选择和参数"

async function columns(db: Backend, table: Table) {
  const list = db.local
    ? await db.rows<{ name: string }>("select name from pragma_table_info(?) order by cid", table)
    : await db.rows<{ name: string }>(
        "select column_name as name from information_schema.columns where table_schema=current_schema() and table_name=? order by ordinal_position",
        table,
      )
  return list.map((x) => x.name)
}

// Both UTF-8 engines use byte order here, independent of the server's locale.
async function scan(db: Backend, table: Table, fields: string[], target?: Backend) {
  const order = keys[table]
    .split(",")
    .map((x) =>
      db.local || (!["login_providers", "client_skills"].includes(table) && ["id", "space", "step"].includes(x))
        ? x
        : x + ' collate "C"',
    )
    .join(",")
  const hash = createHash("sha256")
  let count = 0
  let last: Param = null
  for (;;) {
    const select = `select ${fields.join(",")} from ${table}`
    const rows: Row[] =
      order === "id"
        ? await db.rows<Row>(
            select + (last === null ? "" : " where id>?") + " order by id limit 256",
            ...(last === null ? [] : [last]),
          )
        : await db.rows<Row>(select + " order by " + order + " limit 256 offset ?", count)
    if (!rows.length) break
    const data = rows.map((row) => fields.map((x) => row[x]))
    for (const row of data) hash.update(JSON.stringify(row) + "\n")
    if (target) {
      const tuple = "(" + fields.map(() => "?").join(",") + ")"
      await target.run(
        `insert into ${table}(${fields.join(",")}) values ${data.map(() => tuple).join(",")}`,
        ...data.flat(),
      )
    }
    count += rows.length
    if (order === "id") last = rows[rows.length - 1].id
    if (rows.length < 256) break
  }
  return { count, hash: hash.digest("hex") }
}

async function sequence(source: Backend, target: Backend, table: string) {
  let max = Number((await source.rows("select coalesce(max(id),0) n from " + table))[0].n)
  if (table === "client_passes") {
    // Removed short-lived passes can still have ledger references.
    const row = source.local
      ? (await source.rows("select seq n from sqlite_sequence where name='client_passes'"))[0]
      : (
          await source.rows(
            "select case when is_called then last_value else last_value-1 end n from client_passes_id_seq",
          )
        )[0]
    max = Math.max(max, Number(row?.n || 0))
  }
  if (!target.local) {
    await target.rows("select setval(pg_get_serial_sequence(?, 'id'), ?::bigint, false)", table, max + 1)
  } else if (table === "client_passes") {
    await target.run("delete from sqlite_sequence where name='client_passes'")
    await target.run("insert into sqlite_sequence(name,seq) values('client_passes',?)", max)
  }
}

export async function transfer(source: Backend, target: Backend, backup: boolean) {
  return source.transaction(async () => {
    phase = "请先在当前服务完成初始化并确认数据库完整"
    if (!(await source.rows("select 1 from users where root=1 and status='正常'")).length) throw Error()
    if (
      source.local &&
      ((await source.rows("pragma integrity_check"))[0].integrity_check !== "ok" ||
        (await source.rows("pragma foreign_key_check")).length)
    )
      throw Error()
    phase = "尚有预占请求，请先让旧服务完成结算后再试"
    if ((await source.rows("select 1 from ledger where state='预占' limit 1")).length) throw Error()
    phase = "无法校验供应商凭据，请核对源数据库和主密钥"
    await verifyCredentials(source)
    phase = "目标库不可用，请检查连接、建表权限及剩余空间"
    return target.transaction(async () => {
      await target.initialize(true)
      let total = 0
      for (const table of tables) {
        if (backup && ["sessions", "device_sessions", "device_refreshes", "cas_sessions", "client_passes"].includes(table))
          continue
        phase = "表 " + table + " 结构或数据校验失败，请核对版本、权限和空间"
        let fields = await columns(target, table)
        const origin = await columns(source, table)
        // Older source databases may predate model profiles, external sign-in or device sessions.
        if (
          [
            "model_profiles",
            "model_code_modes",
            "login_providers",
            "login_identities",
            "campus_enrollment",
            "campus_accounts",
            "device_sessions",
            "device_refreshes",
            "cas_sessions",
            "client_settings",
            "client_skills",
            "client_releases",
            "client_builds",
            "client_build_logs",
            "billing_settings",
          ].includes(table) &&
          !origin.length
        )
          continue
        // A read-only pre-mode source can be backed up or migrated before its first upgraded startup.
        if (table === "ledger" && !origin.includes("mode"))
          fields = fields.filter((field) => !["mode", "cost", "outcome"].includes(field))
        if (!fields.length || origin.length !== fields.length || !fields.every((k) => origin.includes(k))) throw Error()
        const input = await scan(source, table, fields, target)
        const output = await scan(target, table, fields)
        if (input.hash !== output.hash || input.count !== output.count) throw Error()
        total += input.count
      }
      phase = "目标库编号、关联或密钥校验失败"
      for (const table of identities) await sequence(source, target, table)
      if (
        target.local &&
        ((await target.rows("pragma foreign_key_check")).length ||
          (await target.rows("pragma integrity_check"))[0].integrity_check !== "ok")
      )
        throw Error()
      await verifyCredentials(target)
      return total
    })
  })
}

function activate(next: Settings, stage: string) {
  const draft = marker + "." + nonce + ".tmp"
  const fd = openSync(draft, "wx", 0o600)
  try {
    writeFileSync(fd, JSON.stringify(next))
    fsyncSync(fd)
  } finally {
    closeSync(fd)
  }
  if (existsSync(marker)) copyFileSync(marker, marker + ".before-" + nonce)
  if (next.engine === "sqlite") {
    if (existsSync(path)) {
      // Only archive a recognized inactive Prism file with all WAL pages checkpointed.
      const old = new Database(path, { readwrite: true, create: false })
      try {
        if (
          !old.query("select 1 from users where root=1").get() ||
          old.query("pragma journal_mode=delete").values()[0][0] !== "delete"
        )
          throw Error()
      } finally {
        old.close()
      }
      renameSync(path, path + ".before-" + nonce)
    }
    if (["-wal", "-shm", "-journal"].some((s) => existsSync(path + s))) throw Error()
    renameSync(stage, path)
  }
  renameSync(draft, marker)
}

async function main() {
  const [mode, destination] = Bun.argv.slice(2)
  const output = destination ? resolve(destination) : ""
  if (!["postgres", "sqlite", "status", "backup"].includes(mode)) throw Error()
  if (mode !== "status") {
    phase = "请先停止平台服务，并确认数据目录可写"
    acquire()
  }
  phase = "请核对数据库选择文件与环境变量"
  const current = settings()
  if (mode === "status") {
    console.log(current.engine)
    return
  }
  const backup = mode === "backup"
  if (mode === current.engine) {
    console.log("当前已使用 " + mode + "，无需重复迁移")
    return
  }
  if (!backup && Bun.env.PLATFORM_DATABASE) {
    phase = "已通过 PLATFORM_DATABASE 固定数据库，请先移除该环境变量再使用切换命令"
    throw Error()
  }
  phase = "备份目标必须是一个新文件"
  if (backup && (!output || existsSync(output))) throw Error()
  const next: Settings = {
    engine: mode === "postgres" ? "postgres" : "sqlite",
    schema: mode === "postgres" ? "prism_" + nonce : "prism",
  }
  const stage = (backup ? output : path) + ".migrating-" + nonce
  phase = "无法打开数据库，请检查连接地址、凭据和文件权限"
  const source = open(current, path, false)
  try {
    if (!backup) remember(current)
    const target = open(next, stage)
    try {
      const total = await transfer(source, target, backup).finally(target.close)
      phase = "未能发布已验证的数据，请检查目标目录、文件锁及剩余空间"
      if (backup) {
        copyFileSync(stage, output, constants.COPYFILE_EXCL)
      } else activate(next, stage)
      console.log(`${backup ? "备份完成" : "已切换到 " + next.engine}，逐表核验 ${total} 条记录。`)
    } finally {
      if (next.engine === "sqlite" && existsSync(stage)) unlinkSync(stage)
    }
  } finally {
    await source.close()
  }
}

if (import.meta.main)
  try {
    await main()
  } catch {
    console.error("操作中止。" + phase + "。请使用 status 核对当前数据库。")
    process.exitCode = 1
  }
