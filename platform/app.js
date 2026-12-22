const $ = (s) => document.querySelector(s)
const app = $("#app")
const logo = `<div class="logo"><i>◈</i> 棱镜 <small>AGENT</small></div>`
let space = "",
  page = 1,
  filter = "",
  tab = "概览",
  state,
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
async function call(action, params = {}) {
  const res = await fetch("/api/experimental/console/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ space: String(space), action, filter, page: String(page), ...params }),
  })
  const result = await res.json()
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
async function refresh() {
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
  render(data)
}
function render(s) {
  const root = s.user.root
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
}
function content(s) {
  const info = s.info
  const name = input("name", "名称")
  const enabled = select("enabled", "状态", ["启用", "停用"])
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
  if (tab === "供应商与模型")
    return (
      box(
        "供应商",
        form("保存供应商", name, input("slot", "环境变量代号", "text", "如 DEV"), enabled) +
          table(
            "名称 代号 状态",
            s.providers.map((x) => [esc(x.name), esc(x.slot), x.enabled ? "启用" : "停用"]),
          ),
        "同名保存会更新配置。地址和密钥由部署人员设置。",
      ) +
      box(
        "模型目录",
        form(
          "保存模型",
          input("name", "模型别名"),
          select(
            "provider",
            "供应商",
            s.providers.map((x) => x.name),
          ),
          input("remote", "上游模型 ID"),
          input("price", "点数 / 次", "number"),
          enabled,
        ) +
          table(
            "别名 供应商 上游模型 单价 状态",
            s.catalog.map((x) => [esc(x.name), esc(x.provider), esc(x.remote), x.price, x.enabled ? "启用" : "停用"]),
          ),
        "同名保存会更新所有已授权工作区的路由和单价。",
      )
    )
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
    await refresh()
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
