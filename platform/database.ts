import { createDecipheriv } from "node:crypto"
import { SQL } from "bun"
import { Database } from "bun:sqlite"
import { AsyncLocalStorage } from "node:async_hooks"
import { existsSync, readFileSync, writeFileSync, renameSync } from "node:fs"
import { resolve } from "node:path"
import { legacyColumns, schema } from "./schema"

export type Settings = { engine: "sqlite" | "postgres"; schema: string }
export type Param = string | number | null
type Row = Record<string, Param>
type Result = { changes: number; lastInsertRowid: number }
type Query = {
  rows<T = Record<string, string | number>>(sql: string, ...args: Param[]): Promise<T[]>
  run(sql: string, ...args: Param[]): Promise<Result>
}

export const path = Bun.env.PLATFORM_DB === ":memory:" ? ":memory:" : resolve(Bun.env.PLATFORM_DB || "platform.sqlite")
export const marker = path + ".engine"

export function remember(config: Settings) {
  if (path === ":memory:") return
  if (!existsSync(marker)) {
    const temp = marker + ".initial-" + crypto.randomUUID()
    writeFileSync(temp, JSON.stringify(config), { mode: 0o600, flag: "wx" })
    renameSync(temp, marker)
  }
  // A missing selector after a previous switch must not silently reopen stale SQLite.
  if (!existsSync(marker + ".required")) writeFileSync(marker + ".required", "1", { mode: 0o600, flag: "wx" })
}

export function settings(): Settings {
  const mode = Bun.env.PLATFORM_DATABASE
  if (mode && mode !== "postgres" && mode !== "sqlite") throw Error("PLATFORM_DATABASE 只能为 sqlite 或 postgres")
  if (!existsSync(marker)) {
    if (existsSync(marker + ".required")) throw Error("请先恢复数据库选择文件")
    if (mode === "postgres" && existsSync(path)) throw Error("当前有 SQLite 数据，请使用迁移命令切换数据库")
    return { engine: mode === "postgres" ? "postgres" : "sqlite", schema: "prism" }
  }
  const config = JSON.parse(readFileSync(marker, "utf8"))
  if (
    !["sqlite", "postgres"].includes(config?.engine) ||
    typeof config.schema !== "string" ||
    !/^prism(_[a-f0-9]{24})?$/.test(config.schema)
  )
    throw Error("数据库选择文件无效")
  if (mode && mode !== config.engine) throw Error("数据库环境变量与已选择的数据库冲突")
  if (config.engine === "sqlite" && !existsSync(path)) throw Error("已选择的 SQLite 数据库文件缺失")
  return { engine: config.engine, schema: config.schema }
}

function url() {
  const file = Bun.env.PLATFORM_POSTGRES_URL_FILE
  const raw = (file ? readFileSync(file, "utf8") : Bun.env.PLATFORM_POSTGRES_URL)?.trim()
  if (!raw || !/^postgres(ql)?:\/\//.test(raw) || !URL.parse(raw)?.hostname || new URL(raw).pathname.length < 2)
    throw Error("请提供 PostgreSQL 连接串及库名")
  return raw
}

// PostgreSQL int8 and SQLite INTEGER are both converted at the same boundary.
// Do not coerce text columns such as numeric model names or external references.
function numbers<T>(rows: Row[]) {
  for (const row of rows) {
    for (const [key, value] of Object.entries(row)) {
      if (typeof value !== "bigint" && typeof value !== "number") continue
      const n = Number(value)
      if (!Number.isSafeInteger(n)) throw Error("数据库中的整数超出安全范围")
      row[key] = n
    }
  }
  return rows as T[]
}

function postgres(sql: SQL): Query {
  // Only application-owned SQL uses '?' placeholders. Values stay bound parameters.
  function execute(text: string, args: Param[]) {
    let i = 0
    const statement = text.replace(/\?/g, () => "$" + ++i)
    if (i !== args.length) throw Error("SQL 参数数量不符")
    return sql.unsafe<Row[] & { count: number }>(statement, args)
  }
  return {
    async rows<T>(text: string, ...args: Param[]) {
      return numbers<T>(await execute(text, args))
    },
    async run(text, ...args) {
      const id = /^\s*insert\s+into\s+(spaces|ledger|client_passes)\s*\(/i.test(text)
      const result = await execute(text + (id ? " returning id" : ""), args)
      return { changes: result.count || 0, lastInsertRowid: id ? Number(result[0]?.id || 0) : 0 }
    },
  }
}

function sqlite(db: Database): Query {
  return {
    async rows<T>(sql: string, ...args: Param[]) {
      return numbers<T>(db.query<Row, Param[]>(sql).all(...args))
    },
    async run(sql, ...args) {
      const result = db.query(sql).run(...args)
      return { changes: result.changes, lastInsertRowid: Number(result.lastInsertRowid) }
    },
  }
}

export function open(config: Settings, file = path, create = true) {
  const pg = config.engine === "postgres"
  if (!/^prism(_[a-f0-9]{24})?$/.test(config.schema)) throw Error("数据库命名空间无效")
  const remote = pg ? new SQL(url(), { bigint: true, max: 8, connectionTimeout: 10, idleTimeout: 30 }) : undefined
  const local = pg
    ? undefined
    : new Database(file, {
        ...(create ? { create: true, readwrite: true } : { readonly: true }),
        strict: true,
        safeIntegers: true,
      })
  local?.exec("pragma busy_timeout=5000;pragma foreign_keys=on;pragma trusted_schema=off;")
  const context = new AsyncLocalStorage<Query>()
  let queue = Promise.resolve()
  function transaction<T>(work: () => Promise<T>, readOnly = false): Promise<T> {
    if (context.getStore()) return work()
    if (remote) {
      return remote.begin(async (sql) => {
        const q = postgres(sql)
        if (readOnly) await q.run("set transaction isolation level repeatable read read only")
        // All decisions that can change a budget, session, grant or balance share
        // this transaction lock. Inference and password hashing run outside it.
        if (!readOnly) await q.rows("select pg_advisory_xact_lock(hashtext(?)::bigint)", config.schema)
        await q.run("set local search_path to " + config.schema)
        return context.run(q, work)
      }) as Promise<T>
    }
    // Async callbacks must never interleave on a single SQLite connection.
    const result = queue.then(async () => {
      const db = local!
      db.exec(readOnly || !create ? "begin" : "begin immediate")
      try {
        const value = await context.run(sqlite(db), work)
        db.exec("commit")
        return value
      } catch (error) {
        if (db.inTransaction) db.exec("rollback")
        throw error
      }
    })
    queue = result.then(
      () => {},
      () => {},
    )
    return result
  }
  function rows<T = Record<string, string | number>>(sql: string, ...args: Param[]): Promise<T[]> {
    const q = context.getStore()
    if (q) return q.rows<T>(sql, ...args)
    return transaction(() => rows<T>(sql, ...args), true)
  }
  function run(sql: string, ...args: Param[]): Promise<Result> {
    const q = context.getStore()
    if (q) return q.run(sql, ...args)
    return transaction(() => run(sql, ...args))
  }
  async function initialize(fresh = false) {
    if (!fresh) local?.exec("pragma journal_mode=wal")
    await transaction(async () => {
      if (pg) {
        if (fresh) await run("create schema " + config.schema)
        else if (config.schema === "prism") await run("create schema if not exists prism")
        else if (!(await rows("select 1 from users where root=1 limit 1")).length) throw Error("迁移库不可用")
      }
      for (const statement of schema(pg)) await run(statement)
      for (const [table, col, type] of legacyColumns) {
        if (pg) {
          await run("alter table " + table + " add column if not exists " + col + " " + type.replace("integer", "bigint"))
        } else if (!(await rows("select 1 from pragma_table_info(?) where name=?", table, col)).length) {
          await run("alter table " + table + " add column " + col + " " + type)
        }
      }
    })
  }
  async function close() {
    await queue
    local?.close()
    await remote?.close()
  }
  return { transaction, rows, run, initialize, close, config, local }
}

export type Backend = ReturnType<typeof open>

let guard: Database | undefined
// The OS releases this lock even on a crash. A switch and a running process
// must never write to different databases for the same installation.
export function acquire() {
  if (path === ":memory:") return
  guard = new Database(path + ".lock", { create: true })
  guard.exec("pragma busy_timeout=0; begin immediate")
  process.on("exit", () => guard?.close())
}

export async function verifyCredentials(db: Backend) {
  const entries = await db.rows<{ name: string; url: string; sealed: string }>(
    "select name,url,sealed from provider_credentials",
  )
  // Read-only backups can predate external sign-in.
  const login =
    db.config.engine === "sqlite"
      ? "select 1 from sqlite_master where type='table' and name='login_providers'"
      : "select 1 from information_schema.tables where table_schema=current_schema() and table_name='login_providers'"
  if ((await db.rows(login)).length)
    entries.push(
      ...(await db.rows<(typeof entries)[number]>(
        "select 'oauth:' || id as name, config as url, sealed from login_providers",
      )),
    )
  if (!entries.length) return
  const key =
    Bun.env.PLATFORM_MASTER_KEY || readFileSync(Bun.env.PLATFORM_MASTER_KEY_FILE || path + ".key", "utf8").trim()
  if (!/^[0-9a-f]{64}$/i.test(key)) throw Error("主密钥格式不正确")
  for (const row of entries) {
    const bytes = Buffer.from(row.sealed, "base64")
    const decipher = createDecipheriv("aes-256-gcm", Buffer.from(key, "hex"), bytes.subarray(0, 12))
    decipher.setAAD(Buffer.from(JSON.stringify([row.name, row.url])))
    decipher.setAuthTag(bytes.subarray(12, 28))
    decipher.update(bytes.subarray(28)).fill(0)
    decipher.final().fill(0)
  }
}
