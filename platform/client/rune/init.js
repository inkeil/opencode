const plugin = require("@opencode/plugin")
module.exports = plugin.defineWindow((ctx) => {
  const system = ctx.GetService("System")
  ctx.AddCommand({
    id: "account",
    title: "棱镜 · 工作区与用量",
    description: "查看余额、套餐、模型及个人月预算",
    order: 561,
    slash: { name: "prism" },
    run: () => system.OpenExternal("__PRISM_WINDOW__"),
  })
})
