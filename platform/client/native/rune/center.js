const ui = require("@opencode/ui")

const pages = [
  { id: "agent", label: "我的助手", icon: "brain" },
  { id: "skill", label: "个人技能", icon: "graduation-cap" },
  { id: "command", label: "自定义指令", icon: "terminal" },
  { id: "team", label: "团队技能", icon: "cube" },
]
const names = { agent: "助手", skill: "技能", command: "指令" }
const modes = { primary: "主智能体", subagent: "子智能体", all: "主智能体和子智能体" }
const toolLabels = {
  read: "读取文件", edit: "编辑与写入", shell: "执行命令",
  webfetch: "访问网页", websearch: "网络搜索", subagent: "调用子智能体",
}
const guidance = {
  agent: "在对话的智能体选择器中切换主智能体，输入 @ 可提及子智能体。",
  skill: "输入 @ 引用技能，或让助手根据任务选择技能。团队发布的技能可在「团队技能」安装。",
  command: "在对话中输入 / 选择指令，补充参数后发送。",
}
const note = (text) => ui.text(text, { size: 12, lineHeight: 18, color: "text-muted", wrap: true })
const heading = (text) => ui.text(text, { size: 14, lineHeight: 21, weight: "semibold", color: "text-strong", wrap: true })
const group = (text, child) => ui.col({ w: "full", minW: 0, gap: 6 }, [
  ui.text(text, { size: 12, weight: "medium", color: "text-chrome" }), child,
])
const card = { w: "full", minW: 0, pad: 16, gap: 10, radius: 10, fill: "surface-1", border: "border-weak" }
const row = { w: "full", align: "center", wrap: true, gap: 8 }
const options = (labels) => Object.keys(labels).map((value) => ({ value, label: labels[value] }))

module.exports = (ctx, call, changed, team) => {
  // Keep the settings route and /prism-skills working for existing installations.
  const id = "skill-center"
  const app = ctx.GetService("App")
  const layout = ctx.GetService("Layout")
  const composer = ctx.GetService("Composer")
  const toast = ctx.GetService("Toast")
  const workspace = ctx.GetService("Workspace")
  const query = ctx.CreateEditor("")
  const key = ctx.CreateEditor("")
  const name = ctx.CreateEditor("")
  const description = ctx.CreateEditor("")
  const body = ctx.CreateEditor("")
  const source = ctx.CreateEditor("")
  let view
  let next
  let startPage = "agent"
  const busy = () => !!view?.pending || !!team.state.pending
  const editing = () => view?.form || view?.importing || (view?.tab === "team" && team.state.detail)
  const current = (route) => route.kind === "settings" && route.settingsPage === ctx.id + "." + id

  function clear() {
    view.form = null
    view.importing = false
    view.removing = null
    view.notice = ""
    view.error = ""
    for (const editor of [key, name, description, body, source]) editor.SetText("")
    changed.Fire()
  }

  function edit(item = {}) {
    clear()
    key.SetText(item.id || "")
    name.SetText(item.name || "")
    description.SetText(item.description || "")
    body.SetText(item.body || "")
    view.form = {
      revision: item.revision, mode: item.mode || "primary", model: item.model || "",
      agent: item.agent || "", tools: item.tools || {}, skills: item.skills ?? null, auto: item.auto !== false,
    }
    changed.Fire()
  }

  async function request(action, fields = {}) {
    const page = view
    if (!page || busy()) return
    page.pending = action
    page.notice = ""
    page.error = ""
    changed.Fire()
    try {
      const result = await call({ action, scope: page.data.scope, ...fields })
      if (page !== view) return
      if (result.error) {
        page.error = result.error
        return
      }
      if (action === "center-read" || action === "center-import") {
        edit(result.item)
        if (action === "center-import") page.notice = "已提取名称、说明、自动调用设置和正文。请核对内容，保存后才会安装。"
        return
      }
      if (!Array.isArray(result.items)) throw Error("invalid")
      page.data = result
      clear()
      if (action === "center-save") query.SetText("")
      page.notice = [
        action === "center-save" ? "已保存「" + fields.id + "」。" : action === "center-remove" ? "已删除「" + fields.id + "」。" : "",
        result.notice,
      ].filter(Boolean).join(" ")
    } catch {
      if (page === view) page.error = "无法读取客户端响应。请刷新后核对本机配置。"
    } finally {
      page.pending = ""
      changed.Fire()
    }
  }

  async function chooseFile() {
    const page = view
    if (busy()) return
    page.pending = "pick"
    page.error = ""
    changed.Fire()
    try {
      const paths = await workspace.PickFileAsync({ title: "选择技能 Markdown 文件", extensions: ["md"] })
      if (!paths?.length || page !== view) return
      const file = await workspace.ReadFileAsync(paths[0])
      if (page !== view) return
      if (!file?.text) throw Error("unreadable")
      if (file.text.length > 65536) {
        page.error = "技能文件最多 64 KiB。"
        return
      }
      source.SetText(file.text)
    } catch {
      page.error = "请从当前本地项目选择 UTF-8 Markdown 文件。其他位置的文件可直接粘贴内容。"
    } finally {
      page.pending = ""
      changed.Fire()
    }
  }

  function tab(value) {
    if (busy() || editing()) return
    const reload = view.tab === "team" || !view.tab
    view.tab = value
    query.SetText("")
    clear()
    if (value === "team") return team.refresh()
    if (reload) return request("center-list")
  }

  function use(item) {
    const project = view.data.projects.find((p) => p.id === view.data.scope)
    const directory = project?.canonical || composer.Directory()
    if (!directory) return toast.Info("请先打开项目", guidance[item.kind])
    const draft = { directory, item }
    next = draft
    layout.NewDraft(directory, item.kind === "command" ? "/" + item.id + " " : "")
    task.delay(3, () => { if (next === draft) next = null })
  }

  // Composer edits are ignored while Settings is open. Only target the requested new, empty draft.
  function activate(route) {
    const { item, directory } = next
    next = null
    if (route.kind !== "draft" || route.directory !== directory || item.kind === "command") return
    if (!composer.Active() || !composer.IsEmpty()) return
    if (item.kind === "skill" || item.mode === "subagent") {
      composer.InsertPill(item.kind + ":" + item.id, "@" + item.name)
      return
    }
    if (!composer.SetAgent(item.id)) return toast.Info("助手尚未加载", "请稍后从对话的智能体菜单选择「" + item.id + "」。")
    if (item.model) {
      const split = item.model.indexOf("/")
      composer.SetModel(item.model.slice(0, split), item.model.slice(split + 1))
    }
    composer.Focus()
  }

  function enter(route) {
    if (!current(route)) {
      if (view) {
        clear()
        view = null
      }
      if (next) activate(route)
      return
    }
    // If a team request is in flight, loadSkills re-enters after it settles.
    if (view || busy()) return
    view = { tab: "", pending: "", data: { scope: "", items: [], agents: [], projects: [], skills: [], models: [] } }
    const target = startPage
    startPage = "agent"
    return tab(target)
  }

  function feedback() {
    if (view.error) return [ui.text(view.error, { role: "status", color: "status-danger", size: 13, wrap: true })]
    return view.notice ? [note(view.notice)] : []
  }

  const field = (id, label, editor, placeholder, props) => group(label, ui.field({
    key: id, label, editor, placeholder, w: "full", minW: 0, disabled: busy(), ...props,
  }))
  const select = (id, label, value, choices, set) => ui.select({
    key: id, label, value: value || "-", options: choices, w: "full", minW: 0, disabled: busy(),
    onChange: (event) => {
      if (busy()) return
      set(event.value === "-" ? "" : event.value)
      changed.Fire()
    },
  })
  const columns = (items) => ui.row({ w: "full", cols: layout.Narrow() ? 1 : 2, wrap: true, align: "stretch", gap: 12 }, items)
  function buttons(label, onPress) {
    return ui.row(row, [
      ui.button({ key: "cancel", text: "取消", variant: "neutral", disabled: busy(), onPress: clear }),
      ui.spacer(),
      ui.button({ key: "save", text: label, variant: "contrast", loading: !!view.pending && view.pending !== "pick", disabled: busy(), onPress }),
    ])
  }

  function importing() {
    return ui.col({ ...card, key: "import" }, [
      ui.row(row, [
        heading("导入个人技能"),
        ui.spacer(),
        ui.button({ text: "选择文件", icon: "folder", variant: "neutral", disabled: busy(), onPress: chooseFile }),
      ]),
      note("可选择当前项目中的 .md 文件，也可直接粘贴内容。仅导入一份 Markdown，最多 64 KiB，不导入附件和脚本。"),
      field("source", "技能原文", source, "粘贴 SKILL.md 或普通 Markdown…", { multiline: true, mono: true, h: 230 }),
      ...feedback(),
      buttons("预览并编辑", () => request("center-import", { content: source.Text() })),
    ])
  }

  function model(form) {
    const choices = [{ value: "-", label: view.tab === "agent" ? "跟随当前模型" : "跟随智能体或当前模型" }]
    for (const item of view.data.models) choices.push({
      value: item.id, label: item.name + (item.id.startsWith("prism-personal/") ? " · 个人模型" : " · 工作区"),
    })
    if (form.model && !choices.some((option) => option.value === form.model))
      choices.push({ value: form.model, label: form.model + " · 不可用" })
    return group("使用模型", select("model", "使用模型", form.model, choices, (value) => { form.model = value }))
  }

  function permissions(form) {
    const allowed = form.skills
    const skills = view.data.skills.slice()
    for (const id of allowed || []) {
      if (!skills.some((s) => s.id === id)) skills.push({ id, name: "已移除，请取消关联" })
    }
    const choices = options({ inherit: "继承", ask: "询问", deny: "禁止", allow: "允许" })
    return [
      ui.col({ ...card, key: "skills" }, [
        ui.row(row, [
          heading("关联技能"), ui.spacer(),
          ui.segmented({
            key: "skill-mode", value: allowed ? "only" : "inherit", showLabels: true,
            items: [{ id: "inherit", label: "跟随默认" }, { id: "only", label: "仅限所选" }],
            onChange: ({ value }) => {
              if (busy()) return
              form.skills = value === "only" ? [] : null
              changed.Fire()
            },
          }),
        ]),
        note(allowed ? "助手按需调用勾选的技能。全部取消将禁用技能。" : "助手可按原生权限使用可用技能。"),
        ...(allowed && skills.length ? [columns(skills.map((s) => ui.checkbox({
          key: s.id, text: s.name === s.id ? s.id : s.name + " · " + s.id, checked: allowed.includes(s.id), disabled: busy(),
          onChange: ({ checked }) => {
            form.skills = checked ? [...allowed, s.id] : allowed.filter((id) => id !== s.id)
            changed.Fire()
          },
        })))] : []),
        ...(allowed && !skills.length ? [note("可先创建个人技能，或安装团队技能。")] : []),
      ]),
      ui.col({ ...card, key: "tools" }, [
        heading("工具权限"),
        note("继承保留原生规则。允许会覆盖该工具的默认询问，包括读取敏感文件时的提醒。"),
        columns(Object.keys(toolLabels).map((action) => group(toolLabels[action],
          select(action, toolLabels[action], form.tools[action] || "inherit", choices, (value) => { form.tools[action] = value })))),
      ]),
    ]
  }

  function form() {
    const draft = view.form
    const kind = view.tab
    const isSkill = kind === "skill"
    const isAgent = kind === "agent"
    const project = view.data.projects.find((p) => p.id === view.data.scope)
    const agentOptions = [{ value: "-", label: "跟随当前智能体" }, ...view.data.agents.map((id) => ({ value: id, label: id }))]
    if (draft.agent && !view.data.agents.includes(draft.agent)) agentOptions.push({ value: draft.agent, label: draft.agent + " · 不可用" })
    const title = (draft.revision ? "编辑" : "新建") + names[kind]
    const identifier = field("id", isSkill ? "技能标识" : isAgent ? "助手名称" : "指令名（不含 /）", key,
      isAgent ? "例如 公文助手 或 reviewer" : isSkill ? "例如 writing-guide" : "例如 weekly-report", { readOnly: !!draft.revision })
    const children = [
      heading(title),
      note(project ? "仅此项目 · " + project.canonical : "本机当前工作区的所有项目"),
      ...(isSkill ? [columns([identifier, field("name", "显示名称（可选）", name, "默认使用技能标识")])] : [identifier]),
      field("description", "说明", description, isAgent ? "说明助手的职责和适用场景" : "简要说明用途和使用时机"),
    ]
    if (isAgent) {
      children.push(columns([
        group("运行方式", select("mode", "运行方式", draft.mode, options(modes), (value) => { draft.mode = value })),
        model(draft),
      ]))
    }
    if (kind === "command") {
      children.push(columns([
        group("执行智能体", select("agent", "执行智能体", draft.agent, agentOptions, (value) => { draft.agent = value })),
        model(draft),
      ]), note("使用 $ARGUMENTS 引用全部参数，或用 $1、$2 引用位置参数。指定子智能体后，指令会交由它单独执行。"))
    }
    children.push(field("body", isAgent ? "系统提示词" : isSkill ? "技能正文 · Markdown" : "指令模板", body,
      isAgent ? "定义角色、工作步骤和输出要求…" : isSkill ? "输入具体步骤、规范和示例…" : "例如  请把以下记录整理为周报：$ARGUMENTS",
      { multiline: true, h: 144, mono: !isAgent }))
    if (isSkill) children.push(ui.checkbox({
      key: "auto", checked: draft.auto, text: "允许助手按需调用此技能", disabled: busy(),
      onChange: ({ checked }) => { draft.auto = checked; changed.Fire() },
    }))
    return ui.col({ key: "edit-" + kind, w: "full", gap: 12 }, [
      ui.col({ ...card, key: "basic" }, children),
      ...(isAgent ? permissions(draft) : []),
      ...feedback(),
      buttons("保存" + names[kind], () => request("center-save", {
        kind, ...draft, id: key.Text().trim(), name: name.Text().trim(),
        description: description.Text().trim(), body: body.Text(),
      })),
    ])
  }

  function entry(item) {
    const confirm = view.removing === item
    const agent = item.kind === "agent"
    const command = item.kind === "command"
    const type = agent ? modes[item.mode] : command ? item.agent || "当前智能体" : item.auto ? "按需调用" : "手动引用"
    const model = view.data.models.find((m) => m.id === item.model)
    const missing = [
      item.model && !model && "模型已不可用",
      item.agent && !view.data.agents.includes(item.agent) && "关联助手已移除",
      item.skills?.some((id) => !view.data.skills.some((s) => s.id === id)) && "关联技能已移除",
    ].filter(Boolean)
    const meta = agent ? [item.skills ? item.skills.length + " 个技能" : "默认技能"] : []
    if (item.kind === "skill" && item.id !== item.name) meta.push(item.id)
    if (model) meta.push(model.name)
    if (!item.model && agent) meta.push("跟随当前模型")
    const action = (text, variant, onPress) => ui.button({ key: item.id + text, text, variant, disabled: busy(), onPress })
    const target = { kind: item.kind, id: item.id, revision: item.revision }
    return ui.col({ ...card, key: item.id }, [
      ui.row(row, [
        ui.text((command ? "/" : "") + item.name, {
          size: 14, weight: "semibold", color: "text-strong", grow: 1, minW: 0, wrap: true,
        }),
        ui.badge({ text: type, variant: agent && item.mode === "subagent" ? "accent" : "neutral" }),
      ]),
      ui.text(item.description, { color: "text-base", size: 13, lineHeight: 19, wrap: true, w: "full" }),
      ...(meta.length ? [note(meta.join(" · "))] : []),
      ...(missing.length ? [ui.text(missing.join("、") + "，请编辑后使用。", { size: 12, color: "status-danger", wrap: true })] : []),
      ui.spacer(),
      ...(confirm ? [note("确认删除「" + item.id + "」？引用它的配置需手动调整。")] : []),
      ui.row(row, confirm ? [
        action("取消", "neutral", () => { view.removing = null; changed.Fire() }),
        ui.spacer(),
        action("确认删除", "danger", () => request("center-remove", target)),
      ] : [
        action("删除", "ghost-muted", () => { view.removing = item; changed.Fire() }),
        ui.spacer(),
        action("编辑", "outline", () => request("center-read", target)),
        ...(!missing.length ? [action("新对话使用", "neutral", () => use(item))] : []),
      ]),
    ])
  }

  function list() {
    query.Version()
    const kind = view.tab
    const data = view.data
    const text = query.Text().trim().toLowerCase()
    const items = data.items.filter((item) => item.kind === kind &&
      [item.id, item.name, item.description, item.model, item.agent].join(" ").toLowerCase().includes(text))
    const scopes = [{ value: "-", label: "工作区 · 所有项目" }, ...data.projects.map((p) => ({
      value: p.id, label: "项目 · " + (p.name || p.canonical.split(/[\\/]/).pop()),
    }))]
    const toolbar = layout.Narrow() ? ui.col : ui.row
    const search = ui.field({
      key: "search", editor: query, icon: "magnifying-glass", clearable: !!text,
      label: "搜索" + names[kind], placeholder: "搜索" + names[kind] + "名称或说明", minW: 0, grow: 1,
    })
    return [
      toolbar({ w: "full", gap: 10, align: layout.Narrow() ? "stretch" : "center" }, [
        ...(data.projects.length ? [ui.col({ w: layout.Narrow() ? "full" : 190 }, [
          select("scope", "作用范围", data.scope, scopes, (scope) => request("center-list", { scope })),
        ])] : []),
        ui.row({ align: "center", gap: 8, minW: 0, ...(layout.Narrow() ? { w: "full" } : { grow: 1 }) }, [
          search,
          ...(kind === "skill" ? [ui.button({
            key: "import", text: "导入", variant: "neutral", disabled: busy(),
            onPress: () => { clear(); view.importing = true; changed.Fire() },
          })] : []),
          ui.button({
            key: "create", text: "新建" + names[kind], icon: "plus", variant: "contrast", disabled: busy(),
            onPress: () => edit(),
          }),
        ]),
      ]),
      ...feedback(),
      ...(items.length ? [note(guidance[kind]), columns(items.map(entry))] : [ui.col({
        key: "empty", w: "full", gap: 10, py: 46, center: true,
      }, [
        ui.icon(pages.find((page) => page.id === kind).icon, { size: 26, color: "icon-weak" }),
        heading(busy() ? "正在读取…" : text ? "没有匹配结果" : "还没有自定义" + names[kind]),
        note(text ? "试试其他关键词" : guidance[kind]),
      ])]),
    ]
  }

  ctx.AddSettingsPage({
    id, title: "智能体中心", icon: "brain",
    description: "使用 OpenCode 原生配置，按工作区或指定项目保存在本机。",
    renderActions: () => {
      changed.Version()
      if (!view || editing()) return null
      return ui.button({
        key: "refresh", text: "刷新", icon: "refresh", variant: "ghost-muted", disabled: busy(), loading: busy(),
        onPress: () => view.tab === "team" ? team.reload() : request("center-list"),
      })
    },
    render: () => {
      changed.Version()
      if (!view) return note("正在打开智能体中心…")
      if (view.importing) return importing()
      if (view.form) return form()
      return ui.col({ key: "center", w: "full", gap: 16 }, [
        ui.tabs({
          key: "tabs", items: pages.map((page) => ({ ...page, disabled: busy() || !!editing() })),
          variant: "underline", value: view.tab, w: "full", onChange: ({ value }) => tab(value),
        }),
        ...(view.tab === "team" ? team.render() : list()),
      ])
    },
  })

  function open(page) {
    if (view) return tab(page)
    startPage = page
    layout.OpenSettings(id)
  }
  ctx.AddCommand({
    id: "agent-center", title: "智能体中心", description: "管理个人助手、技能和自定义指令",
    order: 562, slash: { name: "prism-agents" }, run: () => open("agent"),
  })
  ctx.AddCommand({
    id, title: "智能体中心 · 团队技能", description: "安装、更新或卸载当前工作区的团队技能",
    order: 564, slash: { name: "prism-skills" }, run: () => open("team"),
  })
  app.RouteChanged.Connect(enter)
  return { busy, start: () => enter(app.Route()) }
}
