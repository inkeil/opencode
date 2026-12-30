const ui = require("@opencode/ui")

module.exports = (ctx, call) => {
  const app = ctx.GetService("App")
  const layout = ctx.GetService("Layout")
  const changed = ctx.CreateSignal()
  const id = "personal-models"
  const current = (route) => route.kind === "settings" && route.settingsPage === ctx.id + "." + id
  const open = () => layout.OpenSettings(id)
  const url = ctx.CreateEditor("")
  const key = ctx.CreateEditor("")
  const model = ctx.CreateEditor("")
  const name = ctx.CreateEditor("")
  let page

  function clearForm() {
    key.SetText("")
    model.SetText("")
    name.SetText("")
    url.SetText("")
    if (page) {
      page.form = null
      page.error = ""
      page.notice = ""
    }
  }

  function choose(preset) {
    clearForm()
    page.form = { preset: preset.id, address: preset.url, tools: true, choices: [] }
    url.SetText(preset.url)
    changed.Fire()
  }

  // Bind the key and discovered model IDs to one endpoint, even on a manual URL edit.
  function edited() {
    if (!page?.form || page.form.address === url.Text()) return
    page.form.address = url.Text()
    page.form.preset = "custom"
    page.form.choices = []
    key.SetText("")
    model.SetText("")
    page.error = ""
    page.notice = ""
    changed.Fire()
  }
  url.Changed.Connect(edited)

  function applyMode(view, enabled) {
    if (typeof enabled !== "boolean" || view.enabled === enabled) return
    view.enabled = enabled
    view.removing = ""
    view.error = ""
    view.notice = ""
    if (!enabled && view.form) {
      view.form.choices = []
      key.SetText("")
    } else if (enabled && view.form) {
      view.notice = "已恢复未保存的设置。如需 API 密钥，请重新填写。"
    }
    changed.Fire()
  }

  async function request(action, fields = {}) {
    const view = page
    if (!view || view.pending) return
    view.pending = action
    view.error = ""
    view.notice = ""
    changed.Fire()
    try {
      const result = await call({ action, ...fields })
      if (view !== page) return
      if (Array.isArray(result.models)) view.models = result.models
      if (Array.isArray(result.presets)) view.presets = result.presets
      applyMode(view, result.enabled)
      if (result.error) {
        view.error = result.error
        return
      }
      if (action === "personal-discover" && view.form) {
        if (fields.url !== url.Text().trim()) return
        view.form.choices = result.discovered || []
        if (!view.form.choices.length) view.notice = "没有获取到模型列表，可以直接填写模型 ID。"
      } else if (action === "personal-save" || action === "personal-remove") {
        clearForm()
        view.removing = ""
        view.notice = action === "personal-save" ? "已保存。回到对话，点击模型选择器切换到个人模型。" : "已从当前工作区移除。"
      } else if (view.enabled && !view.form && !view.models.length && view.presets.length) {
        choose(view.presets[0])
      }
      view.notice = [view.notice, result.notice].filter(Boolean).join("\n")
    } catch {
      if (view === page) view.error = "暂时无法连接客户端，请刷新后重试。"
    } finally {
      if (view === page) {
        view.pending = ""
        changed.Fire()
      }
    }
  }

  function enter(route) {
    if (!current(route)) {
      if (page) {
        page = null
        clearForm()
      }
      return
    }
    if (page) return
    page = { pending: "", enabled: undefined, models: [], presets: [], removing: "", form: null }
    return request("personal-list")
  }

  function submit(discover) {
    if (!page?.enabled || !page.form || page.pending) return
    edited()
    const connection = { url: url.Text().trim(), key: key.Text().trim() }
    if (!connection.url || (!discover && !model.Text().trim())) {
      page.error = !connection.url ? "请填写供应商 API 地址。" : "请选择模型或填写模型 ID。"
      changed.Fire()
      return
    }
    if (discover) {
      page.form.choices = []
      return request("personal-discover", connection)
    }
    return request("personal-save", { ...connection, model: model.Text().trim(), name: name.Text().trim(), tools: page.form.tools })
  }

  const note = (text) => ui.text(text, { w: "full", wrap: true, size: 12, lineHeight: 18, color: "text-muted" })
  const title = (text) => ui.text(text, { wrap: true, size: 14, weight: "semibold", color: "text-strong" })
  const group = (text, control) => ui.col({ w: "full", gap: 5 }, [
    ui.text(text, { size: 12, weight: "medium", color: "text-chrome" }), control,
  ])
  const card = { w: "full", minW: 0, gap: 12, pad: 16, radius: 10, fill: "surface-1", border: "border-weak" }
  const feedback = () => [
    ...(page.error ? [ui.text(page.error, { role: "status", color: "status-danger", size: 13, wrap: true })] : []),
    ...(page.notice ? [note(page.notice)] : []),
  ]

  function form(busy) {
    const draft = page.form
    const field = (id, label, editor, placeholder) => group(label, ui.field({
      key: id, label, editor, placeholder, secure: editor === key, disabled: busy, w: "full", minW: 0,
    }))
    model.Version()
    return ui.col({ ...card, key: "add" }, [
      title("添加个人模型"),
      group("供应商", ui.select({
        key: "provider", label: "供应商", w: "full", value: draft.preset, disabled: busy,
        options: page.presets.map((item) => ({ value: item.id, label: item.name })),
        onChange: ({ value }) => {
          const item = page.presets.find((entry) => entry.id === value)
          if (item && value !== draft.preset) choose(item)
        },
      })),
      field("url", "API 地址", url, "填写 OpenAI 兼容接口的基础地址，通常以 /v1 结尾"),
      field("api-key", "API 密钥", key, "本机服务无需认证时可留空"),
      note("密钥仅保存在当前 Windows 用户的凭据管理器中。请先核对地址，拉取模型时会向该地址发送密钥。"),
      ui.row({ w: "full", align: "center", wrap: true, gap: 8 }, [
        ui.button({
          key: "discover", text: "拉取模型列表", variant: "outline", disabled: busy,
          loading: page.pending === "personal-discover", onPress: () => submit(true),
        }),
        ...(draft.choices.length ? [ui.select({
          key: "choices", label: "选择模型", placeholder: "选择模型（" + draft.choices.length + "）",
          grow: 1, minW: 140, disabled: busy, value: model.Text(),
          options: draft.choices.map((item) => ({ value: item, label: item })),
          onChange: ({ value }) => model.SetText(value),
        })] : []),
      ]),
      field("model", "模型 ID", model, "从列表选择，或直接输入供应商的模型 ID"),
      field("name", "显示名称（可选）", name, "仅在本机显示，留空使用模型 ID"),
      ui.settingsRow(
        { id: "tools", title: "允许工具调用", description: "模型不支持工具调用时请关闭。" },
        ui.switch({
          key: "tools", label: "允许工具调用", checked: draft.tools, disabled: busy,
          onChange: ({ checked }) => {
            draft.tools = checked === true
            changed.Fire()
          },
        }),
      ),
      note("再次保存相同地址和模型 ID 会更新原记录，包括密钥。"),
      ...feedback(),
      ui.row({ w: "full", align: "center", wrap: true, gap: 8 }, [
        ui.button({
          key: "cancel", text: "取消", variant: "neutral", disabled: busy,
          onPress: () => {
            clearForm()
            changed.Fire()
          },
        }),
        ui.spacer(),
        ui.button({
          key: "save", text: "保存模型", variant: "contrast", disabled: busy,
          loading: page.pending === "personal-save", onPress: () => submit(false),
        }),
      ]),
    ])
  }

  function row(item, busy) {
    const confirm = page.removing === item.id
    const asking = (id) => {
      page.removing = id
      page.error = ""
      page.notice = ""
      changed.Fire()
    }
    return ui.col({ ...card, key: item.id }, [
      title(item.name || item.model),
      note(item.model + " · " + item.url),
      note((item.hasKey ? "已保存密钥" : "未设置密钥") + " · " + (item.tools ? "已启用工具调用" : "未启用工具调用")),
      ...(confirm ? [note("确认从当前工作区移除此模型及其本机密钥？已有对话记录会保留。")] : []),
      ui.row({ w: "full", align: "center", gap: 8 }, [
        ui.spacer(),
        ...(confirm ? [ui.button({
          key: "keep", text: "取消", variant: "neutral", disabled: busy, onPress: () => asking(""),
        })] : []),
        ui.button({
          key: "remove-" + item.id, text: confirm ? "确认移除" : "移除", variant: confirm ? "danger" : "ghost-muted",
          disabled: busy, loading: confirm && busy,
          onPress: () => confirm ? request("personal-remove", { id: item.id }) : asking(item.id),
        }),
      ]),
    ])
  }

  ctx.AddSettingsPage({
    id, title: "个人模型", icon: "cube",
    description: "添加或移除自己的供应商和模型。要在对话中显示或隐藏模型，请前往「模型」。个人配置仅关联本机当前账号和工作区。请求和对话上下文直发所选供应商，费用自理，不计入网关统计。",
    renderActions: () => {
      changed.Version()
      if (!page || (page.enabled && page.form)) return null
      return ui.button({
        key: "refresh", text: "刷新", icon: "refresh", variant: "ghost-muted", disabled: !!page.pending,
        loading: page.pending === "personal-list", onPress: () => request("personal-list"),
      })
    },
    render: () => {
      changed.Version()
      if (!page) return note("正在加载个人模型…")
      const busy = !!page.pending
      if (page.enabled && page.form) return form(busy)
      const items = feedback()
      if (busy && page.pending === "personal-list") items.push(note("正在读取本机配置…"))
      else if (!page.enabled && !page.error) items.push(note("当前网关版本或计费模式未开放个人模型。已保存的记录可在此移除。"))
      else if (page.enabled && page.presets.length) items.push(ui.button({
        key: "new", text: "添加个人模型", variant: "contrast", disabled: busy,
        onPress: () => {
          page.removing = ""
          choose(page.presets[0])
        },
      }))
      return ui.col({ key: "personal", w: "full", gap: 12 }, [...items, ...page.models.map((item) => row(item, busy))])
    },
  })
  ctx.AddCommand({
    id, title: "个人模型", description: "添加个人供应商、选择模型或移除本机配置",
    order: 563, slash: { name: "prism-models" }, run: open,
  })
  app.RouteChanged.Connect(enter)
  task.defer(() => enter(app.Route()))
  // Follow the footer's local snapshot without reloading the form or touching
  // an in-flight save. Navigation and explicit actions own their own replies.
  return (enabled) => {
    if (!page || page.pending || typeof enabled !== "boolean" || enabled === page.enabled) return
    // If the initial bridge call failed, retry once on recovery, not every tick.
    if (!page.presets.length) {
      page.enabled = enabled
      return request("personal-list")
    }
    applyMode(page, enabled)
    if (enabled && !page.form && !page.models.length) choose(page.presets[0])
  }
}
