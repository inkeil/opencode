function providerPage() {
  return `<section id="providers" class="catalog-panel" hidden>
    <div class="provider-title">
      <h3>已保存供应商 <small id="provider-count"></small></h3>
      <button id="new-provider" class="soft">＋ 新增供应商</button>
    </div>
    <div class="catalog-filters">
      <input type="search" id="provider-search" aria-label="搜索供应商" placeholder="搜索供应商名称、基础地址或代号">
      <select id="provider-status" aria-label="供应商状态"><option value="">全部状态</option><option>启用</option><option>停用</option><option>未配置</option></select>
    </div>
    <div class="scroll"><table><thead><tr><th>名称</th><th>API 基础地址</th><th>关联模型</th><th>状态</th><th>操作</th></tr></thead><tbody></tbody></table></div>
    <div id="empty-providers" class="empty" hidden>没有匹配的供应商，请调整筛选条件。</div>
  </section>
  <div class="provider-grid" id="provider-editor">
  <section>
    <div class="provider-title"><h3>供应商连接</h3><span id="provider-mode" class="good"></span></div>
    <label>选择供应商<select id="provider-choice"><option value="">＋ 新增供应商</option></select></label>
    <form id="provider-form" autocomplete="off">
      <label class="wide">供应商名称<input name="name" maxlength="100" placeholder="例如 研发模型服务" required></label>
      <label>状态<select name="enabled"><option>启用</option><option>停用</option></select></label>
      <label class="full">API 基础地址<input name="url" type="url" placeholder="https://api.example.com/v1" spellcheck="false" required></label>
      <p class="full">填写 OpenAI 兼容的基础地址，保留接口路径（如 /v1），去掉 /chat/completions。公网须用 HTTPS。HTTP 仅限本机或运维已批准的内网地址。</p>
      <label class="full">鉴权方式<select name="auth"><option value="bearer">API 密钥（Bearer）</option><option value="none">无鉴权</option></select></label>
      <label class="full">API 密钥<input name="key" type="password" autocomplete="new-password" spellcheck="false" required></label>
      <p class="full" id="credential-note"></p>
      <div class="full provider-actions"><button type="button" id="probe" class="soft">测试连接</button><button>保存供应商</button></div>
    </form>
    <details id="legacy">
      <summary>使用服务器环境变量</summary>
      <p>沿用上方名称和状态，使用服务器中的 Bearer 密钥。请先设置 UPSTREAM_DEV_URL 和 UPSTREAM_DEV_KEY，将 DEV 换成实际代号。</p>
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
    <div class="provider-actions">
      <p>保存供应商后即可手动录入，无需等待模型列表。</p>
      <button id="manual-model" class="soft" disabled>手动录入模型</button>
    </div>
    <input type="search" id="remote-search" aria-label="筛选上游模型" placeholder="按模型 ID 筛选" disabled>
    <div id="remote-models" aria-label="上游模型列表"></div>
    <div id="batch-tools" class="provider-actions" hidden>
      <span id="batch-count" role="status"></span>
      <button id="batch-pick" class="soft" title="跳过已入目录的模型，最多选取前 100 个">选中筛选结果</button>
      <button id="batch-clear" class="soft">清空</button>
      <button id="batch-open" disabled>批量导入</button>
    </div>
  </section>
  </div>
  <section id="batch-review" class="catalog-panel" hidden>
    <div class="provider-title"><h3>确认导入 <small id="batch-source"></small></h3><button class="soft" id="batch-back">返回选择</button></div>
    <p>已生成不重名的别名，默认每次 1 点，可逐条修改。导入后模型启用，请到「模型访问」单独授权。任一条失败都不会写入目录。</p>
    <div class="batch-default">
        <label>统一单价（点 / 次）<input id="batch-price" type="number" min="1" max="100000000" value="1" required></label>
        <button type="button" id="batch-apply" class="soft">应用到全部</button>
      </div>
    <form id="batch-form">
      <div class="scroll"><table><thead><tr><th>上游模型 ID</th><th>模型别名</th><th>点数 / 次</th><th>操作</th></tr></thead><tbody></tbody></table></div>
      <div class="provider-actions"><p id="batch-error" role="alert"></p><button id="batch-submit">确认导入</button></div>
    </form>
  </section>
  <section id="catalog" class="catalog-panel">
    <div class="provider-title"><h3>模型目录</h3><button class="soft" id="access-link"></button></div>
    <p>上游模型 ID 要与接口一致。客户端使用模型别名，仅限英文、数字、点、下划线和短横线。新模型请在「模型访问」中授权，修改已有模型将影响所有已授权的工作区。</p>
    <form id="model-form">
      <label>供应商<select name="provider" required><option value="">请选择供应商</option></select></label>
      <label>上游模型 ID<input name="remote" maxlength="100" spellcheck="false" placeholder="可手动填写" required></label>
      <label>模型别名<input name="name" maxlength="100" pattern="[A-Za-z0-9_.\\-]+" title="仅限英文、数字、点、下划线和短横线" placeholder="用于客户端调用" required></label>
      <label>点数 / 次<input name="price" type="number" min="1" max="100000000" value="1" required></label>
      <label>状态<select name="enabled"><option>启用</option><option>停用</option></select></label>
      <div class="provider-actions"><button type="button" id="cancel-edit" class="soft" hidden>取消编辑</button><button id="save-model">保存模型</button></div>
    </form>
    <div class="catalog-filters">
      <input type="search" id="model-search" aria-label="搜索模型目录" placeholder="搜索模型别名或上游 ID">
      <select id="model-provider" aria-label="筛选供应商"><option value="">全部供应商</option></select>
      <select id="model-status" aria-label="模型状态"><option value="">全部状态</option><option>启用</option><option>停用</option><option>未授权</option></select>
      <small id="model-count" role="status"></small>
    </div>
    <div class="scroll"><table><thead><tr><th>别名</th><th>供应商</th><th>上游模型 ID</th><th>点数 / 次</th><th>授权工作区</th><th>状态</th><th>操作</th></tr></thead><tbody></tbody></table></div>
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
  const sameConnection = () => {
    const current = saved()
    return (
      !!current?.configured &&
      normalized(fields.url.value) === normalized(current.url) &&
      fields.auth.value === (current.auth || "bearer")
    )
  }
  const supplied = () => sameConnection() && !fields.key.value
  const parameters = () => ({
    url: fields.url.value.trim(),
    auth: fields.auth.value,
    ...(fields.auth.value === "none" ? {} : { key: fields.key.value }),
  })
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
  let customAlias = false
  let dirty = false
  let previous = ""
  let modelSource = ""
  const chosen = new Map()
  const review = $("#batch-review")
  const batch = $("#batch-form")
  const modelProvider = $("#model-provider")
  for (const p of s.providers) modelProvider.add(new Option(p.name, p.name))

  function button(label, click, danger = false) {
    const control = document.createElement("button")
    control.type = "button"
    control.className = danger ? "soft catalog-delete" : "soft"
    control.textContent = label
    control.onclick = click
    return control
  }
  function aliasFor(id, used) {
    const base =
      id
        .replace(/[^\w.-]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 100) || "model"
    let name = base
    for (let i = 2; used.has(name); i++) {
      const end = "-" + i
      name = base.slice(0, 100 - end.length) + end
    }
    return name
  }
  const modelDraft = () =>
    editing || item.remote.value || item.name.value || item.price.value !== "1" || item.enabled.value !== "启用"
  function unsaved(skip = "") {
    const drafts = []
    if (dirty && skip !== "provider") drafts.push("供应商配置")
    if (modelDraft() && skip !== "model") drafts.push("模型表单")
    if (chosen.size && skip !== "batch") drafts.push("批量选择")
    return drafts.length ? "\n继续会清空未保存的" + drafts.join("、") + "。" : ""
  }
  async function change(action, params, message, next = choose.value) {
    if (app.inert || !choose.isConnected) return
    app.inert = true
    let done = false
    try {
      const result = await call(action, params)
      if (!result) return
      done = true
      if (action === "批量导入模型") resetBatch()
      await refresh(next)
      toast(message)
    } catch (error) {
      if (done) return toast("更改已保存，页面刷新失败。请手动刷新后核对。")
      if (action === "批量导入模型") $("#batch-error").textContent = error.message
      else toast(error.message)
    } finally {
      app.inert = false
    }
  }
  function related(name) {
    modelProvider.value = name
    $("#model-search").value = ""
    $("#model-status").value = ""
    drawCatalog(false)
    $("#catalog .catalog-filters").scrollIntoView({ block: "center" })
  }
  async function rowAction(x, provider, remove) {
    const type = provider ? "供应商" : "模型"
    const verb = remove ? "删除" : x.enabled ? "停用" : "启用"
    const count = provider ? x.modelCount : x.grantCount
    const label = "「" + x.name + "」"
    if (provider && remove && count) {
      const result = await ask({
        title: "请先处理关联模型",
        body: `${label}仍关联 ${count} 个模型。请在模型目录中将这些模型改用其他供应商，或删除模型后再删除供应商。`,
        confirm: "查看关联模型",
      })
      if (result) related(x.name)
      return
    }
    const impact = provider
      ? remove
        ? "此操作将移除连接配置，无法撤销。服务器上的环境变量不受影响。"
        : `这会影响 ${count} 个关联模型。${x.enabled ? "停用后将无法通过此供应商发起新调用。" : "已启用且已授权的模型将恢复使用此连接。"}`
      : remove
        ? `删除会一并撤销 ${count} 个工作区的授权，无法撤销。有请求正在处理时暂不能删除。`
        : `此模型已授权 ${count} 个工作区。${x.enabled ? "停用后将无法发起新调用，已有授权会保留。" : "已授权工作区可在供应商启用后调用。"}`
    const ok = await ask({
      title: verb + type,
      body: `确定${verb}${label}吗？${impact}${unsaved()}`,
      confirm: verb,
      danger: remove || !!x.enabled,
    })
    if (!ok) return
    const params = remove ? { name: x.name } : { name: x.name, enabled: verb }
    if (remove && !provider) params.grantCount = String(count)
    const next = remove && provider && x.name === choose.value ? "" : choose.value
    await change(remove ? "删除" + type : type + "状态", params, type + "已" + verb, next)
  }
  function drawCatalog(provider) {
    const panel = provider ? $("#providers") : $("#catalog")
    const prefix = provider ? "#provider-" : "#model-"
    const q = $(prefix + "search")
      .value.trim()
      .toLowerCase()
    const mode = $(prefix + "status").value
    const collection = provider ? s.providers : s.catalog
    const matches = collection.filter((x) => {
      const text = provider ? [x.name, x.url, x.slot] : [x.name, x.remote]
      if (!text.join(" ").toLowerCase().includes(q)) return false
      if (!provider && modelProvider.value && x.provider !== modelProvider.value) return false
      if (mode === "未配置") return !x.configured
      if (mode === "未授权") return !x.grantCount
      return !mode || (x.enabled ? "启用" : "停用") === mode
    })
    $(prefix + "count").textContent = `${matches.length} / ${collection.length} ${provider ? "家" : "个模型"}`
    panel.querySelector(".scroll").hidden = !matches.length
    const empty = panel.querySelector(".empty")
    empty.hidden = !!matches.length
    if (!provider)
      empty.textContent = collection.length ? "没有匹配的模型，请调整筛选条件。" : "选择上游模型或手动录入第一个模型。"
    const captions = [...panel.querySelectorAll("th")].map((th) => th.textContent)
    const body = panel.querySelector("tbody")
    body.replaceChildren()
    for (const x of matches) {
      const row = body.insertRow()
      row.insertCell().textContent = x.name
      if (provider) {
        row.insertCell().textContent = x.url || "地址未配置"
        const cell = row.insertCell()
        if (x.modelCount) cell.append(button(x.modelCount + " 个", () => related(x.name)))
        else cell.textContent = "0 个"
      } else {
        for (const value of [x.provider, x.remote, x.price, x.grantCount]) row.insertCell().textContent = value
      }
      const tag = document.createElement("span")
      tag.className = x.enabled ? "good" : "off"
      tag.textContent = x.enabled ? "启用" : "停用"
      const stateCell = row.insertCell()
      stateCell.append(tag)
      const source = provider ? x : s.providers.find((p) => p.name === x.provider)
      if (!source?.configured || (!provider && !source.enabled)) {
        const note = document.createElement("small")
        note.textContent = !source?.configured ? "未配置" : "供应商停用"
        stateCell.append(note)
      }
      const actions = row.insertCell()
      actions.className = "catalog-actions"
      const edit = button("编辑", () => (provider ? editProvider(x.name) : fillModel(x)))
      const view = button("查看", () => {
        if (row.nextElementSibling?.classList.contains("catalog-detail")) {
          row.nextElementSibling.remove()
          view.textContent = "查看"
          view.setAttribute("aria-expanded", "false")
          return
        }
        const detail = body.insertRow(row.sectionRowIndex + 1)
        detail.className = "catalog-detail"
        const cell = detail.insertCell()
        cell.colSpan = row.cells.length
        view.textContent = "收起"
        view.setAttribute("aria-expanded", "true")
        if (provider) {
          const storage = x.managed ? "平台托管" : "环境变量 · " + x.slot
          const auth = x.auth === "none" ? "无鉴权" : "API 密钥（Bearer）"
          cell.textContent = `${storage}　${x.configured ? auth : "请补全连接信息"}　${x.modelCount} 个关联模型`
          if (x.modelCount) cell.append(button("查看关联模型", () => related(x.name)))
        } else {
          const grant = s.models.find((m) => m.name === x.name)?.granted
          const current = space ? `当前工作区${grant ? "已授权" : "未授权"}` : "请先创建工作区"
          cell.textContent = `${x.provider} · ${x.remote}　每次 ${x.price} 点　${x.grantCount} 个工作区已授权，${current}`
          const link = button(active.textContent, () => go(active.dataset.tab))
          cell.append(link)
        }
      })
      view.setAttribute("aria-expanded", "false")
      actions.append(
        edit,
        view,
        button(x.enabled ? "停用" : "启用", () => rowAction(x, provider, false)),
        button("删除", () => rowAction(x, provider, true), true),
      )
      for (let i = 1; i < row.cells.length - 2; i++) row.cells[i].dataset.caption = captions[i]
    }
  }
  $("#providers").hidden = !s.providers.length
  $("#provider-search").oninput = $("#provider-status").onchange = () => drawCatalog(true)
  $("#model-search").oninput = $("#model-status").onchange = modelProvider.onchange = () => drawCatalog(false)
  $("#new-provider").onclick = () => editProvider("")
  drawCatalog(true)
  drawCatalog(false)
  async function editProvider(name) {
    if (!(await selectProvider(name))) return
    $("#provider-editor").scrollIntoView({ block: "start" })
    if (name) fields.url.focus()
    else fields.name.focus()
  }
  function resetList(message) {
    probe?.abort()
    resetBatch()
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
    fields.key.disabled = fields.auth.value === "none"
    if (fields.key.disabled) fields.key.value = ""
    $("#manual-model").disabled = !supplied()
    if (fields.key.disabled) {
      fields.key.required = false
      fields.key.placeholder = "无须填写"
      $("#credential-note").textContent = "请求不会发送 Authorization 头。仅在上游允许匿名访问时使用。"
      return
    }
    const same = sameConnection()
    fields.key.required = !same
    fields.key.placeholder = same ? "留空保留原密钥" : "请输入 API 密钥"
    $("#credential-note").textContent = !same
      ? current
        ? "更改地址、启用密钥鉴权或补全配置时必须重新输入密钥。"
        : "密钥由平台托管，保存后不再显示。"
      : current.managed
        ? "留空保留原密钥。更改地址时必须重新输入。"
        : "留空沿用环境变量。填写新密钥后将切换为平台托管。"
  }
  async function selectProvider(name) {
    choose.value = previous
    if (dirty || chosen.size) {
      const confirm = await ask({
        title: "切换供应商",
        body: "未保存的供应商配置和批量选择将清空。模型表单中的修改仍会保留。",
        confirm: "继续",
      })
      if (!confirm) return false
    }
    previous = name
    choose.value = name
    const current = saved()
    dirty = false
    connection.reset()
    slot.reset()
    fields.name.setCustomValidity("")
    fields.name.readOnly = !!current
    fields.name.value = current?.name || ""
    fields.url.value = current?.url || ""
    fields.auth.value = current?.auth || "bearer"
    fields.enabled.value = current && !current.enabled ? "停用" : "启用"
    $("#provider-mode").textContent = !current ? "新增" : current.managed ? "平台托管" : "环境变量 · " + current.slot
    $("#legacy").hidden = !!current?.managed
    $("#legacy").open = false
    if (current && !current.managed) slot.elements.slot.value = current.slot
    if (!modelDraft()) item.provider.value = choose.value
    modelSource = item.provider.value
    credentials()
    resetList(
      current ? "配置不完整，请补充连接信息。" : "填写基础地址并选择鉴权方式后，点击「测试连接」查看可用模型。",
    )
    if (current?.configured) discover()
    return true
  }
  choose.onchange = () => selectProvider(choose.value)
  connection.oninput = (e) => {
    dirty = true
    fields.name.setCustomValidity("")
    if (e.target !== fields.url && e.target !== fields.key && e.target !== fields.auth) return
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
    if (
      chosen.size &&
      !(await ask({ title: "重新拉取模型", body: "刷新列表会清空已选模型和批量修改。", confirm: "继续刷新" }))
    )
      return
    const stored = supplied()
    resetList("正在测试连接并获取模型…")
    $("#probe").disabled = $("#refresh-models").disabled = true
    probe = new AbortController()
    const signal = probe.signal
    try {
      const params = stored ? { name: choose.value, auth: fields.auth.value } : { name: "", ...parameters() }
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
      status.textContent = "获取模型列表失败。" + error.message
    } finally {
      if (!signal.aborted) $("#probe").disabled = $("#refresh-models").disabled = false
    }
  }
  $("#probe").onclick = $("#refresh-models").onclick = discover
  function updateBatch() {
    $("#batch-count").textContent = `已选 ${chosen.size} / 100`
    $("#batch-open").disabled = $("#batch-clear").disabled = !chosen.size
    $("#batch-pick").disabled = chosen.size >= 100 || !list.querySelector("input:not(:disabled):not(:checked)")
    if (!chosen.size) review.hidden = true
    if (!review.hidden) renderBatch()
  }
  function resetBatch() {
    chosen.clear()
    review.hidden = true
    $("#batch-tools").hidden = true
    $("#batch-error").textContent = ""
    batch.querySelector("tbody").replaceChildren()
  }
  function addRemote(id) {
    const used = new Set(known)
    for (const entry of chosen.values()) used.add(entry.name)
    chosen.set(id, { remote: id, name: aliasFor(id, used), price: "1" })
  }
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
      const exists = stored && published.has(id)
      const apply = button(exists ? "已入目录" : id.length > 100 ? "超过 100 字符" : "选择", () => fillModel(null, id))
      apply.disabled = !stored || exists || id.length > 100
      if (stored) {
        const check = document.createElement("input")
        check.type = "checkbox"
        check.value = id
        check.setAttribute("aria-label", "批量选择 " + id)
        check.disabled = apply.disabled
        check.checked = chosen.has(id)
        check.onchange = () => {
          if (check.checked && chosen.size >= 100) {
            check.checked = false
            return toast("每次最多导入 100 个模型。")
          }
          if (check.checked) addRemote(id)
          else chosen.delete(id)
          updateBatch()
        }
        row.append(check)
      }
      row.append(name, apply)
      rows.append(row)
    }
    if (!rows.childElementCount)
      rows.append(models.length ? "没有匹配的模型，请更换关键词。" : "上游未返回模型，可手动录入。")
    list.replaceChildren(rows)
    $("#batch-tools").hidden = !stored || !models.length
    updateBatch()
  }
  search.oninput = showModels
  $("#batch-pick").onclick = () => {
    const controls = list.querySelectorAll("input:not(:disabled):not(:checked)")
    for (const check of controls) {
      if (chosen.size >= 100) {
        toast("已达到 100 个上限，其他模型可分批导入。")
        break
      }
      check.checked = true
      addRemote(check.value)
    }
    updateBatch()
  }
  $("#batch-clear").onclick = async () => {
    if (!review.hidden && !(await ask({ title: "清空选择", body: "已编辑的别名和单价也会清空。", confirm: "清空" })))
      return
    resetBatch()
    showModels()
  }
  $("#batch-open").onclick = () => {
    review.hidden = false
    renderBatch()
    review.scrollIntoView({ block: "start" })
  }
  $("#batch-back").onclick = () => {
    review.hidden = true
    $("#batch-tools").scrollIntoView({ block: "center" })
  }
  $("#batch-apply").onclick = () => {
    const price = $("#batch-price")
    if (!price.reportValidity()) return
    for (const entry of chosen.values()) entry.price = price.value
    renderBatch()
  }
  function validateBatch() {
    const seen = new Set(known)
    let message = ""
    for (const input of batch.querySelectorAll("input[data-alias]")) {
      const conflict = seen.has(input.value)
      input.setCustomValidity(conflict ? "此别名与目录或本批其他模型重复，请修改。" : "")
      if (conflict) message = "存在重复别名，请修改标出的别名。"
      seen.add(input.value)
    }
    $("#batch-error").textContent = message
  }
  function renderBatch() {
    $("#batch-source").textContent = `${choose.value} · ${chosen.size} 个模型`
    $("#batch-submit").textContent = `确认导入 ${chosen.size} 个模型`
    const body = batch.querySelector("tbody")
    body.replaceChildren()
    for (const entry of chosen.values()) {
      const row = body.insertRow()
      row.insertCell().textContent = entry.remote
      const alias = document.createElement("input")
      alias.setAttribute("aria-label", entry.remote + " 模型别名")
      alias.dataset.alias = ""
      alias.maxLength = 100
      alias.required = true
      alias.title = item.name.title
      alias.pattern = item.name.pattern
      alias.value = entry.name
      alias.oninput = () => {
        entry.name = alias.value
        validateBatch()
      }
      const aliasCell = row.insertCell()
      aliasCell.dataset.caption = "模型别名"
      aliasCell.append(alias)
      const price = document.createElement("input")
      price.setAttribute("aria-label", entry.remote + " 单价")
      price.type = "number"
      price.min = "1"
      price.max = "100000000"
      price.required = true
      price.value = entry.price
      price.oninput = () => (entry.price = price.value)
      const priceCell = row.insertCell()
      priceCell.dataset.caption = "点数 / 次"
      priceCell.append(price)
      row.insertCell().append(
        button("移除", () => {
          chosen.delete(entry.remote)
          showModels()
        }),
      )
    }
    validateBatch()
  }
  batch.onsubmit = async (event) => {
    event.preventDefault()
    event.stopPropagation()
    if (!chosen.size || !supplied()) return
    const reminder = unsaved("batch")
    const count = chosen.size
    const confirm = await ask({
      title: "批量导入模型",
      body: `向「${choose.value}」导入 ${count} 个启用的模型。${saved().enabled ? "" : "供应商目前处于停用状态。"}导入后需单独授权工作区。${reminder}`,
      confirm: "导入",
    })
    if (confirm)
      await change(
        "批量导入模型",
        { provider: choose.value, models: [...chosen.values()] },
        `已导入 ${count} 个模型，请在「模型访问」中授权。`,
      )
  }
  async function fillModel(existing, remote) {
    if (modelDraft() && !(await ask({ title: "重置模型表单", body: "已有的模型表单内容将被替换。", confirm: "继续" })))
      return
    editing = existing
    customAlias = false
    model.reset()
    item.name.setCustomValidity("")
    item.name.readOnly = !!existing
    item.provider.value = existing?.provider || choose.value
    modelSource = item.provider.value
    item.remote.value = existing?.remote || remote || ""
    item.enabled.value = existing && !existing.enabled ? "停用" : "启用"
    item.price.value = existing?.price ?? 1
    item.name.value = existing?.name || (remote ? aliasFor(remote, known) : "")
    $("#save-model").textContent = existing ? "保存修改" : "保存模型"
    $("#cancel-edit").hidden = !existing
    model.scrollIntoView({ block: "nearest" })
    if (existing || !remote) item.remote.focus()
    else item.name.focus()
  }
  $("#manual-model").onclick = () => fillModel(null)
  $("#cancel-edit").onclick = () => fillModel(null)
  item.remote.oninput = () => {
    if (editing || customAlias) return
    const id = item.remote.value.trim()
    item.name.value = id ? aliasFor(id, known) : ""
    item.name.setCustomValidity("")
  }
  item.name.oninput = () => {
    customAlias = !!item.name.value
    item.name.setCustomValidity("")
  }
  item.provider.onchange = async () => {
    if (!(await selectProvider(item.provider.value))) item.provider.value = modelSource
    modelSource = item.provider.value
  }
  async function save(e) {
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
      const reminder = unsaved("model")
      if (editing || reminder) {
        const body = editing
          ? `修改「${editing.name}」的路由、单价和状态将影响已授权的 ${editing.grantCount} 个工作区。`
          : "模型保存后，请到「模型访问」中授权。"
        if (!(await ask({ title: "保存模型", body: body + reminder, confirm: "保存" }))) return
      }
      return submit(button, "保存模型", { ...data, editing: editing ? "1" : "0" })
    }
    const name = fields.name.value.trim()
    if (!saved() && s.providers.some((x) => x.name === name))
      fields.name.setCustomValidity("名称已存在，请从上方选择该供应商进行编辑。")
    if (!fields.name.reportValidity()) return
    if (form === connection && !validConnection()) return
    const current = saved()
    const legacy =
      form === slot && (fields.auth.value === "none" || fields.key.value || fields.url.value !== (current?.url || ""))
    const impact = current ? `「${name}」的连接配置将应用到 ${current.modelCount} 个关联模型。` : ""
    const reminder = unsaved("provider")
    if (current || legacy || reminder) {
      const warning = legacy
        ? "仅保存环境变量代号，上方的地址和鉴权设置将被舍弃。"
        : current && form === connection && fields.auth.value === "none" && current.auth !== "none"
          ? "保存后将停止向该供应商发送密钥。重新启用密钥鉴权时需再次填写。"
          : ""
      const body = impact + warning + reminder
      if (!(await ask({ title: "保存供应商", body: body.trim(), confirm: "保存" }))) return
    }
    const params = {
      name,
      enabled: fields.enabled.value,
      editing: current ? "1" : "0",
      ...(form === slot ? { slot: slot.elements.slot.value.trim() } : parameters()),
    }
    return submit(button, "保存供应商", params)
  }
  connection.onsubmit = slot.onsubmit = model.onsubmit = save
  selectProvider(s.providers.some((x) => x.name === selected) ? selected : "")
}
