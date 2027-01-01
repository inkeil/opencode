import { useState } from "react"
import { Building2, ChevronRight, Plus, RotateCcw, ShieldCheck, Users } from "lucide-react"
import { useConsole } from "./context"
import { Badge, Button, Empty, Field, Modal, Notice, Panel, Search, num } from "./ui"

export default function Directory() {
  const { s } = useConsole()
  if (!s.user.root) return <Empty title="需要平台管理员权限" />
  return (
    <div className="space-y-5">
      <DirectoryList workspace records={s.workspaces} />
      <DirectoryList records={s.accounts} />
    </div>
  )
}

function DirectoryList({ workspace, records }) {
  const { s, act, busy, go, switchSpace, confirm } = useConsole()
  const [query, setQuery] = useState("")
  const [status, setStatus] = useState("")
  const [draft, setDraft] = useState(null)
  const label = workspace ? "工作区" : "账号"
  const Icon = workspace ? Building2 : Users
  const commercial = s.billingMode === "commercial"
  const term = query.trim().toLowerCase()
  const rows = records.filter((item) => {
    if (status ? status !== item.status : item.status === "已删除") return false
    return (workspace ? item.name + " #" + item.id : item.email + " " + (item.campusId || ""))
      .toLowerCase()
      .includes(term)
  })
  const titles = workspace
    ? ["工作区", "成员", ...(commercial ? ["套餐", "余额（点）"] : []), "状态", "操作"]
    : ["账号", "权限", "关联工作区", "有效密钥", "状态", "操作"]

  function clear() {
    setQuery("")
    setStatus("")
  }

  async function change(item, verb) {
    const title = verb + label
    const restore = verb === "恢复"
    const name = workspace ? item.name + " #" + item.id : item.campusId || item.email
    const scope = workspace
      ? "该工作区有 " +
        num(item.members) +
        " 名成员" +
        (commercial ? "，余额 " + num(item.balance) + " 点" : "") +
        "。所有客户端与该工作区的连接将断开。"
      : "该账号关联 " + num(item.memberships) + " 个工作区，将在所有设备上退出登录。"
    const keys = item.activeKeys ? "将永久撤销 " + num(item.activeKeys) + " 个 API 密钥。" : ""
    const note = verb === "删除" ? "成员关系和用量记录将保留，可在「已删除」列表中恢复。" : "可随时恢复使用。"
    const body = restore
      ? "恢复后将立即启用，保留原有成员关系。已撤销的 API 密钥不会恢复。"
      : scope + keys + "\n" + note
    if (!(await confirm({ title, body: "「" + name + "」\n" + body, confirm: title, danger: !restore }))) return
    const result = await act(title, workspace ? { targetId: String(item.id) } : { email: item.email }, title + "成功")
    if (result && restore) clear()
  }

  function actions(item) {
    if (!item.campus && item.email === s.user.email)
      return (
        <Button variant="link" size="sm" onClick={() => go("个人设置")}>
          修改密码
        </Button>
      )
    if (item.root) return <span className="text-xs text-slate-500">受保护</span>
    const normal = item.status === "正常"
    const deleted = item.status === "已删除"
    return (
      <div className="flex items-center justify-end gap-1">
        {!deleted && !item.campus && (
          <Button variant="link" size="sm" disabled={busy} onClick={() => setDraft(item)}>
            {workspace ? "重命名" : "重置密码"}
          </Button>
        )}
        {!normal && (
          <Button size="sm" variant="link" disabled={busy} onClick={() => change(item, "恢复")}>
            <RotateCcw size={13} />
            恢复
          </Button>
        )}
        {!deleted && !item.managed && (
          <>
            {normal && (
              <Button variant="ghost" size="sm" disabled={busy} onClick={() => change(item, "停用")}>
                停用
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="text-red-600 hover:bg-red-50"
              disabled={busy}
              onClick={() => change(item, "删除")}
            >
              删除
            </Button>
          </>
        )}
      </div>
    )
  }

  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          <Icon size={17} className="text-slate-500" />
          {label}
          <Badge>
            <span aria-live="polite">{num(rows.length)}</span>
          </Badge>
        </span>
      }
      actions={
        <>
          <Search
            value={query}
            onChange={setQuery}
            maxLength={100}
            className="w-full sm:w-52"
            placeholder={workspace ? "搜索工作区名称或编号" : "搜索邮箱或校园账号"}
          />
          <select
            className="w-auto"
            aria-label={"筛选" + label + "状态"}
            value={status}
            onChange={(e) => setStatus(e.target.value)}
          >
            <option value="">未删除</option>
            <option>正常</option>
            <option>停用</option>
            <option value="已删除">已删除（{num(records.filter((x) => x.status === "已删除").length)}）</option>
          </select>
          <Button disabled={busy} onClick={() => setDraft({})}>
            <Plus size={16} />
            创建{label}
          </Button>
        </>
      }
    >
      {!rows.length ? (
        term || status ? (
          <Empty
            title={"没有符合筛选条件的" + label}
            action={
              <Button variant="secondary" onClick={clear}>
                清除筛选
              </Button>
            }
          />
        ) : (
          <Empty
            title={"暂无" + label}
            description={workspace ? "创建工作区后，即可在成员管理中添加账号。" : "创建账号后，可将其加入工作区。"}
          />
        )
      ) : (
        <div className="max-h-[32rem] overflow-auto" tabIndex={0} role="region" aria-label={label + "列表"}>
          <table className="max-sm:min-w-0! max-sm:block">
            <thead className="sticky top-0 z-10 max-sm:sr-only">
              <tr>
                {titles.map((title) => (
                  <th key={title} scope="col" className="last:text-right">
                    {title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="max-sm:block">
              {rows.map((item) => (
                <tr
                  key={item.id ?? item.email}
                  className="max-sm:grid max-sm:grid-cols-2 max-sm:gap-y-2.5 max-sm:border-t max-sm:border-slate-100 max-sm:p-4 max-sm:[&>td]:border-none max-sm:[&>td]:p-0 max-sm:[&>td]:first:col-span-2 max-sm:[&>td]:last:col-span-2"
                >
                  {workspace ? (
                    <>
                      <td className="sm:min-w-32">
                        {item.status === "正常" ? (
                          <button
                            className="inline-flex max-w-full items-center gap-1 text-left font-semibold text-emerald-700 hover:underline"
                            title="管理成员"
                            disabled={busy}
                            onClick={() => switchSpace(String(item.id), "成员管理")}
                          >
                            <span className="wrap-anywhere">{item.name}</span>
                            <ChevronRight size={14} className="shrink-0" />
                          </button>
                        ) : (
                          <span className="font-medium">{item.name}</span>
                        )}
                        <div className="mt-0.5 text-xs text-slate-500">
                          #{item.id}
                          {s.active?.id === item.id && " · 当前工作区"}
                        </div>
                      </td>
                      <td>
                        <span className="text-slate-500 sm:hidden">成员　</span>
                        {num(item.members)}
                      </td>
                      {commercial && (
                        <>
                          <td>
                            <span className="text-slate-500 sm:hidden">套餐　</span>
                            {item.plan || "未开通"}
                            {item.plan && item.expires > 0 && (
                              <div
                                className={
                                  "mt-0.5 text-xs whitespace-nowrap " +
                                  (item.expires <= Date.now() ? "text-amber-700" : "text-slate-500")
                                }
                              >
                                {new Date(item.expires).toLocaleDateString("zh-CN")}{" "}
                                {item.expires <= Date.now() ? "已到期" : "到期"}
                              </div>
                            )}
                          </td>
                          <td>
                            <span className="text-slate-500 sm:hidden">余额　</span>
                            {num(item.balance)}
                            <span className="sm:hidden"> 点</span>
                          </td>
                        </>
                      )}
                    </>
                  ) : (
                    <>
                      <td className="font-medium sm:min-w-36">
                        {item.campus ? (
                          <>
                            <div className="flex flex-wrap items-center gap-2">
                              <Badge tone="blue">校园身份</Badge>
                              <span className="wrap-anywhere">{item.campusId}</span>
                            </div>
                            <div className="mt-1 text-xs font-normal wrap-anywhere text-slate-500">
                              内部标识 · {item.email}
                            </div>
                          </>
                        ) : (
                          item.email
                        )}
                        {item.email === s.user.email && <div className="mt-0.5 text-xs text-slate-500">当前账号</div>}
                      </td>
                      <td>
                        {item.root ? (
                          <span className="inline-flex items-center gap-1">
                            <ShieldCheck size={15} className="text-emerald-700" />
                            平台管理员
                          </span>
                        ) : item.managed ? (
                          <>
                            工作区管理员<div className="mt-0.5 text-xs text-slate-500">调为成员后可停用或删除</div>
                          </>
                        ) : (
                          "普通账号"
                        )}
                      </td>
                      <td>
                        <span className="text-slate-500 sm:hidden">工作区　</span>
                        {num(item.memberships)}
                      </td>
                      <td>
                        <span className="text-slate-500 sm:hidden">有效密钥　</span>
                        {num(item.activeKeys)}
                      </td>
                    </>
                  )}
                  <td>
                    <Badge tone={item.status === "正常" ? "green" : item.status === "停用" ? "amber" : "gray"}>
                      {item.status}
                    </Badge>
                  </td>
                  <td className="text-right whitespace-nowrap">{actions(item)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {draft && (
        <DirectoryForm
          item={draft}
          workspace={workspace}
          records={records}
          clear={clear}
          close={() => setDraft(null)}
        />
      )}
    </Panel>
  )
}

function DirectoryForm({ item, workspace, records, clear, close }) {
  const { act, busy } = useConsole()
  const [error, setError] = useState("")
  const creating = !item.id && !item.email
  const label = workspace ? "工作区" : "账号"
  const title = creating ? "创建" + label : workspace ? "重命名工作区" : "重置密码"
  const description = workspace
    ? creating
      ? "创建后将切换到新工作区，可在成员管理中添加已有账号。"
      : "修改名称不会影响成员和历史用量记录。"
    : creating
      ? "请在创建后将账号加入工作区，并提醒用户首次登录后修改密码。"
      : item.email + " 将在所有设备上退出登录。现有 API 密钥不受影响。"

  async function submit(e) {
    e.preventDefault()
    const fields = Object.fromEntries(new FormData(e.currentTarget))
    if (workspace || creating) {
      const value = workspace ? fields.name.trim() : fields.email.trim().toLowerCase()
      if (!value) return setError(workspace ? "请输入工作区名称" : "请输入邮箱")
      const match = records.find((x) => (x.name ?? x.email) === value)
      if (match?.status === "已删除") return setError("该" + label + "已删除，请在「已删除」列表中恢复。")
      if (match) return setError(match.id && match.id === item.id ? "请输入不同的新名称" : "该" + label + "已存在")
    }
    setError("")
    const target = creating ? {} : workspace ? { targetId: String(item.id) } : { email: item.email }
    const result = await act(title, { ...fields, ...target }, title + "成功")
    if (!result) return
    if (creating) clear()
    close()
  }

  return (
    <Modal
      title={title}
      description={<span className="wrap-anywhere">{description}</span>}
      onClose={() => !busy && close()}
    >
      <form className="space-y-4" onSubmit={submit}>
        {workspace ? (
          <Field label="工作区名称">
            <input name="name" required defaultValue={item.name} maxLength={100} placeholder="请输入工作区名称" />
          </Field>
        ) : (
          <>
            {creating && (
              <Field label="邮箱">
                <input
                  name="email"
                  type="email"
                  required
                  maxLength={100}
                  autoComplete="off"
                  placeholder="请输入账号邮箱"
                />
              </Field>
            )}
            <Field label={creating ? "初始密码" : "新密码"}>
              <input
                name="password"
                type="password"
                required
                minLength={12}
                maxLength={256}
                autoComplete="new-password"
                placeholder="12 至 256 位"
              />
            </Field>
          </>
        )}
        {error && <Notice tone="red">{error}</Notice>}
        <div className="modal-actions">
          <Button variant="secondary" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? "正在保存…" : title}
          </Button>
        </div>
      </form>
    </Modal>
  )
}
