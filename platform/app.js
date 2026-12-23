const $ = (s) => document.querySelector(s)
const app = $("#app")
const logo = `<div class="logo"><i>◈</i> 棱镜 <small>AGENT</small></div>`
let space = "",
  page = 1,
  filter = "",
  tab = "概览",
  state,
  probe,
  timer
function toast(message) {
  $("output").textContent = message
  $("output").hidden = false
  clearTimeout(timer)
  timer = setTimeout(() => ($("output").hidden = true), 3500)
}
const esc = (s) =>
  String(s ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
const date = (t) => new Date(t).toLocaleString("zh-CN", { hour12: false })
const number = (n) => n.toLocaleString("zh-CN")
const tag = (s, ok = true) => `<span class="${ok ? "good" : "off"}">${esc(s)}</span>`
const input = (k, title, type = "text", hint = "") =>
  `<label>${title}<input name="${k}" type="${type}" placeholder="${hint}" ${type === "number" ? 'min="1"' : ""} required></label>`
const form = (action, ...fields) => `<form data-action="${action}">${fields.join("")}<button>${action}</button></form>`
const act = (action, k = "", v = "") =>
  `<button class="soft" data-action="${action}" data-field="${k}" data-value="${esc(v)}">${action}</button>`
const box = (title, body, desc = "") => `<section><h3>${title}</h3>${desc ? `<p>${desc}</p>` : ""}${body}</section>`
const table = (titles, rows, empty = "暂无记录") =>
  rows.length
    ? `<div class="scroll"><table><thead><tr>${titles
        .split(" ")
        .map((x) => `<th>${x}</th>`)
        .join(
          "",
        )}</tr></thead><tbody>${rows.map((row) => `<tr>${row.map((x) => `<td>${x}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`
    : `<div class="empty">◇　${empty}</div>`
const email = input("email", "邮箱", "email")
const password = input("password", "密码", "password", "至少 12 位")
function clearView() {
  probe?.abort()
  $("dialog").close()
  $("#action-dialog").close()
  app.replaceChildren()
  space = ""
  state = null
  tab = "概览"
  page = 1
  filter = ""
}
function login() {
  clearView()
  app.innerHTML = `<div class="login">${logo}<h1>登录控制台</h1><p>使用管理员分配的账号访问工作区</p>${form("登录", email, password)}</div>`
}
async function call(action, params = {}, signal) {
  const res = await fetch("/api/experimental/console/action", {
    method: "POST",
    signal,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ space: String(space), action, filter, page: String(page), ...params }),
  })
  const result = await res.json()
  if (signal?.aborted) return
  if (res.status === 401 && action !== "登录") {
    login()
    return
  }
  if (res.status === 403 && space && result.error?.message === "无工作区权限") {
    clearView()
    toast("访问权限已变化，正在刷新可用工作区")
    if (action === "读取") return call("读取")
    await refresh()
    return
  }
  if (!res.ok) throw Error(result.error.message)
  return result
}
async function refresh(provider) {
  probe?.abort()
  app.inert = true
  const data = await call("读取").finally(() => {
    app.inert = false
  })
  if (!data) return
  if (state && (state.user.email !== data.user.email || state.manager !== data.manager)) {
    clearView()
  }
  state = data
  space = data.active?.id || ""
  render(data, provider)
}
function render(s, provider) {
  const root = s.user.root
  const links = space
    ? ["概览", "用量预算", "API 密钥", "模型访问", "账单流水", ...(s.manager ? ["成员管理", "审计日志"] : [])]
    : root
      ? ["概览", "审计日志"]
      : ["概览"]
  const admin = root ? ["工作区与账号", "供应商与模型", "套餐与充值"] : []
  if (![...links, ...admin, "个人设置"].includes(tab)) tab = "概览"
  const nav = (items) =>
    items.map((x) => `<button data-tab="${x}" class="${x === tab ? "on" : ""}">${x}</button>`).join("")
  app.innerHTML = `<aside>${logo}<select id="space" aria-label="切换工作区">${s.spaces.map((x) => `<option value="${x.id}" ${x.id === space ? "selected" : ""}>${esc(x.name)}</option>`).join("") || "<option>尚无工作区</option>"}</select>
 <nav>${nav(links)}${root ? "<small>平台管理</small>" + nav(admin) : ""}</nav><div class="user">${nav(["个人设置"])}<p>${esc(s.user.email)}</p>${act("退出")}</div></aside>
 <main><header><div><small>${esc(s.active?.name || "棱镜")}　/　${s.active?.role || (root ? "平台管理员" : "未加入")}</small><h1>${tab}</h1></div><button class="soft" data-tab="${tab}">↻　刷新</button></header>${content(s)}</main>`
  $("#space").onchange = (e) => {
    space = e.target.value
    go("概览")
  }
  if (root && tab === "供应商与模型") manageProviders(s, provider)
  if (root && tab === "工作区与账号") manageDirectory(s)
  if (billingTabs.includes(tab)) manageBilling(s)
  manageRows()
  const selected = $("aside button.on")
  if (selected) selected.scrollIntoView({ block: "nearest", inline: "nearest" })
}
function ask({ title, body = "", fields = [], confirm = "确认", danger = false }) {
  const dialog = $("#action-dialog")
  if (dialog.open) return Promise.resolve(null)
  const label = (item) => {
    const { type = "text", name, options, value = "" } = item
    const attrs = `name="${esc(name)}" ${item.required === false ? "" : "required"}`
    const control = options
      ? `<select ${attrs}>${options.map((x) => `<option ${x === value ? "selected" : ""}>${esc(x)}</option>`).join("")}</select>`
      : `<input ${attrs} type="${type}" value="${esc(value)}" placeholder="${esc(item.placeholder)}"
        ${type === "number" ? `min="${item.min ?? 0}" max="${item.max ?? 100000000}" step="1"` : `minlength="${item.min ?? 1}" maxlength="${item.max ?? 100}"`}
        autocomplete="${type === "password" ? "new-password" : "off"}">`
    return `<label>${esc(item.label)}${control}</label>`
  }
  dialog.innerHTML = `<h2 id="action-title">${esc(title)}</h2><p id="action-body">${esc(body)}</p>
    <form>${fields.map(label).join("")}
    <footer><button class="soft" type="button" id="action-cancel">取消</button><button id="action-confirm" class="${danger ? "danger" : ""}">${esc(confirm)}</button></footer></form>`
  return new Promise((resolve) => {
    let result = null
    const form = dialog.querySelector("form")
    dialog.onclose = () => {
      dialog.replaceChildren()
      dialog.onclose = null
      resolve(result)
    }
    $("#action-cancel").onclick = () => dialog.close()
    form.onsubmit = (event) => {
      event.preventDefault()
      result = Object.fromEntries(new FormData(form))
      dialog.close()
    }
    dialog.showModal()
    ;(form.querySelector("input,select") || $(danger ? "#action-cancel" : "#action-confirm")).focus()
  })
}

const billingTabs = ["套餐与充值", "账单流水", "审计日志"]
function collection(title, desc, headers, rows, tools = "", empty = "暂无记录") {
  const search = rows.length
    ? `<input id="row-search" type="search" placeholder="搜索列表" aria-label="搜索列表"><small id="row-total">共 ${rows.length} 条</small>`
    : ""
  return `<section class="collection"><div class="row-tools"><h3>${title}</h3>${tools}</div>
    <p>${desc}</p><div class="row-tools">${search}</div>${table(headers, rows, empty)}
    <div id="row-empty" hidden class="empty">没有匹配的记录，请调整搜索条件</div></section>`
}
function manageRows() {
  const input = $("#row-search")
  if (!input) return
  const headers = [...document.querySelectorAll(".collection th")].map((x) => x.textContent)
  const rows = [...document.querySelectorAll(".collection tbody tr")]
  for (const row of rows) for (const cell of row.cells) cell.dataset.label = headers[cell.cellIndex]
  input.oninput = () => {
    const q = input.value.toLowerCase().trim()
    let n = 0
    for (const row of rows) {
      row.hidden = !row.textContent.toLowerCase().includes(q)
      if (!row.hidden) n++
    }
    $("#row-total").textContent = `${n} / ${rows.length} 条`
    $("#row-empty").hidden = !!n
    $(".collection .scroll").hidden = !n
  }
}
function content(s) {
  const info = s.info
  const root = s.user.root
  if (tab === "工作区与账号") return directoryPage(s)
  if (tab === "供应商与模型") return providerPage()
  if (billingTabs.includes(tab)) return billingPage(s)
  if (tab === "个人设置")
    return (
      box(
        "账号安全",
        `<p>${esc(s.user.email)} · ${root ? "平台管理员" : "普通账号"}</p>${root ? `<p>当前数据库 · ${s.database === "postgres" ? "PostgreSQL" : "SQLite"}</p>` : ""}` +
          act("修改密码"),
      ) +
      collection(
        "登录会话",
        "退出其他会话会断开其他浏览器和 OpenCode 客户端，保留独立的 API 密钥。",
        "来源 到期时间 状态",
        s.sessions.map((x) => [esc(x.kind), date(x.expires), tag(x.currentSession ? "当前会话" : "在线")]),
        s.sessions.length > 1 ? act("退出其他会话") : "",
      )
    )
  if (!info)
    return box(
      "开始使用",
      root ? '<button data-tab="工作区与账号">管理工作区 →</button>' : "请联系管理员，将你的邮箱加入工作区。",
    )
  if (tab === "用量预算") {
    return (
      box(
        "工作区月预算",
        `<strong>${number(s.spent)} <small>/ ${info.budget ? number(info.budget) : "不限"} 点</small></strong>
    ${info.budget ? `<progress value="${s.spent}" max="${info.budget}"></progress>` : ""}${root ? act("工作区预算") : ""}`,
        "已用点数包含已结算和预占。每月按 UTC 重置，下次重置为本地时间 " + date(s.reset),
      ) +
      collection(
        s.manager ? "成员预算" : "我的预算",
        "0 表示不限，达到预算后暂停新调用。",
        "成员 本月已用 月预算 剩余 操作",
        s.budgets.map((x) => {
          const edit = root || s.members.some((m) => m.email === x.email && m.role === "成员")
          return [
            esc(x.email),
            number(x.spent),
            x.budget ? number(x.budget) : "不限",
            x.budget ? number(Math.max(0, x.budget - x.spent)) : "—",
            edit ? act("成员预算", "email", x.email) : "只读",
          ]
        }),
      )
    )
  }
  if (tab === "成员管理")
    return collection(
      "工作区成员",
      "添加已有账号。仅平台管理员可调整工作区管理员。",
      "成员 角色 账号状态 操作",
      s.members.map((x) => {
        const edit = x.email !== s.user.email && !x.root && (root || x.role !== "管理员")
        const actions =
          (root && x.status === "正常" ? act("调整角色", "email", x.email) : "") + act("移除成员", "email", x.email)
        return [
          esc(x.email),
          x.root ? "平台管理员" : esc(x.role),
          tag(x.status, x.status === "正常"),
          edit ? actions : x.email === s.user.email ? "当前账号" : "受保护",
        ]
      }),
      `<button data-action="添加成员">添加成员</button>`,
    )
  if (tab === "模型访问")
    return collection(
      "模型权限",
      root ? "授权作用于整个工作区。已授权且启用的模型可通过客户端和 API 调用。" : "这里显示工作区已授权的模型。",
      "模型别名 点数/次 连接状态 工作区权限" + (root ? " 操作" : ""),
      s.models.map((x) => [
        esc(x.name),
        number(x.price),
        tag(!x.online ? "供应商停用" : x.enabled ? "启用" : "模型停用", x.enabled && x.online),
        tag(x.granted ? "已授权" : "未授权", x.granted),
        ...(root ? [act(x.granted ? "取消授权" : "授权", "model", x.name)] : []),
      ]),
      root ? '<button class="soft" data-tab="供应商与模型">管理模型</button>' : "",
      "暂无模型，请联系平台管理员配置授权",
    )
  if (tab === "API 密钥")
    return (
      collection(
        "API 密钥",
        "密钥继承当前工作区的模型权限，完整内容仅在生成时显示一次。",
        "用途 前缀 所属账号 状态 操作",
        s.keys.map((x) => [
          esc(x.name),
          esc(x.prefix) + "…",
          esc(x.email),
          tag(x.revoked ? "已撤销" : "有效", !x.revoked),
          x.revoked ? act("删除密钥", "id", x.id) : act("重命名密钥", "id", x.id) + act("撤销密钥", "id", x.id),
        ]),
        '<button data-action="生成密钥">生成密钥</button>',
        "还没有密钥，生成后请妥善保存。",
      ) + box("OpenAI 兼容地址", "<code>" + esc(location.origin) + "/v1</code>")
    )
  const valid = info.expires > Date.now()
  const models = s.models.filter((x) => x.granted && x.online && x.enabled)
  const warning = !valid
    ? "套餐未开通或已到期"
    : info.used >= info.quota
      ? "套餐次数已用完"
      : !models.length
        ? "暂无已启用的授权模型"
        : info.budget && s.spent >= info.budget
          ? "工作区预算已用完"
          : !models.some((x) => x.price <= info.balance)
            ? "余额不足"
            : ""
  const target =
    (!valid || info.used >= info.quota || warning === "余额不足") && root
      ? "套餐与充值"
      : !models.length
        ? "模型访问"
        : warning
          ? "用量预算"
          : "API 密钥"
  const recent = table(
    "时间 账号 类型或模型 点数 状态",
    s.ledger
      .slice(0, 6)
      .map((x) => [
        date(x.time),
        esc(x.email),
        esc(x.model || x.state),
        x.state === "已释放" ? 0 : number(x.amount),
        tag(x.state, !["冲正", "已释放", "预占"].includes(x.state)),
      ]),
    "充值或调用后将在此显示",
  )
  return `<div class="cards">
    <section><small>可用余额 · 点</small><strong>${number(info.balance)}</strong><small>本月用量 ${number(s.spent)} 点，含预占</small></section>
    <section><small>套餐已用 · 次</small><strong>${number(info.used)} <small>/ ${number(info.quota)}</small></strong><progress max="${info.quota || 1}" value="${info.used}"></progress></section>
    <section><small>当前订阅</small><strong>${esc(info.plan || "未开通")}</strong>${tag(info.plan ? (valid ? date(info.expires) + " 到期" : "已过期") : "等待开通", valid)}</section></div>
    <article><div><h2>${warning || "接入 OpenCode"}</h2><p>${models.length} 个可用模型 · ${s.keys.filter((x) => !x.revoked && x.email === s.user.email).length} 个个人密钥</p></div><button data-tab="${target}">${target} →</button></article>
    <section><div class="row-tools"><h3>最近流水</h3><button class="soft" data-tab="账单流水">查看全部</button></div>${recent}</section>`
}
async function operate(button, action, key, value) {
  const params = key ? { [key]: value } : {}
  const account = state.members.find((x) => x.email === value)
  const token = state.keys.find((x) => String(x.id) === value)
  const options = { title: action, confirm: action, body: "" }
  if (["生成密钥", "重命名密钥"].includes(action)) {
    options.body =
      "所属工作区为「" + state.info.name + "」。" + (token ? "变更用途不会更换密钥。" : "完整密钥只会显示一次。")
    options.fields = [{ label: "用途", name: "name", value: token?.name, placeholder: "如本地开发" }]
  } else if (action === "添加成员" || action === "调整角色") {
    const roles = state.user.root ? ["成员", "管理员"] : ["成员"]
    options.fields = [
      ...(account ? [] : [{ name: "email", label: "账号邮箱", type: "email" }]),
      { name: "role", label: "工作区角色", options: roles, value: account?.role },
    ]
    options.body = (account ? account.email + " · " : "") + "管理员可管理本区普通成员、预算和密钥，并查看账单与审计。"
    action = "设置成员"
    params.editing = account ? "1" : "0"
  } else if (action === "成员预算" || action === "工作区预算") {
    const current = value ? state.budgets.find((x) => x.email === value) : state.info
    options.body = (value || state.info.name) + " · 设置为 0 解除上限，不会清除当月已用额度。"
    options.fields = [{ name: "budget", label: "每月点数", type: "number", min: 0, value: current.budget }]
  } else if (action === "修改密码") {
    options.body = "修改后所有设备都需重新登录。"
    options.fields = ["password", "repeat"].map((name, i) => ({
      name,
      type: "password",
      label: i ? "确认新密码" : "新密码",
      min: 12,
      max: 256,
      placeholder: "12 至 256 位",
    }))
  } else if (action === "授权") {
    options.body = "向「" + state.info.name + "」的所有成员开放模型 " + value + "，调用会消耗工作区点数及套餐次数。"
  } else {
    const consequences = {
      移除成员: value + " 将失去本工作区的访问权，客户端凭据及 API 密钥失效。重新加入后保留预算和当月用量。",
      撤销密钥: "密钥「" + (token?.name || "") + "」将立即失效，使用该密钥的应用需要更换凭据。",
      删除密钥: "从列表移除已撤销的密钥「" + (token?.name || "") + "」，保留历史流水及审计记录。",
      取消授权: "工作区内所有成员将不能继续调用模型 " + value + "。",
      退出其他会话: "断开除当前页面所在会话外的所有登录，包括 OpenCode 客户端。",
    }
    if (!consequences[action]) return submit(button, action, params)
    options.body = consequences[action]
    options.danger = true
  }
  const fields = await ask(options)
  if (!fields || !button.isConnected) return
  if (action === "修改密码" && fields.password !== fields.repeat) return toast("输入的两次密码不一致，请重新输入")
  delete fields.repeat
  return submit(button, action, { ...params, ...fields })
}
function go(next) {
  tab = next
  page = 1
  filter = ""
  refresh().catch((e) => {
    space = state?.active?.id || ""
    if (state) {
      tab = "概览"
      render(state)
    }
    toast(e.message)
  })
}
async function submit(button, action, params) {
  button.disabled = true
  app.inert = true
  try {
    const result = await call(action, params)
    if (!result) return
    if (["退出", "修改密码"].includes(action)) return login()
    if (result.space) {
      space = result.space
      tab = "概览"
    }
    if (result.token) {
      $("#copy").textContent = "复制密钥"
      $("dialog code").textContent = result.token
      $("dialog").showModal()
    } else toast(action + "成功")
    if (action === "保存供应商") $("#provider-form").elements.key.value = ""
    await refresh(action === "保存供应商" ? params.name : action === "保存模型" ? params.provider : undefined).catch(
      () => toast(action + "已完成，请刷新查看最新记录"),
    )
  } catch (e) {
    toast(e.message)
  } finally {
    button.disabled = false
    app.inert = false
  }
}
app.onsubmit = (e) => {
  e.preventDefault()
  submit(e.target.querySelector("button"), e.target.dataset.action, Object.fromEntries(new FormData(e.target)))
}
app.onclick = (e) => {
  const d = e.target.dataset
  if (d.tab) return d.tab === tab ? refresh().catch((e) => toast(e.message)) : go(d.tab)
  if (d.action && e.target.tagName === "BUTTON") operate(e.target, d.action, d.field, d.value)
}
$("#close").onclick = () => $("dialog").close()
$("dialog").onclose = () => ($("dialog code").textContent = "")
$("#copy").onclick = async () => {
  try {
    await navigator.clipboard.writeText($("dialog code").textContent)
    $("#copy").textContent = "复制成功"
  } catch {
    $("#copy").textContent = "请手动复制"
  }
}
refresh().catch((e) => toast(e.message))
