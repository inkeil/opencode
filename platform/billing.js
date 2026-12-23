function billingPage(s) {
  const info = s.info
  const root = !!s.user.root
  const plans = s.plans || []
  const button = (op, title, value = "", kind = "soft") =>
    `<button type="button" class="${kind}" data-bill="${op}" data-id="${esc(value)}">${title}</button>`
  const wrap = (html) => `<div class="billing">${html}</div>`
  if (tab === "套餐与充值") {
    if (!root) return ""
    const active = info?.expires > Date.now()
    const selected = plans.find((p) => p.name === info?.plan)
    const cards = info
      ? `<div class="bill-cards">
        <section><div class="bill-title"><h3>当前订阅</h3>${tag(active ? "生效中" : info.plan ? "已到期" : "未开通", active)}</div>
        <strong>${esc(info.plan || "尚未选择套餐")}</strong>
        <p>${info.plan ? `${date(info.expires)} 到期 · 已用 ${number(info.used)} / ${number(info.quota)} 次` : "从下方目录开通套餐后即可调用已授权模型。"}</p>
        ${info.plan && !selected ? "<p>原套餐已下架，现有权益保留至到期。</p>" : ""}
        <div class="bill-actions">${selected ? button("renew", "续订套餐", selected.name, "") : ""}
          ${active ? button("end", "终止套餐", "", "soft bill-danger") : ""}</div></section>
        <section><h3>工作区可用余额</h3><strong>${number(info.balance)} <small>点</small></strong>
        <p>余额已扣除预占点数。充值仅登记平台点数，纠错请从原充值记录发起冲正。</p>
        <div class="bill-actions">${button("credit", "手动充值", "", "")}${button("credits", "查看充值记录")}</div></section>
        </div>`
      : box("订阅与余额", '<button data-tab="工作区与账号">创建工作区</button>', "可先配置套餐，创建工作区后再开通。")
    return wrap(
      cards +
        `<section><div class="bill-title"><h3>套餐目录</h3>${button("create", "新增套餐", "", "")}</div>
      <p>目录适用于所有工作区。编辑后的天数与次数仅在下次开通或续订时生效。</p>` +
        table(
          "套餐名称 有效期 调用次数 生效工作区 操作",
          plans.map((p) => [
            esc(p.name),
            `${number(p.days)} 天`,
            `${number(p.quota)} 次`,
            number(p.subscribers),
            `<div class="bill-actions">${info && p !== selected ? button("start", active ? "切换套餐" : "开通套餐", p.name) : ""}
          ${button("edit", "编辑", p.name)}${button("delete", "删除", p.name, "soft bill-danger")}</div>`,
          ]),
          "暂无套餐，新增后即可为工作区开通",
        ) +
        "</section>",
    )
  }

  const audit = tab === "审计日志"
  if (audit && !s.manager) return ""
  const q = filter.startsWith("billing?") ? new URLSearchParams(filter.slice(8)) : new URLSearchParams({ q: filter })
  const local = (key) => {
    if (!q.get(key)) return ""
    const d = new Date(Number(q.get(key)) - (key === "until" ? 1 : 0))
    if (!Number.isFinite(d.valueOf())) return ""
    return [d.getFullYear(), d.getMonth() + 1, d.getDate()].map((n) => String(n).padStart(2, "0")).join("-")
  }
  const option = (key, value, label) =>
    `<option value="${value}" ${q.get(key) === value ? "selected" : ""}>${label}</option>`
  const status = audit
    ? root
      ? `<label>范围<select name="scope"><option value="">全部范围</option>
      ${option("scope", "workspace", "当前工作区")}${option("scope", "global", "全局")}</select></label>`
      : ""
    : `<label>状态<select name="state"><option value="">全部状态</option>${["充值", "冲正", "已结算", "预占", "已释放"].map((v) => option("state", v, v)).join("")}</select></label>`
  const total = audit ? s.auditTotal : s.ledgerTotal
  const pages = Math.max(1, Math.ceil(total / s.billingPageSize))
  const pager = `<footer><small>共 ${number(total)} 条</small>
    <button type="button" class="soft" data-bill="page" data-id="${page - 1}" ${page <= 1 ? "disabled" : ""}>上一页</button>
    <span>${page} / ${pages}</span>
    <button type="button" class="soft" data-bill="page" data-id="${page + 1}" ${page >= pages ? "disabled" : ""}>下一页</button></footer>`
  const desc = audit
    ? root
      ? "当前工作区及全局操作，按最新记录排序。"
      : "仅列出当前工作区的操作。"
    : `${s.manager ? "当前工作区的全部流水。" : "仅显示本人的流水。"}导出包含筛选出的所有页，省略账号、外部流水号和上游路由。`
  const header = `<section><div class="bill-title"><h3>${audit ? "操作记录" : "交易明细"}</h3>
    ${!audit && total ? button("export", "导出 CSV") : ""}</div><p>${desc}</p>
    <form class="bill-filter">
      <label>关键词<input type="search" name="q" maxlength="100" placeholder="${audit ? "邮箱、操作、对象" : "流水号、邮箱、模型"}" value="${esc(q.get("q"))}"></label>
      ${status}<label>开始日期<input type="date" name="from" value="${local("from")}" min="1970-01-02"></label>
      <label>结束日期<input type="date" name="until" value="${local("until")}" min="1970-01-02"></label>
      <button>查询</button>${button("reset", "重置")}</form>`
  const empty = filter ? "没有匹配的记录，请调整筛选条件" : "暂无记录"
  if (audit)
    return wrap(
      header +
        table(
          "时间 范围 操作者 操作 对象",
          s.audit.map((x) => [
            date(x.time),
            x.space ? `工作区 #${x.space}` : "全局",
            esc(x.email),
            esc(x.action),
            esc(x.target),
          ]),
          empty,
        ) +
        pager +
        "</section>",
    )
  const stats = s.ledgerStats
  const summary = `<div class="bill-summary">筛选合计 <span>净充值 <b>${number(stats.credit)}</b> 点</span>
    <span>已结算 <b>${number(stats.debit)}</b> 点</span><span>预占 <b>${number(stats.held)}</b> 点</span></div>`
  const rows = s.ledger.map((x) => [
    date(x.time),
    `<details><summary>#${x.id} · ${esc(x.model ? x.ref.split("-")[0] : x.ref)}</summary>
      ${x.model ? `${esc(x.ref)}<br>` : ""}${x.route ? esc(x.route) + "<br>" : ""}
      ${x.closed ? date(x.closed) : x.state === "预占" ? "处理中" : x.state === "冲正" ? "原充值 #" + esc(x.ref.slice(2)) : "已入账"}</details>`,
    esc(x.email),
    esc(x.model || "—"),
    x.state === "已释放" ? `0（退回 ${number(-x.amount)}）` : (x.amount > 0 ? "+" : "") + number(x.amount),
    number(x.tokens || 0),
    tag(x.state, !["预占", "冲正", "已释放"].includes(x.state)) +
      (x.reversal ? `<br><small>已冲正 #${x.reversal}</small>` : ""),
    ...(root ? [x.state === "充值" && !x.reversal ? button("reverse", "冲正", x.id, "soft bill-danger") : "—"] : []),
  ])
  return wrap(
    header +
      summary +
      table("时间 流水号 账号 模型 点数 Tokens 状态" + (root ? " 操作" : ""), rows, empty) +
      pager +
      "</section>",
  )
}

function manageBilling(s) {
  const panel = document.querySelector(".billing")
  if (!panel) return
  const info = s.info
  const workspace = String(s.active?.id || "")
  const query = async (value, next = 1, target = tab) => {
    const previous = [filter, page, tab]
    filter = value
    page = next
    tab = target
    try {
      await refresh()
    } catch (err) {
      if (panel.isConnected) [filter, page, tab] = previous
      throw err
    }
  }
  panel.onsubmit = (event) => {
    event.preventDefault()
    event.stopPropagation()
    const fields = new FormData(event.target)
    const q = new URLSearchParams()
    for (const [key, value] of fields) {
      if (!value.trim()) continue
      if (key === "from" || key === "until") {
        const d = new Date(value + "T00:00:00")
        if (key === "until") d.setDate(d.getDate() + 1)
        q.set(key, String(d.valueOf()))
      } else q.set(key, value.trim())
    }
    if (q.has("from") && q.has("until") && Number(q.get("from")) >= Number(q.get("until")))
      return toast("开始日期不能晚于结束日期")
    query(q.size ? "billing?" + q : "").catch((err) => toast(err.message))
  }

  async function download(button) {
    const selected = filter
    const quote = (value) => {
      const str = String(value ?? "")
      const unsafe = typeof value === "string" && /^[\s\u0000-\u001f\uFEFF]*[=+\-@＝＋－＠]/u.test(str)
      return '"' + (unsafe ? "'" : "") + str.replaceAll('"', '""') + '"'
    }
    const csv = ["流水ID,时间(UTC),模型,点数变动,Tokens,状态,对应冲正ID,完成时间(UTC)"]
    let max
    let total
    for (let n = 1; ; n++) {
      const result = await call("读取", { space: workspace, filter: selected, page: String(n), ledgerMaxId: max })
      if (!result || !panel.isConnected) return
      if (
        String(result.active?.id || "") !== workspace ||
        result.user.email !== s.user.email ||
        result.manager !== s.manager
      )
        throw Error("账号或权限已变更，请刷新后重新导出")
      total ??= result.ledgerTotal
      if (!total) return toast("没有可导出的账单")
      if (!result.ledger.length || total !== result.ledgerTotal) throw Error("账单已变化，请重新导出")
      max ??= result.ledger[0].id
      for (const x of result.ledger)
        csv.push(
          [
            x.id,
            new Date(x.time).toISOString(),
            x.model,
            x.state === "已释放" ? 0 : x.amount,
            x.tokens || 0,
            x.state,
            x.reversal,
            x.closed ? new Date(x.closed).toISOString() : "",
          ]
            .map(quote)
            .join(","),
        )
      if (csv.length - 1 >= total) break
      button.textContent = `导出中 ${csv.length - 1} / ${total}`
    }
    const file = new Blob(["\uFEFF", csv.join("\r\n")], { type: "text/csv;charset=utf-8" })
    const link = document.createElement("a")
    link.href = URL.createObjectURL(file)
    link.download = `账单-${workspace}-${Date.now()}.csv`
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 30000)
    toast(`已导出 ${total} 条账单`)
  }

  async function change(op, id) {
    const plan = s.plans?.find((p) => p.name === id)
    const terms = plan && `${plan.days}/${plan.quota}`
    const expires = info?.expires
    const active = expires > Date.now()
    const org = `「${info?.name}」`
    const save = async (action, data) => {
      if (!panel.isConnected || String(space) !== workspace) return
      const result = await call(action, { ...data, space: workspace })
      if (!result) return
      toast(`${action}成功`)
      if (panel.isConnected) await refresh().catch(() => toast(`${action}已完成，请刷新查看最新记录`))
    }
    if (op === "create" || op === "edit") {
      const fields = await ask({
        title: plan ? `编辑套餐「${plan.name}」` : "新增套餐",
        body: "套餐名称用于识别订阅，创建后固定。修改天数和次数不会改变已开通的权益。",
        fields: [
          ...(plan ? [] : [{ name: "name", label: "套餐名称", required: true }]),
          {
            name: "days",
            label: "有效天数",
            type: "number",
            min: 1,
            max: 3650,
            value: plan?.days ?? 30,
            required: true,
          },
          {
            name: "quota",
            label: "调用次数",
            type: "number",
            min: 1,
            max: 100000000,
            value: plan?.quota ?? 1000,
            required: true,
          },
        ],
        confirm: "保存套餐",
      })
      if (fields)
        await save("保存套餐", { ...fields, name: plan?.name ?? fields.name, editing: plan ? "1" : "0", terms })
      return
    }
    if (op === "delete") {
      if (
        await ask({
          title: `删除套餐「${plan.name}」？`,
          danger: true,
          confirm: "删除套餐",
          body: `删除后不能再开通或续订。当前有 ${plan.subscribers} 个工作区正在使用，原有权益保留到期，历史记录保留。`,
        })
      )
        await save("删除套餐", { name: plan.name, terms })
      return
    }
    if (op === "credit") {
      const fields = await ask({
        title: `为${org}手动充值`,
        body: "仅登记平台点数。请填写唯一的外部流水号，避免重复入账。",
        fields: [
          { name: "amount", label: "充值点数", type: "number", min: 1, max: 100000000, required: true },
          { name: "ref", label: "外部流水号", required: true },
        ],
        confirm: "核对充值",
      })
      if (
        fields &&
        (await ask({
          title: "确认充值",
          confirm: "确认入账",
          body: `将为${org}增加 ${number(Number(fields.amount))} 点。外部流水号为 ${fields.ref}。`,
        }))
      )
        await save("手动充值", fields)
      return
    }
    if (op === "reverse") {
      const row = s.ledger.find((x) => String(x.id) === id)
      const fields = await ask({
        title: `冲正充值 #${id}`,
        danger: true,
        confirm: "确认全额冲正",
        body: `从${org}扣回 ${number(row.amount)} 点，对应 ${row.ref}。保留原流水并新增冲正记录。此操作仅能执行一次，不能撤销。`,
        fields: [{ name: "reason", label: "冲正原因（记入审计）", required: true }],
      })
      if (fields) await save("冲正充值", { id, reason: fields.reason })
      return
    }
    if (op === "end") {
      if (
        await ask({
          title: `立即终止${org}的订阅？`,
          danger: true,
          confirm: "终止套餐",
          body: `「${info.plan}」将立即失效，剩余 ${number(info.quota - info.used)} 次清零，所有成员将暂停调用。保留余额、流水和审计记录。`,
        })
      )
        await save("终止套餐", { expires })
      return
    }
    const renew = op === "renew"
    const action = renew ? "续订套餐" : "开通套餐"
    const effect =
      renew && active
        ? `从 ${date(expires)} 起顺延，保留已用次数并增加调用额度。`
        : active
          ? `立即替换「${info.plan}」，原套餐剩余次数清零。`
          : "立即生效，重新计算有效期和调用次数。"
    if (
      await ask({
        title: `${action} · ${org}`,
        body: `「${plan.name}」有效期 ${plan.days} 天，含 ${number(plan.quota)} 次调用。${effect}余额不变。`,
        danger: active && !renew,
        confirm: action,
      })
    )
      await save(action, { name: plan.name, expires, terms })
  }
  panel.onclick = async (event) => {
    const button = event.target.closest("[data-bill]")
    if (!button || button.disabled) return
    event.stopPropagation()
    const op = button.dataset.bill
    const id = button.dataset.id
    const title = button.textContent
    button.disabled = true
    try {
      if (op === "page") await query(filter, Number(id))
      else if (op === "reset") await query("")
      else if (op === "credits") await query("billing?state=充值", 1, "账单流水")
      else if (op === "export") await download(button)
      else if (s.user.root) await change(op, id)
    } catch (err) {
      toast(err.message)
    } finally {
      button.disabled = false
      button.textContent = title
    }
  }
}
