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
const select = (k, title, items) =>
  `<label>${title}<select name="${k}" required>${items.map((x) => `<option value="${esc(x)}">${esc(x)}</option>`).join("") || '<option value="">暂无选项</option>'}</select></label>`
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
  if (res.status === 403 && space && action !== "登录") {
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
  if (!root && tab === "供应商与模型") tab = "概览"
  const links = space
    ? ["概览", "用量预算", "API 密钥", "模型访问", "账单流水", ...(s.manager ? ["成员管理", "审计日志"] : [])]
    : ["概览"]
  const admin = root ? ["工作区与账号", "供应商与模型", "套餐与充值"] : []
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
}
function content(s) {
  const info = s.info
  const name = input("name", "名称")
  const pager = (items) =>
    `<footer><button class="soft" data-page="-1" ${page === 1 ? "disabled" : ""}>上一页</button>${page}<button class="soft" data-page="1" ${items.length < 50 ? "disabled" : ""}>下一页</button></footer>`
  const bills = (items) =>
    table(
      "时间 流水号 账号 模型 点数 Tokens 状态",
      items.map((x) => [
        date(x.time),
        x.model
          ? `<details><summary>#${x.id} · ${esc(x.ref.split("-")[0])}</summary>${esc(x.ref)}<br>${esc(x.route)}<br>${x.closed ? date(x.closed) : "处理中"}</details>`
          : esc(x.ref),
        esc(x.email),
        esc(x.model || "—"),
        x.state === "已释放" ? `0（退回 ${-x.amount}）` : x.amount,
        number(x.tokens || 0),
        tag(x.state, x.state !== "已释放"),
      ]),
      "充值或调用模型后，流水会显示在这里",
    )
  if (tab === "个人设置")
    return box(
      "修改密码",
      form("修改密码", input("password", "新密码", "password", "至少 12 位")),
      "修改后所有会话将退出。",
    )
  if (tab === "工作区与账号")
    return (
      box("创建工作区", form("创建工作区", name), "创建后自动切换，可在成员管理中分配账号。") +
      box("创建账号", form("创建账号", email, password), "请通过安全渠道交付初始密码，并提示用户首次登录后修改。") +
      box(
        "平台账号",
        table(
          "邮箱 权限",
          s.accounts.map((x) => [esc(x.email), x.root ? "平台管理员" : "普通账号"]),
        ),
      )
    )
  if (tab === "供应商与模型" && s.user.root) return providerPage()
  if (tab === "套餐与充值")
    return (
      box(
        "套餐目录",
        form("保存套餐", name, input("days", "有效天数", "number"), input("quota", "调用次数", "number")) +
          table(
            "套餐 天数 次数",
            s.plans.map((x) => [esc(x.name), x.days, x.quota]),
          ),
        "同名更新仅影响后续开通。",
      ) +
      (info
        ? box(
            "订阅 · " + esc(info.name),
            form(
              "开通套餐",
              select(
                "name",
                "套餐",
                s.plans.map((x) => x.name),
              ),
            ),
            "立即替换当前订阅并重置已用次数。",
          ) +
          box(
            "余额 · " + number(info.balance) + " 点",
            form("手动充值", input("amount", "充值点数", "number"), input("ref", "外部流水号")),
            "仅供已核实收款的人工记账。相同工作区内流水号不可重复。",
          )
        : "")
    )
  if (!info)
    return box(
      "开始使用",
      s.user.root
        ? '<button data-tab="工作区与账号">创建第一个工作区 →</button>'
        : "请联系管理员，将你的邮箱加入工作区。",
    )
  if (tab === "用量预算") {
    const budget = '<label>每月点数<input name="budget" type="number" min="0" required></label>'
    return (
      box(
        "工作区 · 本月 " + number(s.spent) + " / " + (info.budget || "不限") + " 点",
        s.user.root ? form("工作区预算", budget) : "",
        "计入已结算与预占，0 表示不限。下次重置（本地时间） " + date(s.reset),
      ) +
      box(
        "成员用量",
        (s.manager
          ? form(
              "成员预算",
              select(
                "email",
                "成员邮箱",
                s.budgets
                  .filter((x) => s.user.root || s.members.find((m) => m.email === x.email)?.role === "成员")
                  .map((x) => x.email),
              ),
              budget,
            )
          : "") +
          table(
            "邮箱 本月已用 月预算",
            s.budgets.map((x) => [esc(x.email), x.spent, x.budget || "不限"]),
          ),
      )
    )
  }
  if (tab === "成员管理")
    return (
      box(
        "分配角色",
        form("设置成员", email, select("role", "工作区角色", s.user.root ? ["成员", "管理员"] : ["成员"])),
        "填写已有账号。仅平台管理员可任免管理员。移除会永久撤销本区密钥，重新加入保留月预算与当月用量。",
      ) +
      box(
        "成员",
        table(
          "邮箱 角色 操作",
          s.members.map((x) => [
            esc(x.email),
            x.role,
            x.email === s.user.email
              ? "当前账号"
              : x.root
                ? "平台管理员"
                : !s.user.root && x.role === "管理员"
                  ? "仅平台管理员可移除"
                  : act("移除成员", "email", x.email),
          ]),
        ),
      )
    )
  if (tab === "审计日志")
    return box(
      "操作记录",
      `<form data-action="查询"><input name="filter" value="${esc(filter)}" placeholder="邮箱、操作或对象"><button>查询</button></form>` +
        table(
          "时间 工作区ID 操作者 操作 对象",
          s.audit.map((x) => [date(x.time), x.space || "全局", esc(x.email), x.action, esc(x.target)]),
        ) +
        pager(s.audit),
    )
  if (tab === "账单流水")
    return box(
      "交易明细",
      bills(s.ledger) + pager(s.ledger),
      s.manager ? "包含当前工作区的所有流水。" : "仅显示本人调用。",
    )
  if (tab === "模型访问")
    return box(
      "模型权限",
      table(
        "模型别名 点数/次 状态 授权",
        s.models.map((x) => [
          esc(x.name),
          x.price,
          tag(x.enabled && x.online ? "已启用" : "已停用", x.enabled && x.online),
          s.user.root ? act(x.granted ? "取消授权" : "授权", "model", x.name) : "已授权",
        ]),
        "暂无模型，请联系平台管理员配置授权",
      ),
    )
  if (tab === "API 密钥")
    return (
      box(
        "创建个人密钥",
        form("生成密钥", input("name", "用途", "text", "如 OpenCode 本地开发")),
        "密钥继承此工作区的模型权限，完整内容只展示一次。",
      ) +
      box(
        "密钥列表",
        table(
          "用途 前缀 所属账号 状态 操作",
          s.keys.map((x) => [
            esc(x.name),
            x.prefix + "…",
            esc(x.email),
            tag(x.revoked ? "已撤销" : "有效", !x.revoked),
            x.revoked ? "—" : act("撤销密钥", "id", x.id),
          ]),
        ),
      ) +
      box("OpenAI 兼容地址", "<code>" + esc(location.origin) + "/v1</code>")
    )
  const valid = info.expires > Date.now()
  return (
    `<div class="cards"><section><small>可用余额 · 点</small><strong>${number(info.balance)}</strong>${tag("已扣除预占")}</section><section><small>套餐已用 · 次</small><strong>${number(info.used)} <small>/ ${number(info.quota)}</small></strong><progress max="${info.quota || 1}" value="${info.used}"></progress></section><section><small>当前订阅</small><strong>${esc(info.plan || "未开通")}</strong>${tag(info.plan ? (valid ? date(info.expires) + " 到期" : "已过期") : "等待开通", valid)}</section></div>
 <article><div><h2>接入 OpenCode</h2><p>当前已启用 ${s.models.filter((x) => x.granted && x.online && x.enabled).length} 个授权模型</p></div><button data-tab="API 密钥">管理 API 密钥 →</button></article>` +
    box("最近流水", bills(s.ledger.slice(0, 6)))
  )
}
function providerPage() {
  return `<div class="provider-grid">
  <section>
    <div class="provider-title"><h3>供应商连接</h3><span id="provider-mode" class="good"></span></div>
    <label>选择供应商<select id="provider-choice"><option value="">＋ 新增供应商</option></select></label>
    <form id="provider-form" autocomplete="off">
      <label class="wide">供应商名称<input name="name" maxlength="100" placeholder="例如 研发模型服务" required></label>
      <label>状态<select name="enabled"><option>启用</option><option>停用</option></select></label>
      <label class="full">API 基础地址<input name="url" type="url" placeholder="https://api.example.com/v1" spellcheck="false" required></label>
      <p class="full">填写 OpenAI 兼容的 HTTPS 地址，本机可用 HTTP。无需填写 /chat/completions。</p>
      <label class="full">API 密钥<input name="key" type="password" autocomplete="new-password" spellcheck="false" required></label>
      <p class="full" id="credential-note"></p>
      <div class="full provider-actions"><button type="button" id="probe" class="soft">测试连接</button><button>保存供应商</button></div>
    </form>
    <details id="legacy">
      <summary>使用服务器环境变量</summary>
      <p>沿用上方名称和状态。请先在服务器设置 UPSTREAM_DEV_URL 和 UPSTREAM_DEV_KEY，将 DEV 换成实际代号。</p>
      <form id="slot-form">
        <label>环境变量代号<input name="slot" placeholder="DEV" pattern="[A-Z0-9_]{1,40}" title="1 至 40 位大写字母、数字或下划线" required></label>
        <button class="soft">保存代号</button>
      </form>
    </details>
  </section>
  <section class="discovery">
    <div class="provider-title"><h3>上游模型</h3><button id="refresh-models" class="soft">刷新列表</button></div>
    <p>测试和刷新只请求 GET /models，不发送付费对话。最多显示 2,000 个模型，连通不代表所有模型都可调用。</p>
    <div id="probe-status" role="status"></div>
    <input type="search" id="remote-search" aria-label="筛选上游模型" placeholder="按模型 ID 筛选" disabled>
    <div id="remote-models" aria-label="上游模型列表"></div>
    <p>上游没有列表接口？保存供应商后可在下方手动录入模型。</p>
  </section>
  </div>
  <section id="catalog">
    <div class="provider-title"><h3>模型目录</h3><button class="soft" id="access-link"></button></div>
    <p>新模型需在「模型访问」中单独授权。修改已有模型将影响所有已授权的工作区。</p>
    <form id="model-form">
      <label>供应商<select name="provider" required><option value="">请选择供应商</option></select></label>
      <label>上游模型 ID<input name="remote" maxlength="100" spellcheck="false" placeholder="可手动填写" required></label>
      <label>模型别名<input name="name" maxlength="100" pattern="[A-Za-z0-9_.\\-]+" title="仅限英文、数字、点、下划线和短横线" placeholder="用于客户端调用" required></label>
      <label>点数 / 次<input name="price" type="number" min="1" max="100000000" value="1" required></label>
      <label>状态<select name="enabled"><option>启用</option><option>停用</option></select></label>
      <div class="provider-actions"><button type="button" id="cancel-edit" class="soft" hidden>取消编辑</button><button id="save-model">保存模型</button></div>
    </form>
    <div class="scroll"><table><thead><tr><th>别名</th><th>供应商</th><th>上游模型 ID</th><th>点数 / 次</th><th>状态</th><th>操作</th></tr></thead><tbody></tbody></table></div>
    <div id="empty-catalog" class="empty">还没有模型。选择上游模型或手动录入第一个模型。</div>
  </section>`
}

function manageProviders(s, selected) {
  const choose = $("#provider-choice")
  const connection = $("#provider-form")
  const fields = connection.elements
  const slot = $("#slot-form")
  const model = $("#model-form")
  const item = model.elements
  const search = $("#remote-search")
  const list = $("#remote-models")
  const status = $("#probe-status")
  const saved = () => s.providers.find((x) => x.name === choose.value)
  const normalized = (url) => url.trim().replace(/\/+$/, "")
  const supplied = () =>
    !!saved()?.configured && normalized(fields.url.value) === normalized(saved().url) && !fields.key.value
  const known = new Set(s.catalog.map((x) => x.name))
  const active = $("#access-link")
  active.textContent = space ? "前往模型授权 →" : "创建工作区 →"
  active.dataset.tab = space ? "模型访问" : "工作区与账号"
  for (const x of s.providers) {
    const label = x.name + " · " + (x.enabled ? "启用" : "停用") + (x.configured ? "" : " · 未配置")
    choose.add(new Option(label, x.name))
    item.provider.add(new Option(label, x.name))
  }

  let models = []
  let editing
  let dirty = false
  let previous = ""
  function resetList(message) {
    probe?.abort()
    models = []
    list.replaceChildren()
    search.value = ""
    search.disabled = true
    status.textContent = message
    status.className = ""
    $("#probe").disabled = $("#refresh-models").disabled = false
  }
  function credentials() {
    const current = saved()
    const same = current?.configured && normalized(fields.url.value) === normalized(current.url)
    fields.key.required = !same
    fields.key.placeholder = same ? "留空保留原密钥" : "请输入 API 密钥"
    $("#credential-note").textContent = !same
      ? current
        ? "更改地址或补全配置时必须重新输入密钥。"
        : "密钥由平台托管，保存后不再显示。"
      : current.managed
        ? "留空保留原密钥。更改地址时必须重新输入。"
        : "留空沿用环境变量。填写新密钥后将切换为平台托管。"
  }
  function selectProvider() {
    const current = saved()
    if (dirty && !confirm("放弃未保存的供应商配置？")) {
      choose.value = previous
      return false
    }
    previous = choose.value
    dirty = false
    connection.reset()
    slot.reset()
    fields.name.setCustomValidity("")
    fields.name.readOnly = !!current
    fields.name.value = current?.name || ""
    fields.url.value = current?.url || ""
    fields.enabled.value = current && !current.enabled ? "停用" : "启用"
    $("#provider-mode").textContent = !current ? "新增" : current.managed ? "平台托管" : "环境变量 · " + current.slot
    $("#legacy").hidden = !!current?.managed
    $("#legacy").open = false
    if (current && !current.managed) slot.elements.slot.value = current.slot
    if (!editing && !item.remote.value && !item.name.value) item.provider.value = choose.value
    credentials()
    resetList(current ? "配置不完整，请补充连接信息。" : "填写基础地址和密钥后，点击「测试连接」查看可用模型。")
    if (current?.configured) discover()
    return true
  }
  choose.onchange = selectProvider
  connection.oninput = (e) => {
    dirty = true
    fields.name.setCustomValidity("")
    if (e.target !== fields.url && e.target !== fields.key) return
    if (e.target === fields.url && saved()) fields.key.value = ""
    credentials()
    resetList("连接信息已更改，请重新测试。")
  }
  slot.oninput = () => (dirty = true)
  function validConnection() {
    credentials()
    return fields.url.reportValidity() && fields.key.reportValidity()
  }
  async function discover() {
    if (!validConnection()) return
    const stored = supplied()
    resetList("正在测试连接并获取模型…")
    $("#probe").disabled = $("#refresh-models").disabled = true
    probe = new AbortController()
    const signal = probe.signal
    try {
      const params = stored ? { name: choose.value } : { name: "", url: fields.url.value.trim(), key: fields.key.value }
      const result = await call("拉取模型", params, signal)
      if (!result || signal.aborted || !list.isConnected) return
      models = result.models
      status.className = "connected"
      status.textContent =
        `连接成功 · ${result.latencyMs} ms · ${number(models.length)} 个模型` +
        (stored ? "" : " · 仅预览，保存后可添加")
      search.disabled = !models.length
      showModels()
    } catch (error) {
      if (signal.aborted) return
      status.className = "failed"
      status.textContent = "获取模型失败，请检查地址、密钥或接口支持情况。" + error.message
    } finally {
      if (!signal.aborted) $("#probe").disabled = $("#refresh-models").disabled = false
    }
  }
  $("#probe").onclick = $("#refresh-models").onclick = discover
  function showModels() {
    const query = search.value.trim().toLowerCase()
    const rows = document.createDocumentFragment()
    const stored = supplied()
    const published = new Set(s.catalog.filter((x) => x.provider === choose.value).map((x) => x.remote))
    for (const id of models) {
      if (!id.toLowerCase().includes(query)) continue
      const row = document.createElement("div")
      const name = document.createElement("span")
      name.textContent = id
      const button = document.createElement("button")
      button.className = "soft"
      const exists = stored && published.has(id)
      button.disabled = !stored || exists || id.length > 100
      button.textContent = exists ? "已入目录" : id.length > 100 ? "超过 100 字符" : "选择"
      button.onclick = () => fillModel(null, id)
      row.append(name, button)
      rows.append(row)
    }
    if (!rows.childElementCount)
      rows.append(models.length ? "没有匹配的模型，请更换关键词。" : "上游未返回模型，可手动录入。")
    list.replaceChildren(rows)
  }
  search.oninput = showModels
  function fillModel(existing, remote) {
    if (
      (editing || item.remote.value || item.name.value || item.price.value !== "1") &&
      !confirm("放弃当前模型表单的修改？")
    )
      return
    editing = existing
    model.reset()
    item.name.setCustomValidity("")
    item.name.readOnly = !!existing
    item.provider.value = existing?.provider || choose.value
    item.remote.value = existing?.remote || remote || ""
    item.enabled.value = existing && !existing.enabled ? "停用" : "启用"
    item.price.value = existing?.price ?? 1
    const base =
      remote
        ?.replace(/[^\w.-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 100) || "model"
    let alias = base
    for (let i = 2; known.has(alias); i++) {
      const suffix = "-" + i
      alias = base.slice(0, 100 - suffix.length) + suffix
    }
    item.name.value = existing?.name || (remote ? alias : "")
    $("#save-model").textContent = existing ? "保存修改" : "保存模型"
    $("#cancel-edit").hidden = !existing
    model.scrollIntoView({ block: "nearest" })
    if (existing) item.remote.focus()
    else item.name.focus()
  }
  $("#cancel-edit").onclick = () => fillModel(null)
  item.name.oninput = () => item.name.setCustomValidity("")
  item.provider.onchange = () => {
    choose.value = item.provider.value
    if (!selectProvider()) item.provider.value = editing?.provider || previous
  }
  $("#empty-catalog").hidden = !!s.catalog.length
  $("#catalog .scroll").hidden = !s.catalog.length
  for (const x of s.catalog) {
    const row = $("#catalog tbody").insertRow()
    for (const text of [x.name, x.provider, x.remote, x.price]) row.insertCell().textContent = text
    const tag = document.createElement("span")
    tag.className = x.enabled ? "good" : "off"
    tag.textContent = x.enabled ? "启用" : "停用"
    row.insertCell().append(tag)
    const button = document.createElement("button")
    button.className = "soft"
    button.textContent = "编辑"
    button.onclick = () => fillModel(x)
    row.insertCell().append(button)
  }
  function save(e) {
    e.preventDefault()
    e.stopPropagation()
    const form = e.target
    const button = form.querySelector("button:not([type=button])")
    if (form === model) {
      const data = Object.fromEntries(new FormData(model))
      if (!editing && known.has(data.name.trim())) {
        item.name.setCustomValidity("别名已存在，请更换别名或在目录中点击编辑。")
        return item.name.reportValidity()
      }
      if (editing && !confirm("确认修改「" + editing.name + "」？路由、单价和状态会应用到所有已授权工作区。")) return
      if (dirty && !confirm("保存模型后将丢弃尚未保存的供应商配置，继续吗？")) return
      return submit(button, "保存模型", { ...data, editing: editing ? "1" : "0" })
    }
    const name = fields.name.value.trim()
    if (!saved() && s.providers.some((x) => x.name === name))
      fields.name.setCustomValidity("名称已存在，请从上方选择该供应商进行编辑。")
    if (!fields.name.reportValidity()) return
    if (form === connection && !validConnection()) return
    if (saved() && !confirm("确认修改「" + name + "」的连接配置？所有使用该供应商的模型都会受影响。")) return
    if (
      form === slot &&
      (fields.key.value || fields.url.value !== (saved()?.url || "")) &&
      !confirm("仅保存环境变量代号，将舍弃上方输入的地址和密钥。继续吗？")
    )
      return
    if ((editing || item.remote.value || item.name.value) && !confirm("保存供应商后会清空当前模型表单，继续吗？"))
      return
    const params =
      form === slot
        ? { name, slot: slot.elements.slot.value.trim(), enabled: fields.enabled.value }
        : {
            name,
            url: fields.url.value.trim(),
            key: fields.key.value,
            enabled: fields.enabled.value,
            editing: saved() ? "1" : "0",
          }
    return submit(button, "保存供应商", params)
  }
  connection.onsubmit = slot.onsubmit = model.onsubmit = save
  if (selected && s.providers.some((x) => x.name === selected)) choose.value = selected
  selectProvider()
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
  if (
    ["撤销密钥", "移除成员", "开通套餐", "手动充值", "取消授权"].includes(action) &&
    !confirm("确认在「" + state.active.name + "」执行" + action + "？")
  )
    return
  button.disabled = true
  app.inert = true
  try {
    if (action === "查询") {
      filter = params.filter
      page = 1
      return await refresh()
    }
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
    await refresh(action === "保存供应商" ? params.name : action === "保存模型" ? params.provider : undefined)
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
  if (d.tab) return go(d.tab)
  if (d.page) {
    page += Number(d.page)
    return refresh().catch((e) => toast(e.message))
  }
  if (d.action && e.target.tagName === "BUTTON") submit(e.target, d.action, { [d.field]: d.value })
}
$("#close").onclick = () => $("dialog").close()
$("dialog").onclose = () => ($("dialog code").textContent = "")
$("#copy").onclick = async () => {
  await navigator.clipboard.writeText($("dialog code").textContent)
  $("#copy").textContent = "复制成功"
}
refresh().catch((e) => toast(e.message))
