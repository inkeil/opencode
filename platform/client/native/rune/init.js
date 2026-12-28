const plugin = require("@opencode/plugin")
const ui = require("@opencode/ui")

module.exports = plugin.defineWindow((ctx) => {
  const dialog = ctx.GetService("Dialog")
  const http = ctx.GetService("Http")
  const system = ctx.GetService("System")
  const i18n = ctx.GetService("I18n")
  const changed = ctx.CreateSignal()
  const policyChanged = ctx.CreateSignal()
  let policy = {}
  const endpoint = "__PRISM_ENDPOINT__"
  const headers = { "x-prism": "__PRISM_KEY__" }
  async function refreshDisplay(cached = false) {
    try {
      const response = await http.FetchAsync({
        url: endpoint, method: "POST", headers, json: { action: "display", cached }, timeout: 8,
      })
      if (response.ok && response.json?.display) {
        policy = response.json.display
        policyChanged.Fire()
      }
    } catch {
      // The launcher provided a last-known snapshot; keep it when the server is unavailable.
    } finally {
      if (cached) task.defer(refreshDisplay)
      else task.delay(60, refreshDisplay)
    }
  }
  const state = { data: null, initial: null, pending: "", error: "", leaving: false }

  async function request(input) {
    if (state.pending || state.leaving) return
    if (!["status", "select", "enter", "logout"].includes(input.action)) return
    state.pending = input.action
    state.error = ""
    changed.Fire()
    try {
      const response = await http.FetchAsync({
        url: endpoint,
        method: "POST",
        headers,
        json: input,
        timeout: 60,
      })
      const result = response.json
      if (!response.ok || !result) throw Error("offline")
      if (result.error) {
        state.error = result.error
        return
      }
      if (input.action === "logout" || input.action === "enter") {
        state.initial = null
        state.data = null
        state.leaving = true
        dialog.Close()
        return
      }
      if (!result.data) {
        state.error = "当前登录已失效，请返回登录页重新登录。"
        state.data = null
        return
      }
      state.data = result.data
      if (!state.initial) {
        // Selection changes the next launch. The current server stays on its original model.
        state.initial = { space: state.data.active?.id, model: state.data.model }
      }
    } catch {
      state.error = "无法连接棱镜客户端，请重试。若仍无法连接，请重新启动客户端。"
    } finally {
      if (input.action === "status" && state.error) state.data = null
      state.pending = ""
      changed.Fire()
    }
  }

  const label = (text) => ui.text(text, { size: 12, weight: "medium", color: "text-chrome" })
  const note = (text) => ui.text(text, { size: 12, lineHeight: 18, color: "text-muted", wrap: true })
  const warning = (text) =>
    ui.text(text, { role: "status", color: "status-danger", size: 12, lineHeight: 18, wrap: true })
  const group = (name, control) => ui.col({ w: "full", gap: 6 }, [label(name), control])

  function unavailable(busy) {
    if (state.leaving) return [note("请关闭当前窗口以完成切换。")]
    if (busy) return [note(state.pending === "logout" ? "正在退出登录…" : "正在读取工作区和用量…")]
    return [
      warning(state.error || "未获取到工作区信息，请重试或返回登录页。"),
      note("退出登录会关闭当前窗口，请先保存工作。"),
      ui.row({ w: "full", align: "center", gap: 8 }, [
        ui.button({
          key: "logout", text: "退出并返回登录页", variant: "neutral",
          onPress: () => request({ action: "logout" }),
        }),
        ui.spacer(),
        ui.button({
          key: "retry", text: "重试", variant: "contrast",
          onPress: () => request({ action: "status" }),
        }),
      ]),
    ]
  }

  function usage(info) {
    const line = (name, value) =>
      ui.row({ w: "full", align: "center", gap: 8 }, [
        note(name),
        ui.spacer(),
        ui.text(value, { size: 12, color: "text-strong", tabular: true }),
      ])
    const budget = (spent, limit) =>
      limit ? "剩余 " + i18n.Number(Math.max(0, limit - spent)) + " / " + i18n.Number(limit) + " 点"
        : "已用 " + i18n.Number(spent) + " 点 · 不限额"
    const plan = info.plan || "未开通套餐"
    const remaining = Math.max(0, info.quota - info.used)
    return ui.col({ w: "full", pad: 14, radius: 8, fill: "bg-weak", gap: 9 }, [
      ui.row({ w: "full", align: "center", gap: 10 }, [
        ui.text(plan, { weight: "semibold", grow: 1, shrink: true, truncate: true, minW: 0 }),
        ui.text("余额 " + i18n.Number(info.balance) + " 点", { weight: "semibold", tabular: true }),
      ]),
      line(info.expires ? i18n.Date(info.expires, "monthDayYear") + " 到期" : "套餐余量",
        "剩余 " + i18n.Number(remaining) + " / " + i18n.Number(info.quota) + " 次"),
      ui.progressBar({ label: "套餐剩余次数", w: "full", height: 4, value: remaining, max: Math.max(1, info.quota) }),
      line("工作区月预算", budget(info.spent, info.budget)),
      line("个人月预算", budget(info.mine, info.personal)),
    ])
  }

  function workspace(data, busy) {
    const select = (key, name, value, options, placeholder, onChange) =>
      group(name, ui.select({
        key,
        label: name,
        w: "full",
        value,
        options,
        placeholder,
        disabled: busy || !options.length,
        onChange: (event) => {
          if (event.value && event.value !== value) return onChange(event.value)
        },
      }))
    const active = data.active
    const model = data.model
    const info = data.info
    const items = [
      ui.text(data.email, { size: 13, color: "text-muted", truncate: true, w: "full" }),
      select("space", "工作区", active ? String(active.id) : "",
        data.spaces.map((s) => ({ value: String(s.id), label: s.name + " · " + s.role })),
        "暂无工作区", (id) => request({ action: "select", space: Number(id), model: "" })),
    ]
    if (active) {
      items.push(select("model", "模型", model || "",
        data.models.map((m) => ({ value: m.name, label: m.name + " · " + m.price + " 点 / 次" })),
        "暂无授权模型", (name) => request({ action: "select", space: active.id, model: name })))
      const profile = data.models.find((m) => m.name === model)?.profile
      if (profile) {
        const details = ["上下文 " + i18n.Number(profile.context), "最大输出 " + i18n.Number(profile.output)]
        if (profile.tools) details.push("工具")
        if (profile.reasoning) details.push("推理")
        if (profile.input.includes("image")) details.push("图片")
        items.push(note(details.join(" · ")))
      }
    }
    if (info) items.push(usage(info))
    const expired = info && info.expires <= system.Now()
    if (state.error) items.push(warning(state.error))
    else if (!active) items.push(note("请联系管理员将你加入工作区。"))
    else if (expired) items.push(warning("套餐未开通或已过期，请联系管理员。"))
    else if (!model) items.push(note("请联系管理员为当前工作区授权模型。"))
    const switched = !active || active.id !== state.initial.space || model !== state.initial.model
    items.push(note("模型列表和能力会在任务空闲时自动同步。切换工作区或默认模型会重启窗口，请先保存工作。"))
    const actions = [
      ui.button({
        key: "logout", text: "退出登录", variant: "ghost-muted", disabled: busy,
        loading: state.pending === "logout", onPress: () => request({ action: "logout" }),
      }),
      ui.spacer(),
    ]
    if (!switched) {
      actions.push(ui.button({ key: "close", text: "完成", variant: "neutral", onPress: () => dialog.Close() }))
    } else {
      actions.push(ui.button({
        key: "enter",
        text: "切换并重启",
        variant: "contrast",
        disabled: busy || !active || !model || !info || expired,
        loading: state.pending === "enter",
        onPress: () => request({ action: "enter", email: data.email, space: active.id, model }),
      }))
    }
    items.push(ui.row({ w: "full", align: "center", gap: 8 }, actions))
    return items
  }

  ctx.AddDialog({
    id: "account",
    title: "棱镜工作区",
    size: "normal",
    radius: 12,
    render: () => {
      policyChanged.Version()
      const busy = !!state.pending
      const header = [
        ui.icon("cube", { size: 18, color: "accent" }),
        ui.text(policy.name || "棱镜工作区", { size: 16, weight: "semibold", color: "text-strong", truncate: true, shrink: true, minW: 0 }),
      ]
      header.push(ui.spacer())
      if (state.data) {
        header.push(ui.iconButton({
          icon: "refresh", label: "刷新模型与用量", help: "刷新模型与用量", disabled: busy,
          onPress: () => request({ action: "status" }),
        }))
      }
      return ui.col({ key: "prism", w: "full", pad: 20, gap: 16 }, [
        ui.row({ w: "full", align: "center", gap: 8 }, header),
        ...(policy.subtitle ? [note(policy.subtitle)] : []),
        ...(policy.announcement ? [ui.text(policy.announcement, { size: 12, color: "text-muted", wrap: true })] : []),
        ...(state.data ? workspace(state.data, busy) : unavailable(busy)),
      ])
    },
  })
  function openAccount() {
    dialog.Open("account")
    return request({ action: "status" })
  }

  ctx.AddCommand({
    id: "account",
    title: "棱镜 · 工作区与用量",
    description: "切换工作区与模型、查看余额和套餐用量、退出登录",
    order: 561,
    slash: { name: "prism" },
    run: openAccount,
  })
  require("./layout.js")(ctx, openAccount, () => {
    changed.Version()
    return state.data?.spaces.find((space) => space.id === state.initial?.space)?.name
  }, () => {
    policyChanged.Version()
    return policy
  })
  task.defer(() => refreshDisplay(true))
  task.defer(() => request({ action: "status" }))
})
