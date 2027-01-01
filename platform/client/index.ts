import { ClientError, current, defaultBrand, login, logout, origin, requireModel, summary, type Summary } from "./account"
import { authorize } from "./oauth"
import { connect } from "./opencode"

function display(data: Summary) {
  const internal = data.billingMode === "internal"
  console.log(data.email, "·", origin, "·", internal ? "内部使用" : "商业计费")
  for (const space of data.spaces)
    console.log(space.id === data.active?.id ? "●" : "○", space.id, space.name, space.role)
  const x = data.info
  if (!x) return console.log("暂未加入工作区")
  if (!internal)
    console.log(
      "余额", x.balance, "点 ·", x.plan || "未开通",
      x.expires ? new Date(x.expires).toLocaleString("zh-CN") + " 到期" : "",
      x.expires <= Date.now() ? "（不可用）" : "",
      "· 套餐次数", x.used, "/", x.quota,
    )
  console.log("工作区月预算", x.spent, "/", x.budget || "不限", "点 · 个人月预算", x.mine, "/", x.personal || "不限", "点")
  console.log(
    "个人本月", x.tokens, "Token",
    x.calls === undefined ? "" : `· ${x.calls} 次调用`,
    x.cost === undefined ? "" : `· 预估成本 ${x.cost} 点`,
  )
  console.log(
    "可用模型",
    data.models.map((m) => `${data.model === m.name ? "*" : ""}${m.name} (${internal ? "预估 " : ""}${m.price} 点/次)`).join("  ") || "无",
  )
}
async function main() {
  const [command, ...args] = Bun.argv.slice(2)
  if (command === "desktop") {
    const { desktop } = await import("./desktop")
    return desktop()
  }
  if (command === "login") {
    const flow = authorize(origin)
    console.error("请在 5 分钟内使用本机浏览器打开链接并授权，按 Ctrl+C 取消。请勿分享链接。\n" + flow.url)
    process.once("SIGINT", flow.cancel)
    const account = await flow.result.finally(() => process.off("SIGINT", flow.cancel))
    return display(await login(account))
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
    if (account.space !== data.active?.id || account.model !== data.model) {
      requireModel(data)
      throw new ClientError("授权已变化，请先运行 status 确认工作区和模型")
    }
    const service = await connect(account, data)
    try {
      process.exitCode = await service.interactive(command === "run" ? args : [])
    } finally {
      await service.close()
    }
    return
  }
  console.log(defaultBrand.name + " · 工作区命令行\nlogin | status | use 工作区ID [模型] | run 提问 | tui | desktop | logout")
}
main().catch((err) => {
  console.error(err instanceof ClientError ? err.message : "客户端启动失败，请检查可执行文件和本地权限")
  process.exitCode = 1
})
