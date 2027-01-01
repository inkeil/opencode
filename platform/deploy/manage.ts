// Only run in the ephemeral, attached tools container. Never use this as a server entrypoint.
import { randomBytes } from "node:crypto"
import { chmodSync, copyFileSync, constants, existsSync, linkSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { acquire, open, path, settings } from "../database"

process.umask(0o077)
const data = dirname(path)
const master = Bun.env.PLATFORM_MASTER_KEY_FILE || path + ".key"
const url = Bun.env.PLATFORM_POSTGRES_URL_FILE || "/run/prism/postgres.url"
const passwordFile = join(dirname(url), "postgres.password")
let failure = "无法读取数据库选择文件，请恢复完整数据卷"

function createSecret(file: string, value: string) {
  const temp = file + "." + crypto.randomUUID()
  writeFileSync(temp, value, { mode: 0o600, flag: "wx" })
  try {
    linkSync(temp, file)
  } finally {
    unlinkSync(temp)
  }
}

function preparePostgres() {
  const active = settings().engine === "postgres"
  failure = "PostgreSQL 凭据不完整，请恢复原 pg_config 卷，勿重置数据库密码"
  if (!existsSync(passwordFile)) {
    if (active || existsSync(url)) throw Error()
    createSecret(passwordFile, randomBytes(32).toString("hex"))
  }
  const password = readFileSync(passwordFile, "utf8").trim()
  if (!/^[a-f0-9]{64}$/.test(password)) throw Error()
  const expected = "postgresql://prism:" + password + "@postgres:5432/prism"
  if (!existsSync(url)) createSecret(url, expected)
  if (readFileSync(url, "utf8").trim() !== expected) throw Error()
}

function verifyMaster() {
  failure = "缺少配套供应商主密钥或格式错误，请恢复原密钥"
  if (!/^[a-f0-9]{64}$/i.test(readFileSync(master, "utf8").trim())) throw Error()
}

async function initialize() {
  const current = settings()
  if (current.engine === "postgres" || existsSync(path)) {
    verifyMaster()
    return
  }
  failure = "发现不完整的数据卷，请先恢复配套数据库及密钥"
  acquire()
  if ([path, path + "-wal", path + "-shm", path + "-journal", master].some((file) => existsSync(file))) throw Error()
  failure = "初始化失败，请检查数据卷权限和空间。已有数据不会被覆盖"
  const stage = path + ".initial-" + crypto.randomUUID()
  const db = open(current, stage)
  const email = "admin@smarthuanghuai.local"
  const password = randomBytes(24).toString("base64url")
  try {
    try {
      await db.initialize(true)
      await db.run("insert into users(email,password,root) values(?,?,1)", email, await Bun.password.hash(password))
    } finally {
      await db.close()
    }
    createSecret(master, randomBytes(32).toString("hex"))
    linkSync(stage, path)
  } finally {
    if (existsSync(stage)) unlinkSync(stage)
  }
  console.log("首次管理员信息，仅此次显示。请立即保存并在登录后修改密码。")
  console.log("邮箱  " + email)
  console.log("密码  " + password)
}

async function backup() {
  verifyMaster()
  failure = "备份失败，请核对数据库、主密钥和可用空间"
  const parent = join(data, "backups")
  mkdirSync(parent, { recursive: true, mode: 0o700 })
  const id = "prism-" + new Date().toISOString().replace(/[-:.]/g, "") + "-" + randomBytes(4).toString("hex")
  const draft = join(parent, "." + id)
  mkdirSync(draft, { mode: 0o700 })
  const file = join(draft, "platform.sqlite")
  const result = Bun.spawn([process.execPath, "--no-env-file", "migrate.ts", "backup", file], {
    stdin: "ignore",
    stdout: "ignore",
    stderr: "inherit",
  })
  if ((await result.exited) !== 0) throw Error()
  copyFileSync(master, file + ".key", constants.COPYFILE_EXCL)
  chmodSync(file + ".key", 0o600)
  renameSync(draft, join(parent, id))
  console.log(id)
}

try {
  switch (Bun.argv[2]) {
    case "init":
      await initialize()
      break
    case "pg-init":
      preparePostgres()
      break
    case "status":
      console.log(settings().engine)
      break
    case "backup":
      await backup()
      break
    default:
      failure = "可用命令为 init、pg-init、status 和 backup"
      throw Error()
  }
} catch {
  console.error(failure)
  process.exitCode = 1
}
