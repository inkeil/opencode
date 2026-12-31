const ui = require("@opencode/ui")

const office = "prism-office"
const templates = {
  build: [
    [
      "审查改动",
      "review",
      "请审查当前项目的未提交改动，按影响程度列出可复现的问题、文件位置和建议的测试。先不要修改代码。",
    ],
    [
      "排查问题",
      "magnifying-glass-menu",
      "请根据以下现象定位根因，给出修复方案和验证步骤。\n复现步骤：\n实际表现：\n预期表现：",
    ],
    ["补充测试", "checklist", "请检查当前改动，按项目原有测试风格补足关键路径和异常场景的回归测试，运行后报告结果。"],
  ],
  [office]: [
    [
      "撰写周报",
      "file-document",
      "请将以下工作记录整理为周报，按项目归纳本周成果、风险和下周计划，保留有依据的数据。\n\n工作记录：\n",
    ],
    [
      "会议纪要",
      "checklist",
      "请将以下记录整理成会议纪要，提炼决定和待确认事项，用表格列出任务、负责人和截止日期。未明确的信息标为待确认。\n\n会议记录：\n",
    ],
    [
      "分析表格",
      "bullet-list",
      "请分析我提供的表格，核对列名、单位、缺失和重复数据，列出主要趋势、异常和依据，保留原文件。\n\n分析目标：",
    ],
  ],
}

// Extend Rune's own session list and project picker. The host owns drafts,
// navigation history, key bindings and the project a conversation belongs to.
module.exports = function layout(ctx, openAccount, workspace, policy = () => ({}), remote) {
  const commands = ctx.GetService("Commands")
  const layout = ctx.GetService("Layout")
  const theme = ctx.GetService("Theme")
  const composer = ctx.GetService("Composer")
  const toast = ctx.GetService("Toast")
  const prefs = ctx.GetService("Store").Value("layout", {
    developer: true,
    quickStart: true,
    templates: true,
    colorIcons: true,
    showProjectName: true,
  })
  const settings = "prism-layout"
  const change = (key, value) => prefs.Set({ ...prefs.Get(), [key]: value })
  const colors = {
    blue: ["#2463ce", "#81b5ff"],
    gold: ["#aa630f", "#ffc265"],
    green: ["#087c65", "#56d7b3"],
    violet: ["#7945bd", "#bd9afa"],
  }
  function ink(tone) {
    if (policy().colorIcons === false || !prefs.Get().colorIcons) return "icon-base"
    theme.Changed.Version()
    return colors[tone][theme.IsDark() ? 1 : 0]
  }
  function action(text, icon, tone, onPress, help) {
    return ui.row(
      {
        key: text,
        role: "button",
        label: text,
        help,
        gap: 5,
        px: 8,
        py: 5,
        radius: 6,
        align: "center",
        hover: "surface-hover",
        press: "surface-press",
        onPress,
      },
      [ui.icon(icon, { size: 15, color: ink(tone) }), ui.text(text, { size: 12, color: "text-chrome" })],
    )
  }
  const openSettings = () => layout.OpenSettings(settings)
  const run = (id) => () => {
    commands.Run(id)
  }
  const tool = (id, icon, label) =>
    ui.iconButton({
      key: id,
      icon,
      color: ink(id === "commands" ? "violet" : "green"),
      label,
      help: label,
      variant: "ghost-muted",
      keybind: commands.Keybind(id) || undefined,
      onPress: run(id),
    })

  // The picker is the source of truth across drafts, restored sessions and native agent changes.
  const empty = () => composer.Active() && composer.IsEmpty() && !composer.Text() && !composer.Composing()
  ctx.AddSlot({
    id: "modes",
    at: "composer.before",
    render: () => {
      if (!composer.Active()) return null
      const agent = composer.Agent()
      const controls = [
        ui.segmented({
          key: "modes",
          showLabels: true,
          value: agent || "",
          items: [
            { id: "build", icon: "code", label: "代码" },
            { id: office, icon: "file-document", label: "办公" },
          ],
          onChange: ({ value }) => {
            if (!composer.Active() || (value !== "build" && value !== office)) return
            if (!composer.SetAgent(value))
              return toast.Info("此模式暂不可用", "请等项目加载完成后重试，或检查智能体设置。")
            composer.Focus()
          },
        }),
      ]
      if (policy().templates !== false && prefs.Get().templates && empty() && (agent === "build" || agent === office)) {
        for (const [index, [text, icon, prompt]] of templates[agent].entries()) {
          controls.push(
            action(
              text,
              icon,
              ["blue", "violet", "green"][index],
              () => {
                if (policy().templates === false || agent !== composer.Agent() || !empty()) return
                composer.InsertText(prompt)
                composer.Focus()
              },
              "填入草稿，确认后再发送",
            ),
          )
        }
      }
      return ui.row({ w: "full", align: "center", wrap: true, gap: 6, pb: 6 }, controls)
    },
  })

  ctx.AddSlot({
    id: "workspace",
    at: "sidebar.footer",
    render: () => {
      const { name, detail } = workspace()
      const account = "工作区与用量"
      const actions = []
      if (prefs.Get().developer) {
        actions.push(
          ui.row({ key: "tools", w: "full", gap: 4, align: "center" }, [
            ui.row(
              {
                key: "project",
                role: "button",
                label: "选择项目",
                grow: 1,
                gap: 8,
                px: 8,
                py: 6,
                align: "center",
                radius: 6,
                hover: "surface-hover",
                press: "surface-press",
                help: "在所选项目中新建对话",
                onPress: run("select-project"),
              },
              [
                ui.icon("folder", { size: 16, color: ink("gold") }),
                ui.text("选择项目", { size: 13 }),
                ui.icon("chevron-down", { size: 12 }),
              ],
            ),
            composer.Agent() === office
              ? tool("sessions", "clock", "最近对话")
              : tool("terminal.toggle", "terminal", "切换终端"),
            tool("commands", "magnifying-glass-menu", "命令面板"),
          ]),
        )
      }
      actions.push(
        ui.row({ key: "profile", w: "full", gap: 4, align: "center" }, [
          ui.row(
            {
              key: "account",
              role: "button",
              label: account,
              help: (detail ? detail + " · " : "") + account + "  /prism",
              grow: 1,
              shrink: true,
              minW: 0,
              align: "center",
              gap: 8,
              px: 7,
              py: 6,
              radius: 7,
              hover: "surface-hover",
              press: "surface-press",
              onPress: openAccount,
            },
            [
              ui.box({ w: 28, h: 28, radius: 8, fill: "accent-subtle", center: true }, [
                ui.icon("cube", { size: 16, color: policy().accent || "accent" }),
              ]),
              ui.col({ grow: 1, shrink: true, minW: 0, gap: 1 }, [
                ui.text(name || policy().name || "工作区", {
                  size: 13,
                  weight: "medium",
                  w: "full",
                  truncate: true,
                  color: "text-strong",
                }),
                ui.text(detail || account, { size: 11, color: "text-muted", w: "full", truncate: true }),
              ]),
            ],
          ),
          ui.iconButton({
            key: "settings",
            icon: "settings-gear",
            label: "设置",
            help: "设置与布局",
            variant: "ghost-muted",
            onPress: openSettings,
          }),
        ]),
      )
      return ui.col({ w: "full", gap: 4 }, actions)
    },
  })

  ctx.AddSlot({
    id: "quick-start",
    at: "new-session.composer.after",
    render: (_view, props) => {
      if (policy().quickStart === false || !prefs.Get().quickStart) return null
      const open = () => {
        if (props.server) layout.OpenProject(props.server, "打开项目文件夹")
        else commands.Run("select-project")
      }
      return ui.row({ w: "full", gap: 8, wrap: true, align: "center", justify: "center" }, [
        action("打开文件夹", "folder-add-left", "gold", open),
        action("最近对话", "clock", "blue", run("sessions")),
        action("快捷键", "keyboard", "violet", () => layout.OpenSettings("shortcuts")),
      ])
    },
  })

  const serverButton = require("./servers.js")(ctx, remote)
  ctx.AddSlot({
    id: "project",
    at: "composer.toolbar",
    render: (_view, props) => {
      // New drafts already have a native location row, including branch and worktree selection.
      const server = serverButton(props)
      // Keep the menu trigger beneath the root key that Rune assigns to this slot.
      if (!props.sessionId) return server && ui.row({}, [server])
      const name = (props.directory || "").split(/[\\/]/).filter(Boolean).pop()
      const label = "切换项目并新建对话"
      const button = {
        key: "switch-project",
        icon: "folder",
        variant: "ghost-muted",
        label,
        help: name ? name + " · " + label : label,
        onPress: run("select-project"),
      }
      const chars = Array.from(name || "切换项目")
      const text = chars.length <= 14 ? chars.join("") : chars.slice(0, 6).join("") + "…" + chars.slice(-6).join("")
      const project = layout.Narrow() || !prefs.Get().showProjectName
        ? ui.iconButton({ ...button, color: ink("gold") })
        : action(text, button.icon, "gold", button.onPress, button.help)
      return server ? ui.row({ align: "center", gap: 2 }, [server, project]) : project
    },
  })

  const rows = [
    {
      id: "prism-colors",
      key: "colorIcons",
      title: "彩色图标",
      description: "用颜色区分项目、工具和任务图标，随深浅主题调整。",
    },
    {
      id: "prism-templates",
      key: "templates",
      title: "任务模板",
      description: "输入框为空时，按代码或办公模式显示常用任务。点击只填入草稿。",
    },
    {
      id: "prism-quick-start",
      key: "quickStart",
      title: "新对话快捷操作",
      description: "在输入框下方显示打开文件夹、最近对话和快捷键。",
    },
    {
      id: "prism-project-name",
      key: "showProjectName",
      title: "显示当前项目名",
      description: "在已有对话的工具栏中显示目录名。窄窗口保留文件夹图标。",
    },
  ]
  const mode = {
    id: "prism-mode",
    title: "侧栏布局",
    description: "完整侧栏增加项目选择和命令面板。代码模式提供终端，办公模式提供最近对话。",
  }
  const scheme = { id: "prism-scheme", title: "外观模式" }
  const search = {
    id: "prism-history",
    title: "AI 历史对话检索",
    description: "索引保存在本机。此设置仅限制 AI 检索工具，结果会发给当前模型。更改立即生效。",
  }
  const links = [
    ["general#settings-new-session-start", "新对话启动位置"],
    ["general#settings-navigation-mode", "会话列表与标签页"],
    ["shortcuts", "键盘快捷键"],
  ]
  ctx.AddSettingsPage({
    id: settings,
    title: "工作区布局",
    icon: "cube",
    entries: [mode, ...rows.map(({ id, title }) => ({ id, title })), scheme, search],
    render: () => {
      const prefsNow = prefs.Get()
      const { history, saveHistory } = workspace()
      theme.Changed.Version()
      return ui.col({ w: "full", gap: 16 }, [
        ui.settingsList({ key: "display" }, [
          ui.settingsRow(
            mode,
            ui.select({
              key: "mode",
              label: mode.title,
              value: prefsNow.developer ? "dev" : "focus",
              options: [
                { value: "dev", label: "完整工具" },
                { value: "focus", label: "精简对话" },
              ],
              onChange: (e) => change("developer", e.value === "dev"),
            }),
          ),
          ...rows.map(({ id, key, title, description }) =>
            ui.settingsRow(
              { id, title, description: policy()[key] === false ? "平台已关闭此功能，个人偏好保留。" : description },
              ui.switch({
                key,
                label: title,
                checked: policy()[key] !== false && prefsNow[key],
                disabled: policy()[key] === false,
                onChange: (e) => change(key, e.checked === true),
              }),
            ),
          ),
          ui.settingsRow(
            scheme,
            ui.select({
              key: "scheme",
              label: scheme.title,
              value: theme.Scheme(),
              options: [
                { value: "system", label: "跟随系统" },
                { value: "light", label: "浅色" },
                { value: "dark", label: "深色" },
              ],
              onChange: (e) => theme.SetScheme(e.value),
            }),
          ),
        ]),
        ui.settingsList({ key: "history" }, [
          ui.settingsRow(
            search,
            ui.select({
              key: "history-scope",
              label: search.title,
              value: history.scope,
              placeholder: "正在读取…",
              disabled: !history.scope || !!history.pending,
              options: [
                { value: "project", label: "仅当前项目" },
                { value: "workspace", label: "整个工作区" },
                { value: "off", label: "关闭" },
              ],
              onChange: (e) => saveHistory(e.value),
            }),
          ),
        ]),
        ...(history.error ? [ui.text(history.error, {
          key: "history-error", role: "status", color: "status-danger", size: 12, lineHeight: 18, wrap: true,
        })] : []),
        ui.settingsList(
          { key: "links" },
          links.map(([page, title]) =>
            ui.settingsRow(
              { id: "prism-" + page.split("#").pop(), title },
              ui.iconButton({
                key: page,
                icon: "chevron-right",
                label: title,
                variant: "ghost-muted",
                onPress: () => layout.OpenSettings(page),
              }),
            ),
          ),
        ),
        ui.text("更改会话分组时，打开侧栏列表选项，选择「分组方式」。", { size: 12, color: "text-muted", wrap: true }),
      ])
    },
  })
}
