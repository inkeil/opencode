const byId = (id) => document.getElementById(id)
const key = location.hash.slice(1) || sessionStorage.getItem("window")
sessionStorage.setItem("window", key)
history.replaceState(null, "", "/")
let active
let timer
function render(view) {
  const pending = view.data?.authorization
  const data = pending ? undefined : view.data
  byId("authorize").hidden = !!pending
  byId("pending").hidden = !pending
  if (pending) {
    byId("reopen").href = pending.url
    const until = new Date(pending.expires).toLocaleTimeString()
    byId("deadline").textContent = "请在 " + until + " 前完成授权，登录后此窗口会自动更新。"
    timer = setTimeout(() => call("status"), 1000)
  } else byId("reopen").removeAttribute("href")
  byId("url").textContent = view.origin
  byId("console").href = view.origin
  byId("login").hidden = !!data
  byId("home").hidden = !data
  byId("account").textContent = data?.email || ""
  if (!data) {
    active = undefined
    byId("task").reset()
    byId("answer").textContent = ""
    return
  }
  if (data.active?.id !== active?.active?.id || data.email !== active?.email || data.model !== active?.model) {
    byId("task").reset()
    byId("answer").hidden = true
    byId("answer").textContent = ""
  }
  active = data
  byId("space").replaceChildren(
    ...data.spaces.map((s) => new Option(s.name + " · " + s.role, s.id, false, s.id === data.active?.id)),
  )
  const info = data.info
  const internal = data.billingMode === "internal"
  byId("mode").textContent = internal ? "内部使用" : "商业计费"
  byId("details").hidden = !info
  byId("notice").textContent = !info
    ? "尚未加入工作区，请联系管理员。"
    : !internal && info.expires <= Date.now()
      ? "套餐已过期或未开通，请联系管理员。"
      : !data.model
        ? "暂无授权模型，请联系管理员。"
        : ""
  if (!info) return
  byId("primary").textContent = internal ? "个人本月预估成本 · 点" : "可用余额 · 点"
  byId("balance").textContent = (internal ? info.cost : info.balance)?.toLocaleString() ?? "—"
  byId("budget").textContent = "本月工作区 " + info.spent + " / " + (info.budget || "不限") + " 点"
  byId("plan").textContent = internal ? "个人本月调用次数" : (info.plan || "未开通") + " · 已用次数"
  byId("quota").textContent = internal ? (info.calls?.toLocaleString() ?? "—") : info.used + " / " + info.quota
  byId("expiry").textContent = internal ? "UTC 自然月" : info.expires ? new Date(info.expires).toLocaleString("zh-CN") + " 到期" : ""
  byId("mine").textContent = info.mine + " / " + (info.personal || "不限")
  byId("tokens").textContent = info.tokens.toLocaleString() + " Token" +
    (!internal && info.cost != null ? " · 预估成本 " + info.cost.toLocaleString() + " 点" : "")
  byId("model").replaceChildren(
    ...data.models.map((m) => new Option(m.name + (internal ? "　预估 " : "　") + m.price + " 点 / 次", m.name, false, m.name === data.model)),
  )
  byId("native").hidden = !view.native
  byId("directory").textContent = "工作目录　" + view.directory
  byId("native").disabled = byId("task").querySelector("button").disabled = !data.model
  if (data.answer) {
    byId("answer").hidden = false
    byId("answer").textContent = data.answer
    byId("task").reset()
  }
}
async function call(action, fields = {}) {
  clearTimeout(timer)
  const polling = action === "status" && !byId("pending").hidden
  byId("error").textContent = ""
  if (!polling) byId("status").textContent = ["send", "native"].includes(action) ? "正在处理任务…" : "正在同步…"
  byId("shell").inert = true
  try {
    const res = await fetch("/action", {
      method: "POST",
      headers: { "x-prism": key, "content-type": "application/json" },
      body: JSON.stringify({
        action,
        email: active?.email,
        space: active?.active?.id,
        model: active?.model,
        ...fields,
      }),
    })
    const result = await res.json()
    if (res.status === 401 || (!res.ok && polling)) render(result)
    if (!res.ok) throw Error(result.error || "请通过启动器重新打开窗口")
    render(result)
    if (result.data?.authorization) {
      byId("status").textContent = ""
      if (action === "login") window.open(result.data.authorization.url, "_blank", "noopener,noreferrer")
      return
    }
    byId("status").textContent =
      action === "native"
        ? "启动请求已发送，切换工作区后请重启原生窗口"
        : result.data
          ? "已同步 " + new Date().toLocaleTimeString()
          : ""
  } catch (e) {
    byId("error").textContent = e.message
    byId("status").textContent = ""
    if (active) {
      byId("space").value = active.active?.id
      byId("model").value = active.model
    }
  } finally {
    byId("shell").inert = false
  }
}
byId("authorize").onclick = () => call("login")
byId("cancel").onclick = () => call("cancel")
byId("task").onsubmit = (e) => {
  e.preventDefault()
  call("send", Object.fromEntries(new FormData(e.target)))
}
byId("space").onchange = (e) => call("select", { space: Number(e.target.value), model: "" })
byId("model").onchange = (e) => call("select", { model: e.target.value })
byId("refresh").onclick = () => call("status")
byId("logout").onclick = () => call("logout")
byId("native").onclick = () => call("native")
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && active && !byId("shell").inert && !byId("task").elements.text.value) call("status")
})
call("status")
