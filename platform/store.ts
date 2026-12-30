import { randomBytes } from "node:crypto"
import { acquire, open, settings, verifyCredentials, remember } from "./database"

process.umask(0o077)
async function connect() {
  try {
    acquire()
    const target = settings()
    const db = open(target)
    await db.initialize()
    await verifyCredentials(db)
    remember(target)
    return db
  } catch {
    throw Error("数据库不可用，请检查服务是否已在运行、数据库选择、连接权限及配套主密钥")
  }
}
const backend = await connect()
export const { rows, run, transaction } = backend
export const dialect = backend.config.engine

export function fail(status: number, message: string, code?: string): never {
  throw new Response(JSON.stringify({ error: { message, type: "platform_error", code } }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  })
}
export function secret() {
  return randomBytes(32).toString("hex")
}
export function hash(s: string) {
  return new Bun.CryptoHasher("sha256").update(s).digest("hex")
}
export async function log(space: number, email: string, action: string, target: string) {
  await run(
    "insert into audit(space,email,action,target,time) values(?,?,?,?,?)",
    space,
    email,
    action,
    target,
    Date.now(),
  )
}
export function month(time = Date.now()) {
  const now = new Date(time)
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)
}
export const outcomes = [
  "完成", "内容过滤", "长度限制", "上游限流", "上游鉴权失败", "上游额度不足", "模型不可用", "请求参数错误",
  "上下文过长", "超时", "已取消", "连接失败", "响应中断", "缺少用量", "响应异常", "上游服务异常", "预占过期",
] as const
export type Outcome = (typeof outcomes)[number]

export async function finish(id: number, tokens?: number, outcome: Outcome = tokens === undefined ? "响应异常" : "完成") {
  await transaction(async () => {
    const hold = (
      await rows<{ space: number; amount: number; mode: string }>("select space,amount,mode from ledger where id=? and state='预占'", id)
    )[0]
    if (!hold) return
    // A switch while a request is running must never refund an internal call or lose a paid refund.
    if (tokens === undefined && hold.mode === "commercial")
      await run("update spaces set balance=balance-?,used=used-1 where id=?", hold.amount, hold.space)
    await run(
      "update ledger set state=?,tokens=?,closed=?,outcome=? where id=?",
      tokens === undefined ? "已释放" : "已结算",
      tokens ?? 0,
      Date.now(),
      outcome,
      id,
    )
  })
}
// Only recover after the hard upstream deadline, including across process restarts.
async function recover() {
  const holds = await rows<{ id: number }>("select id from ledger where state='预占' and time<?", Date.now() - 240000)
  for (const hold of holds) await finish(hold.id, undefined, "预占过期")
  await run("delete from sessions where expires<=?", Date.now())
}
await recover()
setInterval(() => recover().catch(() => console.error("清理过期会话或预占失败，稍后重试")), 60000).unref()
