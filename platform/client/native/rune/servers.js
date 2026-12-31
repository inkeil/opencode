const ui = require("@opencode/ui")

const trigger = "prism-server"
const phases = {
  online: "在线",
  checking: "检查中",
  offline: "无法访问",
  stopped: "已停止",
  starting: "连接中",
  auth: "需要验证",
  failed: "连接失败",
  incompatible: "版本不兼容",
}

function name(server) {
  return server.key === "local" ? "本地电脑" : server.name
}

function shorten(text, limit) {
  const chars = Array.from(text)
  return chars.length > limit ? chars.slice(0, limit - 5).join("") + "…" + chars.slice(-4).join("") : text
}

module.exports = function serverMenu(ctx, remote) {
  const servers = ctx.GetService("Servers")
  const api = ctx.GetService("Server")
  const layout = ctx.GetService("Layout")
  const commands = ctx.GetService("Commands")
  const menu = ctx.GetService("Menu")
  const toast = ctx.GetService("Toast")

  // Health is host-owned. A manual latency check is the only additional request.
  function status(server) {
    if (server.state !== "ready") return server.state
    const health = servers.Health(server.key)
    if (health?.incompatible) return "incompatible"
    if (!health || health.checking) return "checking"
    return health.healthy ? "online" : "offline"
  }

  async function measure(server) {
    const start = Date.now()
    const notice = toast.Show({ title: "正在检测 " + name(server), variant: "loading" })
    const result = await api.RequestAsync("GET", "/api/info", undefined, { server: server.key, timeout: 6 }).catch(() => null)
    const elapsed = Math.max(1, Date.now() - start)
    notice.Dismiss()
    if (result?.ok && result.json?.version) return toast.Success(name(server) + " · " + elapsed + " ms")
    if (result?.status === 401 || result?.status === 403) return toast.Info("验证失败", "请在管理服务器中更新连接信息。")
    toast.Info("未收到有效响应", name(server) + " · " + elapsed + " ms")
  }

  async function choose(current) {
    const list = servers.List()
    const items = [{ kind: "group", title: "选择服务器并新建对话" }]
    let retry = false
    for (const [i, server] of list.entries()) {
      const state = status(server)
      const enabled = state === "online" || state === "checking"
      if (!enabled) retry = true
      items.push({
        id: "open-" + i,
        title: shorten(name(server), 28),
        icon: server.key === "local" ? "monitor" : "server",
        detail: phases[state],
        checked: server.key === current.key,
        enabled,
      })
    }
    const models = remote?.label(current)
    if (models) {
      items.push({ kind: "separator" })
      items.push({ id: "models", title: models, icon: "cube" })
    }
    items.push({ kind: "separator" })
    items.push({ id: "measure", title: "检测当前连接", icon: "status" })
    if (retry) items.push({ id: "retry", title: "重新检查服务器", icon: "refresh" })
    items.push({ id: "add", title: "添加服务器…", icon: "plus" })
    items.push({ id: "manage", title: "管理服务器…", icon: "settings-gear" })
    const picked = await menu.OpenAsync({
      anchorKey: trigger, label: "切换服务器", items, side: "top", align: "end", minWidth: 222,
    })
    if (!picked || servers.Current() !== current.key) return
    if (picked === "models") {
      // Access can expire while the menu is open, including on a local tab.
      if (remote?.label(current)) remote.open(current)
      return
    }
    if (picked === "measure") return measure(current)
    if (picked === "retry" && commands.Run("server.retry")) return toast.Info("正在重新检查服务器")
    if (picked === "add" && commands.Run("server.add")) return
    if (!picked.startsWith("open-")) return layout.OpenSettings("servers")
    const target = list[Number(picked.slice(5))]
    // The native folder picker creates a draft on the chosen host only after
    // confirmation. It never carries the current session's path or input across.
    if (!servers.List().some((server) => server.key === target.key)) return toast.Info("服务器已移除")
    layout.OpenProject(target.key, "打开项目")
  }

  return (props) => {
    const current = servers.Current()
    const list = servers.List()
    const server = list.find((item) => item.key === current)
    if (!server) return null
    const info = { key: current, name: name(server), directory: props.directory }
    const local = current === "local"
    const state = status(server)
    const help = [info.name, phases[state], "切换服务器"].join(" · ")
    const icon = local ? "monitor" : "server"
    const pending = state === "checking" || state === "starting"
    const color = state === "online" ? "status-success" : pending ? "status-warning" : "status-danger"
    const button = { key: trigger, label: help, help, menuTrigger: true, onPress: () => choose(info) }
    if (layout.Narrow() || (local && list.length === 1))
      return ui.iconButton({ ...button, icon, color, variant: "ghost-muted" })
    return ui.row({
      ...button, role: "button", align: "center", gap: 5, px: 7, py: 5, radius: 6,
      hover: "surface-hover", press: "surface-press",
    }, [
      ui.icon(icon, { size: 15, color }),
      ui.text(local ? "本地" : shorten(info.name, 11), { size: 12, color: "text-chrome" }),
      ui.icon("chevron-down", { size: 12, color: "icon-base" }),
    ])
  }
}
