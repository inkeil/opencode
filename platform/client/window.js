const byId = (id) => document.getElementById(id)
const key = location.hash.slice(1) || sessionStorage.getItem("window")
sessionStorage.setItem("window", key)
history.replaceState(null, "", "/")
let active
function render(view) {
  const data = view.data
  byId("url").textContent = view.origin
  byId("console").href = view.origin
  byId("login").hidden = !!data
  byId("home").hidden = !data
  byId("account").textContent = data?.email || ""
  if (!data) {
    active = undefined
    byId("credentials").reset()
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
  byId("details").hidden = !info
  byId("notice").textContent = !info
    ? "尚未加入工作区，请联系管理员。"
    : info.expires <= Date.now()
      ? "套餐已过期或未开通，请联系管理员。"
      : !data.model
        ? "暂无授权模型，请联系管理员。"
        : ""
  if (!info) return
  byId("balance").textContent = info.balance.toLocaleString()
  byId("budget").textContent = "本月工作区 " + info.spent + " / " + (info.budget || "不限") + " 点"
  byId("plan").textContent = (info.plan || "未开通") + " · 已用次数"
  byId("quota").textContent = info.used + " / " + info.quota
  byId("expiry").textContent = info.expires ? new Date(info.expires).toLocaleString("zh-CN") + " 到期" : ""
  byId("mine").textContent = info.mine + " / " + (info.personal || "不限")
  byId("tokens").textContent = info.tokens.toLocaleString() + " tokens · UTC 自然月"
  byId("model").replaceChildren(
    ...data.models.map((m) => new Option(m.name + "　" + m.price + " 点 / 次", m.name, false, m.name === data.model)),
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
  byId("error").textContent = ""
  byId("status").textContent = ["send", "native"].includes(action) ? "正在运行 OpenCode…" : "正在同步…"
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
    if (res.status === 401) render(result)
    if (!res.ok) throw Error(result.error || "请通过启动器重新打开窗口")
    render(result)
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
for (const [form, action] of [
  ["credentials", "login"],
  ["task", "send"],
]) {
  byId(form).onsubmit = (e) => {
    e.preventDefault()
    call(action, Object.fromEntries(new FormData(e.target)))
  }
}
byId("space").onchange = (e) => call("select", { space: Number(e.target.value), model: "" })
byId("model").onchange = (e) => call("select", { model: e.target.value })
byId("refresh").onclick = () => call("status")
byId("logout").onclick = () => call("logout")
byId("native").onclick = () => call("native")
call("status")
