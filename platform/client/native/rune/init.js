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

  async function call(input) {
    const response = await http.FetchAsync({ url: endpoint, method: "POST", headers, json: input, timeout: 60 })
    if (!response.ok || !response.json) throw Error("offline")
    return response.json
  }

  async function request(input) {
    if (state.pending || state.leaving) return
    if (!["status", "select", "enter", "logout"].includes(input.action)) return
    state.pending = input.action
    state.error = ""
    changed.Fire()
    try {
      const result = await call(input)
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
      state.error = "无法连接客户端，请重试或重新启动客户端。"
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

  function usage(info, internal) {
    const line = (name, value) =>
      ui.row({ w: "full", align: "center", gap: 8 }, [
        note(name),
        ui.spacer(),
        ui.text(value, { size: 12, color: "text-strong", tabular: true }),
      ])
    const budget = (spent, limit) =>
      limit ? "剩余 " + i18n.Number(Math.max(0, limit - spent)) + " / " + i18n.Number(limit) + " 点"
        : "已用 " + i18n.Number(spent) + " 点 · 不限额"
    const lines = [
      ui.row({ w: "full", align: "center", gap: 10 }, [
        ui.text(internal ? "内部使用" : "商业计费 · " + (info.plan || "未开通套餐"),
          { weight: "semibold", grow: 1, shrink: true, truncate: true, minW: 0 }),
        ui.text(internal ? "UTC 自然月" : "余额 " + i18n.Number(info.balance) + " 点", { weight: "semibold", tabular: true }),
      ]),
    ]
    if (!internal) {
      const remaining = Math.max(0, info.quota - info.used)
      lines.push(line(info.expires ? i18n.Date(info.expires, "monthDayYear") + " 到期" : "套餐余量",
        "剩余 " + i18n.Number(remaining) + " / " + i18n.Number(info.quota) + " 次"),
        ui.progressBar({ label: "套餐剩余次数", w: "full", height: 4, value: remaining, max: Math.max(1, info.quota) }))
    }
    const calls = info.calls == null ? "" : i18n.Number(info.calls) + " 次调用 · "
    lines.push(line("个人本月用量", calls + i18n.Number(info.tokens) + " Token"))
    if (info.cost != null) lines.push(line("个人本月预估成本", i18n.Number(info.cost) + " 点"))
    lines.push(
      line("工作区月预算", budget(info.spent, info.budget)),
      line("个人月预算", budget(info.mine, info.personal)),
    )
    return ui.col({ w: "full", pad: 14, radius: 8, fill: "bg-weak", gap: 9 }, lines)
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
    const internal = data.billingMode === "internal"
    const items = [
      ui.text(data.email, { size: 13, color: "text-muted", truncate: true, w: "full" }),
      select("space", "工作区", active ? String(active.id) : "",
        data.spaces.map((s) => ({ value: String(s.id), label: s.name + " · " + s.role })),
        "暂无工作区", (id) => request({ action: "select", space: Number(id), model: "" })),
    ]
    if (active) {
      items.push(select("model", "模型", model || "",
        data.models.map((m) => ({ value: m.name, label: m.name + (internal ? " · 预估 " : " · ") + m.price + " 点 / 次" })),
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
    if (info) items.push(usage(info, internal))
    const expired = !internal && info && info.expires <= system.Now()
    if (state.error) items.push(warning(state.error))
    else if (!active) items.push(note("请联系管理员将你加入工作区。"))
    else if (expired) items.push(warning("套餐未开通或已过期，请联系管理员。"))
    else if (!model) items.push(note(internal ? "可在「个人模型」接入自己的模型，也可以联系管理员分配工作区模型。" : "请联系管理员为当前工作区授权模型。"))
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
        disabled: busy || !active || (!internal && !model) || !info || expired,
        loading: state.pending === "enter",
        onPress: () => request({ action: "enter", email: data.email, space: active.id, model: model || "" }),
      }))
    }
    items.push(ui.row({ w: "full", align: "center", gap: 8 }, actions))
    return items
  }

  ctx.AddDialog({
    id: "account",
    title: "工作区与用量",
    size: "normal",
    radius: 12,
    render: () => {
      changed.Version()
      policyChanged.Version()
      const busy = !!state.pending
      const header = [
        ui.icon("cube", { size: 18, color: "accent" }),
        ui.text(policy.name || "工作区", { size: 16, weight: "semibold", color: "text-strong", truncate: true, shrink: true, minW: 0 }),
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
  let accountView = 0
  function openAccount() {
    dialog.Open("account")
    const view = ++accountView
    // Poll only while this panel is visible. Opening or refreshing always fetches current server policy.
    async function refresh() {
      if (view !== accountView || state.leaving || !dialog.IsOpen("account")) return
      if (state.data && !state.error && !center.busy()) await request({ action: "status" })
      task.delay(15, refresh)
    }
    task.delay(15, refresh)
    return request({ action: "status" })
  }

  const layout = ctx.GetService("Layout")
  const updatePersonal = require("./personal.js")(ctx, call)
  let overview
  let history = { scope: "" }
  async function saveHistory(scope) {
    if (state.leaving || history.pending || !history.scope || scope === history.scope) return
    const previous = history.scope
    history = { scope: previous, pending: true }
    changed.Fire()
    try {
      const result = await call({ action: "history-save", scope })
      history = result.history === scope
        ? { scope }
        : { scope: previous, error: result.error || "未能保存检索范围，请重试。" }
    } catch {
      history = { scope: previous, error: "无法确认检索范围，请检查客户端连接后重试。" }
    }
    changed.Fire()
  }

  async function followWorkspace() {
    if (state.leaving) return
    try {
      // A local preference is available even when the gateway is offline.
      // Discard reads that overlapped a save so they cannot undo the confirmed selection.
      const before = history
      const info = await call({ action: "workspace-overview" })
      if (state.leaving) return
      if (before === history && !history.pending && info.history && info.history !== history.scope) {
        history = { scope: info.history }
        changed.Fire()
      }
      if (typeof info.internal !== "boolean") return
      const mode = info.internal ? "内部使用" : "商业计费"
      let next = mode
      if (info.internal && info.calls != null) next += " · 本月 " + i18n.Number(info.calls) + " 次"
      if (!info.internal && info.balance != null) {
        if (!info.expires) next += " · 未开通套餐"
        else if (info.expires <= system.Now()) next += " · 套餐已过期"
        else next += " · 余额 " + i18n.Number(info.balance) + " 点"
      }
      if (!info.name) next = "工作区不可用"
      if (overview?.detail !== next || overview?.name !== info.name) {
        overview = { name: info.name, detail: next }
        changed.Fire()
      }
      await updatePersonal(info.internal)
    } catch {
      // A transient bridge failure must not clear a draft or sign the user out.
    } finally {
      if (!state.leaving) task.delay(2, followWorkspace)
    }
  }
  const skills = { list: [], filter: "all", pending: "startup", error: "", notice: "", detail: null, content: "", removing: false }
  const query = ctx.CreateEditor("")
  const skillChanged = ctx.CreateSignal()

  function showList() {
    skills.detail = null
    skills.removing = false
    skills.content = ""
    skills.error = ""
    skillChanged.Fire()
  }

  async function loadSkills(action, item) {
    if (skills.pending || state.leaving) return
    skills.pending = action
    skills.error = ""
    skills.notice = ""
    if (action === "skill-preview") {
      skills.detail = item
      skills.content = ""
    }
    skillChanged.Fire()
    try {
      const input = item ? {
        action,
        id: item.id,
        sha256: action === "skill-remove" ? item.installed.sha256 : item.sha256,
      } : { action }
      const result = await call(input)
      if (result.error) {
        skills.error = result.error
        return
      }
      if (action === "skill-preview") {
        if (!result.content) throw Error("empty")
        skills.content = result.content
        return
      }
      if (!Array.isArray(result.skills)) throw Error("invalid")
      skills.list = result.skills
      const message = action === "skill-remove" ? "已卸载" : item?.installed ? "已更新" : "已安装"
      skills.notice = [item && message + "「" + item.name + "」。如果对话中的技能列表未刷新，请重新打开工作区。", result.notice].filter(Boolean).join("\n")
      showList()
    } catch {
      skills.error = action === "skills" ? "无法连接客户端，请刷新重试。" : "无法获取客户端响应，请返回技能列表刷新并确认安装状态。"
    } finally {
      skills.pending = ""
      skillChanged.Fire()
      task.defer(center.start)
    }
  }

  const changeAvailable = (item) => item.installed && !item.unavailable &&
    (item.installed.sha256 !== item.sha256 || item.installed.version !== item.version)
  const skillTitle = (item) =>
    ui.text(item.name, { size: 14, weight: "semibold", color: "text-strong", lineHeight: 21, w: "full", wrap: true })

  function skillList(busy) {
    query.Version()
    const text = query.Text()
    const search = text.trim().toLowerCase()
    const installed = skills.list.filter((item) => item.installed)
    const groups = { all: skills.list, installed, updates: installed.filter(changeAvailable) }
    const results = groups[skills.filter].filter((item) =>
      [item.name, item.description, "prism-" + item.id].join(" ").toLowerCase().includes(search))
    const narrow = layout.Narrow()
    const rows = results.map((item) => {
      const update = changeAvailable(item)
      const actions = []
      if (item.installed) {
        actions.push(ui.button({
          key: "remove-" + item.id, text: "卸载", variant: "ghost-muted", disabled: busy,
          onPress: () => {
            skills.error = ""
            skills.notice = ""
            skills.detail = item
            skills.content = ""
            skills.removing = true
            skillChanged.Fire()
          },
        }))
      }
      if (!item.unavailable) {
        actions.push(ui.button({
          key: "preview-" + item.id, text: update ? "查看更新" : item.installed ? "查看详情" : "预览并安装",
          variant: update || !item.installed ? "neutral" : "outline", disabled: busy,
          onPress: () => loadSkills("skill-preview", item),
        }))
      }
      const status = item.unavailable ? "仅本机" : update ? "可更新" : item.installed ? "已安装" : ""
      return ui.col({
        key: item.id, w: "full", minW: 0, pad: 14, radius: 10, fill: "surface-1", border: "border-weak", gap: 7,
      }, [
        skillTitle(item),
        ui.text(item.description, { color: "text-base", wrap: true, w: "full", size: 13, lineHeight: 19 }),
        ui.spacer(),
        ui.row({ w: "full", align: "center", gap: 6, wrap: true }, [
          ...(status ? [ui.badge({ text: status, variant: item.unavailable ? "warning" : update ? "accent" : "success" })] : []),
          note("v" + (item.installed?.version || item.version) + (update ? " → " + item.version : "")),
          ui.spacer(),
          ...actions,
        ]),
      ])
    })
    const toolbar = narrow ? ui.col : ui.row
    const content = [
      toolbar({ w: "full", align: narrow ? "stretch" : "center", gap: 12 }, [
        ui.segmented({
          key: "filter", showLabels: true, value: skills.filter,
          items: [
            { id: "all", label: "全部 " + groups.all.length },
            { id: "installed", label: "已安装 " + installed.length },
            { id: "updates", label: "可更新 " + groups.updates.length },
          ],
          onChange: ({ value }) => {
            skills.filter = value
            skillChanged.Fire()
          },
        }),
        ui.field({
          key: "search", editor: query, ...(narrow ? { w: "full" } : { grow: 1 }), minW: 0,
          icon: "magnifying-glass", clearable: !!text, placeholder: "搜索技能名称、说明或标识", label: "搜索技能",
        }),
      ]),
      ...(skills.notice ? [note(skills.notice)] : []),
    ]
    if (rows.length) {
      content.push(ui.row({
        key: "catalog-" + skills.filter, w: "full", gap: 12, cols: narrow ? 1 : 2, wrap: true, align: "stretch", label: "技能列表",
      }, rows))
      return content
    }
    if (skills.error || (skills.notice && !skills.list.length)) return content
    const empty = {
      all: "暂无可安装的技能，请联系管理员发布。",
      installed: "本工作区还没有安装技能。",
      updates: installed.some((item) => item.unavailable) ? "部分技能不在当前目录中，请刷新后检查更新。" : "暂无可用更新。",
    }
    content.push(ui.col({ key: "empty", w: "full", py: 48, gap: 12, center: true }, [
      ui.icon("graduation-cap", { size: 24, color: "icon-weak" }),
      note(busy ? "正在加载技能目录…" : search ? "没有匹配的技能，请尝试其他关键词。" : empty[skills.filter]),
      ...(!busy && (text || skills.filter !== "all") ? [ui.button({
        key: "reset", text: "查看全部技能", variant: "neutral", onPress: () => {
          query.SetText("")
          skills.filter = "all"
          skillChanged.Fire()
        },
      })] : []),
    ]))
    return content
  }

  function skillDetail(item, busy) {
    const removing = skills.removing
    const update = changeAvailable(item)
    const action = removing ? "卸载" : update ? "更新" : "安装"
    const version = removing ? item.installed.version : update ? item.installed.version + " → " + item.version : item.version
    const actions = [
      ui.button({ key: "back", text: "返回列表", variant: "neutral", disabled: busy, onPress: showList }),
      ui.spacer(),
    ]
    if (removing || ((!item.installed || update) && skills.content)) {
      actions.push(ui.button({
        key: "confirm-" + item.id, text: "确认" + action, variant: removing ? "danger" : "contrast",
        disabled: busy, loading: busy,
        onPress: () => loadSkills(removing ? "skill-remove" : "skill-install", item),
      }))
    }
    const body = removing
      ? [note("将从本机当前工作区移除此技能。不会删除网关中的版本，也不会影响已有对话。")]
      : skills.content
        ? [label("技能指令 · Markdown 原文"), ui.text(skills.content, { mono: true, wrap: true, selectable: true, size: 12, lineHeight: 19 })]
        : busy ? [note("正在读取技能内容…")] : []
    return [
      ui.col({ w: "full", gap: 6 }, [
        skillTitle(item),
        ui.text("prism-" + item.id + "  ·  v" + version, { mono: true, wrap: true, size: 12, color: "text-muted", selectable: true }),
        note(item.description),
      ]),
      ...(body.length ? [ui.col({
        key: "detail-" + item.id, w: "full", maxH: 360, scrollY: true, role: "region", focusable: true,
        label: "技能详情", gap: 10, fill: "bg-weak", pad: 16, radius: 8,
      }, body)] : []),
      ...(!removing && (!item.installed || update) && skills.content
        ? [note("安装仅写入一份 Markdown 文件。助手可在相关任务中使用这些指令，请先核对原文。")] : []),
      ui.row({ w: "full", align: "center", gap: 8 }, actions),
    ]
  }

  const center = require("./center.js")(ctx, call, skillChanged, {
    state: skills,
    refresh: () => {
      query.SetText("")
      skills.filter = "all"
      showList()
      return loadSkills("skills")
    },
    reload: () => loadSkills("skills"),
    render: () => [
      ...(skills.error ? [warning(skills.error)] : []),
      ...(skills.detail ? skillDetail(skills.detail, !!skills.pending) : skillList(!!skills.pending)),
    ],
  })
  ctx.AddCommand({
    id: "account",
    title: "工作区与用量",
    description: "切换工作区与模型、查看使用模式和本月用量、退出登录",
    order: 561,
    slash: { name: "prism" },
    run: openAccount,
  })
  ctx.AddCommand({
    id: "usage",
    title: "查看工作区用量",
    description: "查看本月用量、工作区预算和个人预算",
    order: 563,
    slash: { name: "usage" },
    run: openAccount,
  })
  require("./history.js")(ctx, () => {
    changed.Version()
    return history.scope
  })
  const remote = require("./remote.js")(ctx, async (input) => {
    const result = await http.FetchAsync({
      url: endpoint.replace(/\/account$/, "/remote"), method: "POST", headers, json: input, timeout: 12,
    })
    if (!result.ok || !result.json) throw Error(result.json?.error || "无法连接本机工作区。")
    return result.json
  })
  require("./layout.js")(ctx, openAccount, () => {
    changed.Version()
    const info = overview || { name: state.data?.spaces.find((space) => space.id === state.initial?.space)?.name }
    return { ...info, history, saveHistory }
  }, () => {
    policyChanged.Version()
    return policy
  }, remote)
  task.defer(() => refreshDisplay(true))
  // The account bridge handles one request at a time, including during plugin reload.
  task.defer(async () => {
    await request({ action: "status" })
    skills.pending = ""
    task.defer(followWorkspace)
    return center.start()
  })
})
