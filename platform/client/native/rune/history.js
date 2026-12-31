const ui = require("@opencode/ui")

// Both direct tools and Code Mode retain their own metadata. A match alone
// doesn't mean the model opened that conversation.
function collect(items, project) {
  const sources = new Map()
  function add(name, call) {
    if (name !== "opencode_session_search" && name !== "opencode_session_read") return
    const rows = call.metadata?.prismHistory
    if (call.status !== "completed" || !Array.isArray(rows)) return
    for (const row of rows) {
      if (!row?.sessionID || (project && row.projectID !== project)) continue
      const previous = sources.get(row.sessionID)
      if (!previous || (row.kind === "read" && previous.kind !== "read")) sources.set(row.sessionID, row)
    }
  }
  for (const item of items) {
    if (!item.text.includes('"prismHistory"')) continue
    for (const part of JSON.parse(item.text).content) {
      if (part.type !== "tool" || part.state.status !== "completed") continue
      add(part.name, part.state)
      const nested = part.state.metadata?.toolCalls
      if (part.name === "execute" && Array.isArray(nested)) {
        for (const call of nested) add(call.tool.replaceAll(".", "_"), call)
      }
    }
  }
  return [...sources.values()].sort((a, b) => Number(b.kind === "read") - Number(a.kind === "read"))
}

module.exports = function history(ctx, scope) {
  const server = ctx.GetService("Server")
  const servers = ctx.GetService("Servers")
  const sessions = ctx.GetService("Sessions")
  const timeline = ctx.GetService("Timeline")
  const tabs = ctx.GetService("Tabs")
  const toast = ctx.GetService("Toast")
  const i18n = ctx.GetService("I18n")
  const changed = ctx.CreateSignal()
  const turns = new Map()
  sessions.RoutedChanged.Connect(() => turns.clear())

  // Rune anchors the footer to the first assistant step. Walk newest first
  // until that step, retaining only this completed turn's compact links.
  function sources(session, props, access) {
    const project = access === "project" ? session.projectId || "global" : ""
    const key = [session.id, props.messageId, props.steps, project].join(":")
    if (turns.has(key)) return turns.get(key)
    const base = "/api/session/" + session.id + "/message?type=assistant&limit=64&"
    let cursor = ""
    const newest = []
    for (let page = 0; page < 50; page++) {
      // Split off the UI thread. Only deserialize messages containing history metadata.
      const path = base + (cursor ? "cursor=" + server.EncodeUri(cursor) : "order=desc")
      const result = server.Resource(path, cursor ? 0 : session.messagesVersion, true)
      if (result.status !== "ready" || !result.items) return
      for (const item of result.items) {
        newest.push(item)
        if (item.id !== props.messageId) continue
        const items = collect(newest.slice(-props.steps).reverse(), project)
        const turn = { items, shown: 3 }
        if (turns.size >= 256) turns.delete(turns.keys().next().value)
        turns.set(key, turn)
        return turn
      }
      cursor = result.json?.cursor?.next
      if (!cursor) return
    }
  }

  async function open(session, source) {
    if (servers.Current() !== "local" || sessions.Routed()?.id !== session.id) return
    const { sessionID, messageID } = source
    const jump = () => timeline.ScrollToMessage(sessionID, messageID, { highlight: true })
    if (messageID && jump()) return
    // Opening an unlisted conversation loads its metadata and first page
    // before Timeline can seek the original message.
    try {
      if (!sessions.Get(sessionID)) {
        const result = await server.RequestAsync("GET", "/api/session/" + server.EncodeUri(sessionID), undefined, { server: "local" })
        if (servers.Current() !== "local" || sessions.Routed()?.id !== session.id) return
        if (!result.ok || result.json?.data?.time?.archived) return toast.Info("原对话已归档或暂时无法打开")
      }
      if (!tabs.Open({ server: "local", sessionId: sessionID })) return toast.Info("无法打开原对话")
      if (!messageID) return
      for (let n = 0; n < 30; n++) {
        await task.wait(0.1)
        const active = sessions.Routed()
        if (servers.Current() !== "local" || (active && active.id !== sessionID && active.id !== session.id)) return
        if (active?.id === sessionID && active.messages && jump()) return
      }
      toast.Info("未能定位原消息", source.title)
    } catch {
      toast.Info("暂时无法打开原对话", source.title)
    }
  }

  function link(session, source) {
    const text = source.kind === "read" ? "查阅了" : "检索命中"
    const stamp = Date.parse(source.time.replace(" ", "T") + ":00Z")
    const time = Number.isFinite(stamp) ? i18n.Date(stamp, "monthDayYearTime") : source.time
    const label = [text, source.title, time].join(" · ")
    return ui.row({
      key: source.sessionID, role: "link", label, help: label,
      w: "full", align: "center", gap: 6, px: 6, py: 3, radius: 5, hover: "surface-hover",
      onPress: () => open(session, source),
    }, [
      ui.text(text, { size: 12, color: "text-muted" }),
      ui.text(source.title, { size: 12, color: "text-interactive", truncate: true, shrink: true, minW: 0 }),
      ui.text(time, { size: 12, color: "text-muted" }),
      ui.icon("arrow-up-right", { size: 12, color: "text-muted" }),
    ])
  }

  ctx.AddSlot({
    id: "history-sources",
    at: "session.message.footer",
    render: (_, props) => {
      // A one-step answer hasn't received any tool results.
      if (!props.completed || props.steps < 2 || servers.Current() !== "local") return null
      const access = scope()
      if (!access || access === "off") return null
      const session = sessions.Routed()
      if (session?.id !== props.sessionId || session.serverId !== "local") return null
      const turn = sources(session, props, access)
      if (!turn?.items.length) return null
      changed.Version()
      const rows = turn.items.slice(0, turn.shown).map((item) => link(session, item))
      if (turn.items.length > 3) {
        const next = Math.min(10, turn.items.length - turn.shown)
        rows.push(ui.button({
          key: "more", size: "small", variant: "ghost-muted",
          text: next ? "再显示 " + next + " 条对话" : "收起",
          onPress: () => {
            turn.shown = next ? turn.shown + next : 3
            changed.Fire()
          },
        }))
      }
      return ui.col({ align: "start", w: "full" }, rows)
    },
  })
}
