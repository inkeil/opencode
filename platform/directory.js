function directoryPage(s) {
  function list(type, label, placeholder) {
    const count = s[type].filter((x) => x.status === "已删除").length
    return `<section class="directory" data-directory="${type}">
      <div class="dir-tools">
        <h3>${label}<small aria-live="polite"></small></h3>
        <input type="search" aria-label="搜索${label}" placeholder="${placeholder}" maxlength="100">
        <select aria-label="筛选${label}状态">
          <option value="">未删除</option><option>正常</option><option>停用</option>
          <option value="已删除">已删除（${count}）</option>
        </select>
        <button type="button" data-dir-action="创建${label}">创建${label}</button>
      </div>
      <div class="dir-list"></div>
    </section>`
  }
  return list("workspaces", "工作区", "搜索名称或编号") + list("accounts", "账号", "搜索邮箱")
}

function manageDirectory(s) {
  const controls = []
  for (const section of app.querySelectorAll("[data-directory]")) {
    const type = section.dataset.directory
    const workspace = type === "workspaces"
    const label = workspace ? "工作区" : "账号"
    const records = s[type]
    const search = section.querySelector("input")
    const status = section.querySelector("select")
    const list = section.querySelector(".dir-list")
    controls.push({ type, search, status })

    function row(item) {
      const id = item.id ?? item.email
      const normal = item.status === "正常"
      const deleted = item.status === "已删除"
      const button = (text, action, danger = false) =>
        `<button type="button" class="dir-link${danger ? " dir-delete" : ""}" data-dir-action="${action}" data-target="${esc(id)}">${esc(text)}</button>`
      const actions = []
      if (item.root || item.email === s.user.email) {
        actions.push(item.email === s.user.email ? button("修改密码", "个人设置") : "受保护")
      } else {
        if (!deleted) actions.push(workspace ? button("重命名", "重命名工作区") : button("重置密码", "重置密码"))
        if (!normal) actions.push(button("恢复", "恢复" + label))
        if (!deleted && !item.managed) {
          if (normal) actions.push(button("停用", "停用" + label))
          actions.push(button("删除", "删除" + label, true))
        }
      }
      const end = [tag(item.status, normal), `<div class="dir-actions">${actions.join("")}</div>`]
      if (!workspace) {
        const role = item.root ? "平台管理员" : item.managed ? "工作区管理员" : "普通账号"
        return [
          esc(item.email) + (item.email === s.user.email ? "<small>当前账号</small>" : ""),
          role + (item.managed && !item.root ? "<small>调为成员后可停用或删除</small>" : ""),
          number(item.memberships),
          number(item.activeKeys),
          ...end,
        ]
      }
      const current = s.active?.id === item.id
      const name = normal ? button(item.name, "成员管理") : esc(item.name)
      const expires = item.expires && date(item.expires).split(" ")[0]
      const plan = item.plan
        ? esc(item.plan) + `<small>${expires} ${item.expires <= Date.now() ? "已到期" : "到期"}</small>`
        : "未开通"
      return [
        name + `<small>#${item.id}${current ? " · 当前工作区" : ""}</small>`,
        number(item.members),
        plan,
        number(item.balance),
        ...end,
      ]
    }

    function renderList() {
      const query = search.value.trim().toLowerCase()
      const matches = records.filter((x) => {
        if (status.value ? x.status !== status.value : x.status === "已删除") return false
        const text = workspace ? x.name + " #" + x.id : x.email
        return text.toLowerCase().includes(query)
      })
      section.querySelector("h3 small").textContent = number(matches.length)
      const titles = workspace ? "工作区 成员 套餐 余额（点） 状态 操作" : "邮箱 权限 关联工作区 有效密钥 状态 操作"
      const empty = query || status.value ? "没有符合筛选条件的" + label : "暂无" + label
      list.innerHTML = table(titles, matches.map(row), empty)
      const scroll = list.querySelector(".scroll")
      if (scroll) {
        scroll.tabIndex = 0
        scroll.setAttribute("aria-label", label + "列表")
        const headers = titles.split(" ")
        for (const cell of scroll.querySelectorAll("td")) cell.dataset.title = headers[cell.cellIndex]
      }
    }
    search.oninput = status.onchange = renderList
    renderList()

    section.onclick = async (event) => {
      const button = event.target.closest("[data-dir-action]")
      if (!button || button.disabled) return
      const { dirAction: action, target } = button.dataset
      if (action === "个人设置") return go(action)
      if (action === "成员管理") {
        space = target
        return go(action)
      }
      const item = records.find((x) => String(x.id ?? x.email) === target)
      const title = item ? "「" + (item.name ?? item.email) + "」" : ""
      const creating = action.startsWith("创建")
      const restoring = action.startsWith("恢复")
      const deleting = action.startsWith("删除")
      const password = {
        name: "password",
        label: "新密码",
        type: "password",
        min: 12,
        max: 256,
        placeholder: "12 至 256 位",
      }
      const options = { title: action, body: "", confirm: action }
      if (action === "创建工作区" || action === "重命名工作区") {
        options.fields = [{ name: "name", label: "工作区名称", value: item?.name ?? "", max: 100 }]
        options.body = creating ? "创建后可在成员管理中分配账号。" : "成员、余额和历史账单保持不变。"
      } else if (action === "创建账号") {
        options.fields = [
          { name: "email", label: "邮箱", type: "email", max: 100 },
          { ...password, label: "初始密码" },
        ]
        options.body = "创建后需将账号加入工作区。请提醒用户首次登录后修改密码。"
      } else if (action === "重置密码") {
        options.fields = [password]
        options.body = title + " 将在所有设备上退出。现有 API 密钥不受影响。"
      } else if (restoring) {
        options.body = "恢复" + title + "后将直接启用，保留原有成员关系。已撤销的密钥不会恢复。"
      } else {
        options.danger = true
        const scope = workspace
          ? `涉及 ${item.members} 名成员，余额 ${number(item.balance)} 点。该工作区的客户端连接将断开。`
          : `关联 ${item.memberships} 个工作区，该账号将在所有设备上退出。`
        const impact = item.activeKeys ? `将永久撤销 ${item.activeKeys} 个 API 密钥。` : ""
        const note = deleting ? "成员关系和账单会保留，可从「已删除」恢复。" : "重新启用后可继续使用。"
        options.body = action + title + "？" + scope + impact + note
      }
      button.disabled = true
      try {
        const fields = await ask(options)
        if (!fields || !section.isConnected) return
        if (creating || action === "重命名工作区") {
          const name = workspace ? fields.name.trim() : fields.email.trim().toLowerCase()
          const duplicate = records.find((x) => (x.name ?? x.email) === name)
          if (duplicate) {
            if (duplicate.status === "已删除") return toast("该" + label + "已删除，请在「已删除」列表恢复")
            return toast(duplicate === item ? "请输入不同的新名称" : "该" + label + "已存在")
          }
        }
        const params = creating ? fields : { ...fields, ...(workspace ? { targetId: target } : { email: target }) }
        app.inert = true
        const result = await call(action, params)
        if (!result) return
        if (result.resetSpace) space = ""
        if (result.space) space = result.space
        toast(action + "成功")
        await refresh()
        for (const filter of controls) {
          if (type === filter.type && (creating || restoring)) continue
          const next = app.querySelector(`[data-directory="${filter.type}"]`)
          if (!next) continue
          const input = next.querySelector("input")
          next.querySelector("select").value = filter.status.value
          input.value = filter.search.value
          input.dispatchEvent(new Event("input"))
        }
      } catch (error) {
        toast(error.message)
      } finally {
        app.inert = false
        button.disabled = false
      }
    }
  }
}
