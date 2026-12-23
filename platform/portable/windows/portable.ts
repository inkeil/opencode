import { Database } from "bun:sqlite"
import { createDecipheriv, randomBytes } from "node:crypto"
import { constants, copyFileSync, existsSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

function stop(message: string): never {
  console.error(message)
  process.exit(1)
}

const file = Bun.env.PLATFORM_DB!
const key = Bun.env.PLATFORM_MASTER_KEY_FILE!
const backup = Bun.env.PRISM_BACKUP
if (!file || !key || key !== file + ".key" || Bun.env.PLATFORM_ORIGIN !== `http://127.0.0.1:${Bun.env.PORT}`)
  stop("请通过 Start.cmd 或 Backup.cmd 运行。")

const existing = existsSync(file)
if (existing !== existsSync(key) || (!existing && ["-wal", "-shm", "-journal"].some((s) => existsSync(file + s))))
  stop("数据不完整。请从同一次备份恢复 platform.sqlite 和 platform.sqlite.key，未创建或重置账号。")

if (existing) {
  try {
    const hex = readFileSync(key, "utf8").trim()
    if (!/^[a-f0-9]{64}$/i.test(hex)) stop("主密钥格式错误，请恢复配套密钥。")
    const db = new Database(file, { readonly: true })
    try {
      if (!db.query("select 1 from users where root=1 limit 1").get())
        stop("现有数据库缺少管理员，请恢复完整备份。")
      // provider.ts imports the writable store. Authenticate its envelopes before migrations run.
      if (db.query("select 1 from sqlite_master where type='table' and name='provider_credentials'").get()) {
        const entries = db.query<{ name: string; url: string; sealed: string }, []>(
          "select name,url,sealed from provider_credentials",
        )
        try {
          for (const row of entries.all()) {
            const bytes = Buffer.from(row.sealed, "base64")
            const decoder = createDecipheriv("aes-256-gcm", Buffer.from(hex, "hex"), bytes.subarray(0, 12))
            decoder.setAAD(Buffer.from(JSON.stringify([row.name, row.url])))
            decoder.setAuthTag(bytes.subarray(12, 28))
            decoder.update(bytes.subarray(28)).fill(0)
            decoder.final().fill(0)
          }
        } catch {
          stop("供应商凭据与主密钥不匹配或已损坏。请恢复同一次备份的数据库和密钥。")
        }
      }
      if (backup) {
        const snapshot = join(backup, "platform.sqlite")
        // A SQLite snapshot includes committed WAL pages without copying live lock files.
        db.query("vacuum into ?").run(snapshot)
        const check = new Database(snapshot, { readonly: true })
        try {
          if (check.query("pragma quick_check").values()[0]?.[0] !== "ok") stop("备份数据库校验失败。")
        } finally {
          check.close()
        }
        copyFileSync(key, snapshot + ".key", constants.COPYFILE_EXCL)
      }
    } finally {
      db.close()
    }
  } catch {
    stop("无法读取或备份数据库及密钥。请检查文件、权限和剩余空间。")
  }
} else {
  if (backup) stop("没有可备份的数据，请先初始化服务。")
  writeFileSync(key, randomBytes(32).toString("hex"), { flag: "wx" })
  Bun.env.ADMIN_EMAIL = "admin@prism.local"
  Bun.env.ADMIN_PASSWORD = randomBytes(24).toString("base64url")
  console.log("\n首次管理员信息，请复制保存，关闭后不再显示。")
  console.log("Email:    " + Bun.env.ADMIN_EMAIL)
  console.log("Password: " + Bun.env.ADMIN_PASSWORD + "\n")
}

if (!backup) {
  try {
    await import("../app/server.ts")
  } finally {
    delete Bun.env.ADMIN_EMAIL
    delete Bun.env.ADMIN_PASSWORD
  }
  if (!Bun.env.PRISM_NO_BROWSER) {
    try {
      Bun.spawn([join(Bun.env.SystemRoot!, "explorer.exe"), Bun.env.PLATFORM_ORIGIN!], {
        stdin: "ignore", stdout: "ignore", stderr: "ignore", windowsHide: true,
      }).unref()
    } catch {
      console.log("请在浏览器中打开上方地址。")
    }
  }
}
