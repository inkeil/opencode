const ui = require("@opencode/ui")
const file = ".opencode/plugins/prism-remote.js"
const note = (key, text, color = "text-muted") => ui.text(text, { key, size: 13, color, wrap: true, lineHeight: 19 })
const key = (model) => model.provider + "/" + model.id

module.exports = function remoteModels(ctx, local) {
  const api = ctx.GetService("Server")
  const servers = ctx.GetService("Servers")
  const dialog = ctx.GetService("Dialog")
  const toast = ctx.GetService("Toast")
  const changed = ctx.CreateSignal()
  let lease
  let page

  function options(target) {
    return { server: target.key, directory: target.directory, timeout: 15 }
  }

  async function rpc(target, name, payload) {
    const result = await api.RpcAsync("prism.remote", name, payload, options(target))
    const answer = result.json?.output
    if (result.ok && answer?.ok) return answer
    if (answer?.error) throw Error(answer.error)
    if (result.status === 401 || result.status === 403) throw Error("请检查远程服务器的登录凭据。")
    if (name === "hello" && result.json?.type === "rpc.unavailable") return null
    throw Error("服务器暂时无法响应，请检查连接和插件版本。")
  }

  async function stop(owner) {
    if (lease === owner) lease = undefined
    changed.Fire()
    const token = owner.token
    // Drop local permission immediately even if the server is offline.
    await local({ action: "disable", token }).catch(() => {})
    await rpc(owner.target, "close", { token }).catch(() => {})
  }

  async function reply(owner, request) {
    const token = owner.token
    const id = request.id
    try {
      let part = await local({ action: "next", token, id, request })
      while (lease === owner) {
        await rpc(owner.target, "push", { token, id, ...part })
        if (part.done || part.error) return
        part = await local({ action: "next", token, id })
      }
    } catch {
      // A lost acknowledgement is ambiguous. Never resend a billable prompt or delta.
      await rpc(owner.target, "push", { token, id, error: "本机模型连接已中断。", done: true, chunk: "" }).catch(() => {})
    } finally {
      await local({ action: "cancel", token, id }).catch(() => {})
    }
  }

  async function poll(owner) {
    const token = owner.token
    let failures = 0
    while (lease === owner) {
      try {
        if (!servers.List().some((server) => server.key === owner.target.key)) break
        const result = await rpc(owner.target, "poll", { token })
        if (lease !== owner) return
        if ((await local({ action: "keep", token })).error) break
        if (lease !== owner) return
        if (result.request) void reply(owner, result.request)
        if (failures) {
          failures = 0
          owner.state = "active"
          changed.Fire()
        }
      } catch {
        if (lease !== owner) return
        if (++failures > 3) break
        owner.state = "retry"
        changed.Fire()
        await task.wait(2 ** (failures - 1))
      }
    }
    if (lease !== owner) return
    void stop(owner)
    toast.Info("已停止共享本机模型", "连接中断，请从服务器菜单重新授权。")
  }

  async function check(view) {
    const result = await rpc(view.target, "hello", {})
    if (result && result.version !== 1) throw Error("远端插件版本不匹配，请更新插件。")
    view.installed = !!result
  }

  async function install(view) {
    const target = view.target
    if (servers.Current() !== target.key || !api.CanWrite()) throw Error("请切回可写的远程项目。")
    const opts = options(target)
    const existing = await api.RequestAsync("GET", "/api/fs/read/" + file, undefined, opts)
    if (existing.ok) throw Error("已有同名文件，未覆盖。请检查插件或重启远端 OpenCode 后重试。")
    if (existing.status !== 404) throw Error("无法确认远端插件目录是否可写。")
    const { source } = await local({ action: "plugin" })
    if (page !== view || servers.Current() !== target.key) return
    const result = await api.RequestAsync("POST", "/api/experimental/fs/write?path=" + api.EncodeUri(file), source, opts)
    if (result.status === 415) throw Error("当前版本不支持安装项目插件，请升级客户端或由管理员预装插件。")
    if (!result.ok) throw Error("安装失败，请检查项目写入权限和远端 OpenCode 版本。")
    for (let i = 0; i < 8 && page === view; i++) {
      await task.wait(0.75)
      await check(view)
      if (view.installed) return
    }
    throw Error("已写入项目插件。请重启远端 OpenCode 后点击重新检查。")
  }

  async function enable(view) {
    if (!view.installed) await install(view)
    if (page !== view || lease || servers.Current() !== view.target.key) return
    const grant = await local({ action: "enable", selection: view.selection })
    if (grant.error) throw Error(grant.error)
    if (page !== view || lease || servers.Current() !== view.target.key) {
      await local({ action: "disable", token: grant.token })
      return
    }
    const owner = { token: grant.token, target: view.target, models: grant.models, state: "active" }
    try {
      await rpc(owner.target, "open", { token: grant.token, models: grant.models })
    } catch (err) {
      void stop(owner)
      throw err
    }
    if (page !== view || lease || servers.Current() !== view.target.key) return void stop(owner)
    lease = owner
    void poll(owner)
    changed.Fire()
    toast.Info("已启用本机模型", "在模型选择器中选择标有「来自本机」的模型。")
    dialog.Close()
  }

  async function run(view, pending, fn) {
    if (view.pending) return
    view.pending = pending
    view.error = ""
    changed.Fire()
    try {
      await fn(view)
    } catch (err) {
      view.error = err.message || "操作失败，请稍后重试。"
    } finally {
      view.pending = ""
      changed.Fire()
    }
  }

  async function load(view) {
    if (!view.target.directory) throw Error("请先在远端选择项目目录。")
    view.models = undefined
    const { models } = await local({ action: "list" })
    if (!models.length) throw Error("本机暂无可用模型，请先配置工作区或个人模型。")
    await check(view)
    view.models = models
    view.selection = view.selection.filter((id) => models.some((model) => key(model) === id))
  }

  ctx.AddDialog({
    id: "remote-models", title: "本机模型授权", size: "normal", radius: 12,
    onDismiss: () => { page = undefined },
    render: () => {
      changed.Version()
      const view = page
      if (!view) return null
      const target = lease?.target || view.target
      const rows = [
        ui.text(lease ? "已授权本机模型" : "在远程项目使用本机模型", { key: "title", size: 16, weight: "semibold", color: "text-strong" }),
        note("target", target.name + "  ·  " + (target.directory || "未选择目录"), "text-strong"),
      ]
      const actions = [ui.button({ key: "close", text: "关闭", variant: "neutral", onPress: () => dialog.Close() })]
      if (lease) {
        const owner = lease
        rows.push(note("granted", owner.models.map((m) => m.name).join("、")))
        rows.push(note("running", owner.state === "retry" ? "连接中断，正在重连…" : "可从模型列表选择「来自本机」的模型。停止授权会中断正在转发的请求。"))
        actions.push(ui.button({ key: "stop", text: "停止授权", variant: "contrast", onPress: () => {
          void stop(owner)
          dialog.Close()
        }}))
      } else if (!view.error && view.models) {
        const models = view.models
        rows.push(note("permission", "选择允许此远程项目使用的模型。其他能访问该项目的人也可调用，按原方式计费。仅授权可信服务器。"))
        const url = servers.Endpoint(target.key)?.url
        if (url?.startsWith("http://") && !/^http:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/]/.test(url))
          rows.push(note("http", "当前连接使用明文 HTTP。请在可信网络使用，建议改用 HTTPS 或 SSH。", "status-warning"))
        rows.push(ui.col({ key: "models", w: "full", gap: 8, maxH: 196, scrollY: true, role: "region", focusable: true },
          models.map((model) => ui.checkbox({
            key: key(model), text: model.name + (model.provider === "prism" ? " · 工作区" : " · 个人模型"),
            checked: view.selection.includes(key(model)), disabled: !!view.pending,
            onChange: ({ checked }) => {
              view.selection = checked ? [...view.selection, key(model)] : view.selection.filter((id) => id !== key(model))
              changed.Fire()
            },
          }))))
        if (view.installed === false) rows.push(note("install", "首次启用会在远端项目中安装 OpenCode 插件 " + file + "。停止授权后插件保留。"))
        rows.push(note("expiry", "请求经本机转发，密钥留在本机。授权会持续到停止共享或关闭本机窗口，断线后自动过期。"))
        actions.push(ui.button({
          key: "grant", text: view.installed === false ? "安装并授权" : "授权所选模型", variant: "contrast",
          disabled: !!view.pending || !view.selection.length || view.installed == null,
          onPress: () => run(view, view.installed ? "正在授权…" : "正在安装并授权…", enable),
        }))
      }
      if (view.pending) rows.push(note("pending", view.pending))
      if (view.error) {
        rows.push(note("error", view.error, "status-danger"))
        actions.push(ui.button({ key: "retry", text: "重新检查", variant: "contrast", onPress: () => run(view, "正在检查…", load) }))
      }
      rows.push(ui.row({ key: "actions", w: "full", justify: "end", gap: 8 }, actions))
      return ui.col({ key: "remote-models", w: "full", pad: 20, gap: 14 }, rows)
    },
  })
  return {
    label(target) {
      changed.Version()
      if (!lease && target.key === "local") return null
      if (lease?.state === "retry") return "本机模型重连中…"
      return lease ? "管理本机模型授权…" : "使用本机模型…"
    },
    open(target) {
      page = { target, selection: [] }
      dialog.Open("remote-models")
      if (!lease) void run(page, "正在检查远程项目…", load)
    },
  }
}
