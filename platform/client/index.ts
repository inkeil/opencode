import { createInterface } from "node:readline/promises"
import { Writable } from "node:stream"
import { ClientError, current, login, logout, origin, summary, type Summary } from "./account"
import { connect } from "./opencode"

function display(data: Summary) {
  console.log(data.email, "·", origin)
  for (const space of data.spaces)
    console.log(space.id === data.active?.id ? "●" : "○", space.id, space.name, space.role)
  const x = data.info
  if (!x) return console.log("暂未加入工作区")
  console.log(
    "余额",
    x.balance,
    "点 ·",
    x.plan || "未开通",
    x.expires ? new Date(x.expires).toLocaleString("zh-CN") + " 到期" : "",
    x.expires <= Date.now() ? "（不可用）" : "",
  )
  console.log(
    "套餐次数",
    x.used,
    "/",
    x.quota,
    "· 工作区月用量",
    x.spent,
    "/",
    x.budget || "不限",
    "· 个人月用量",
    x.mine,
    "/",
    x.personal || "不限",
    "点 ·",
    x.tokens,
    "tokens",
  )
  console.log(
    "可用模型",
    data.models.map((x) => (data.model === x.name ? "*" : "") + x.name + " (" + x.price + " 点/次)").join("  ") || "无",
  )
}
async function password() {
  if (!process.stdin.isTTY) return (await Bun.stdin.text()).replace(/\r?\n$/, "")
  const rl = createInterface({
    input: process.stdin,
    output: new Writable({
      write(_data, _encoding, done) {
        done()
      },
    }),
    terminal: true,
  })
  process.stderr.write("密码（输入隐藏） ")
  try {
    return await rl.question("")
  } finally {
    rl.close()
    console.error()
  }
}
async function main() {
  const [command, ...args] = Bun.argv.slice(2)
  if (command === "desktop") {
    const { desktop } = await import("./desktop")
    return desktop()
  }
  if (command === "login" && args[0]) {
    console.error("登录", origin)
    return display(await login(args[0], await password()))
  }
  if (command === "logout") {
    await logout()
    return console.log("已退出")
  }
  if (command === "status") return display(await summary())
  if (command === "use" && args[0]) {
    const account = current()
    return display(await summary(account, Number(args[0]), args[1] || "", true))
  }
  if (command === "tui" || (command === "run" && args.length)) {
    const account = current()
    const data = await summary(account)
    if (account.space !== data.active?.id || account.model !== data.model)
      throw new ClientError("授权已变化，请先运行 status 确认工作区和模型")
    const service = await connect(account, data)
    try {
      process.exitCode = await service.interactive(command === "run" ? args : [])
    } finally {
      await service.close()
    }
    return
  }
  console.log("棱镜 · OpenCode v2\nlogin 邮箱 | status | use 工作区ID [模型] | run 提问 | tui | desktop | logout")
}
main().catch((err) => {
  console.error(err instanceof ClientError ? err.message : "客户端启动失败，请检查可执行文件和本地权限")
  process.exitCode = 1
})
