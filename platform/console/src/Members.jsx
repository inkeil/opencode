import { useState } from "react"
import { CalendarClock, Pencil, ShieldCheck, UserPlus, WalletCards } from "lucide-react"
import { useConsole } from "./context"
import { Badge, Button, Empty, Field, Modal, Notice, Panel, Search, date, num } from "./ui"

export default function Members() {
  const { s, tab } = useConsole()
  if (!s.info) return <Empty title="请先选择工作区" />
  if (tab === "用量预算") return <Budgets />
  if (!s.manager) return <Empty title="需要工作区管理员权限" />
  return <Roster />
}

function Roster() {
  const { s, busy, act, confirm, go } = useConsole()
  const [query, setQuery] = useState("")
  const [draft, setDraft] = useState(null)
  const rows = s.members.filter((x) =>
    [x.email, x.root ? "平台管理员" : x.role, x.status].join(" ").toLowerCase().includes(query.trim().toLowerCase()),
  )

  async function remove(email) {
    const ok = await confirm({
      title: "移除成员",
      body:
        email +
        " 将失去「" +
        s.info.name +
        "」的访问权限。该工作区的客户端凭据和 API 密钥将失效，重新加入后会保留原预算和当月用量。",
      confirm: "移除成员",
      danger: true,
    })
    if (ok) await act("移除成员", { email }, "已移除成员")
  }

  return (
    <Panel
      title="工作区成员"
      description={
        s.user.root ? (
          <>
            可添加已有账号并分配角色。
            <Button variant="link" className="min-h-0 py-0" onClick={() => go("工作区与账号")}>
              管理平台账号
            </Button>
          </>
        ) : (
          "可添加或移除普通成员。工作区管理员由平台管理员任免。"
        )
      }
      actions={
        <>
          <Search placeholder="搜索邮箱、角色或状态" value={query} onChange={setQuery} className="w-full sm:w-56" />
          <Button disabled={busy} onClick={() => setDraft({})}>
            <UserPlus size={16} />
            添加成员
          </Button>
        </>
      }
    >
      {!rows.length ? (
        query.trim() ? (
          <Empty
            title="没有找到匹配的成员"
            action={
              <Button variant="secondary" onClick={() => setQuery("")}>
                清除搜索
              </Button>
            }
          />
        ) : (
          <Empty title="暂无成员" description="添加已有平台账号，授予工作区访问权限。" />
        )
      ) : (
        <div className="overflow-x-auto">
          <table className="max-sm:block max-sm:min-w-0!">
            <thead className="max-sm:sr-only">
              <tr>
                <th>成员</th>
                <th>角色</th>
                <th>账号状态</th>
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody className="max-sm:block">
              {rows.map((item) => {
                const self = item.email === s.user.email
                const edit = !self && !item.root && (s.user.root || item.role === "成员")
                return (
                  <tr
                    key={item.email}
                    className="max-sm:grid max-sm:grid-cols-2 max-sm:gap-y-2 max-sm:border-t max-sm:border-slate-100 max-sm:p-4 max-sm:[&>td]:border-none max-sm:[&>td]:p-0"
                  >
                    <td className="max-sm:col-span-2">
                      <div className="flex items-center gap-2.5 font-medium">
                        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-slate-100 text-slate-600">
                          {item.email.slice(0, 1).toUpperCase()}
                        </span>
                        <span className="wrap-anywhere">{item.email}</span>
                      </div>
                    </td>
                    <td className="whitespace-nowrap">
                      {item.root || item.role === "管理员" ? (
                        <span className="inline-flex items-center gap-1.5">
                          <ShieldCheck className="text-emerald-700" size={15} />
                          {item.root ? "平台管理员" : "管理员"}
                        </span>
                      ) : (
                        item.role
                      )}
                    </td>
                    <td className="max-sm:text-right">
                      <Badge tone={item.status === "正常" ? "green" : item.status === "停用" ? "amber" : "gray"}>
                        {item.status}
                      </Badge>
                    </td>
                    <td className="text-right max-sm:col-span-2">
                      {edit ? (
                        <div className="flex justify-end gap-1">
                          {!!s.user.root && item.status === "正常" && (
                            <Button variant="link" size="sm" disabled={busy} onClick={() => setDraft(item)}>
                              调整角色
                            </Button>
                          )}
                          <Button
                            variant="ghost"
                            size="sm"
                            className="text-red-600 hover:bg-red-50"
                            disabled={busy}
                            onClick={() => remove(item.email)}
                          >
                            移除成员
                          </Button>
                        </div>
                      ) : (
                        <span className="text-xs text-slate-500">{self ? "当前账号" : "受保护"}</span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      )}
      {draft && <MemberForm item={draft} close={() => setDraft(null)} added={() => setQuery("")} />}
    </Panel>
  )
}

function MemberForm({ item, close, added }) {
  const { s, act, busy } = useConsole()
  const [role, setRole] = useState(item.role || "成员")
  const [error, setError] = useState("")
  const editing = !!item.email
  const title = editing ? "调整角色" : "添加成员"
  const current = new Set(s.members.map((x) => x.email))
  const available = s.accounts?.filter((x) => !x.root && x.status === "正常" && !current.has(x.email))

  async function submit(e) {
    e.preventDefault()
    const email = item.email || new FormData(e.currentTarget).get("email").trim().toLowerCase()
    if (!editing && current.has(email)) return setError("该账号已是工作区成员。")
    setError("")
    const result = await act(
      "设置成员",
      { email, role, editing: editing ? "1" : "0" },
      editing ? "成员角色已更新" : "成员已添加",
    )
    if (!result) return
    if (!editing) added()
    close()
  }

  return (
    <Modal
      title={title}
      description={
        <span className="wrap-anywhere">
          {s.info.name}
          {editing ? " · " + item.email : ""}
        </span>
      }
      onClose={() => !busy && close()}
    >
      <form className="space-y-4" onSubmit={submit}>
        {!editing && (
          <Field label="账号邮箱" hint="请填写已创建且正常启用的普通账号邮箱。">
            <input
              name="email"
              type="email"
              list="accounts"
              maxLength={100}
              autoComplete="off"
              placeholder="请输入账号邮箱"
              required
            />
            <datalist id="accounts">
              {available?.map((x) => (
                <option key={x.email} value={x.email} />
              ))}
            </datalist>
          </Field>
        )}
        <Field label="工作区角色">
          <select value={role} onChange={(e) => setRole(e.target.value)} disabled={!s.user.root}>
            <option>成员</option>
            {!!s.user.root && <option>管理员</option>}
          </select>
        </Field>
        {role === "管理员" ? (
          <Notice tone="amber">管理员可管理本区普通成员、成员预算和密钥，并查看工作区用量明细和审计日志。</Notice>
        ) : (
          item.role === "管理员" && <Notice tone="amber">保存后，该账号将失去本工作区的管理权限。</Notice>
        )}
        {error && <Notice tone="red">{error}</Notice>}
        <div className="modal-actions">
          <Button variant="secondary" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button type="submit" disabled={busy || role === item.role}>
            {editing ? "保存角色" : "添加成员"}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function Budgets() {
  const { s, busy } = useConsole()
  const [query, setQuery] = useState("")
  const [draft, setDraft] = useState(null)
  const roles = new Map(s.members.map((x) => [x.email, x.role]))
  const rows = s.budgets.filter((x) => x.email.toLowerCase().includes(query.trim().toLowerCase()))
  const limit = s.info.budget
  const exhausted = limit > 0 && s.spent >= limit
  return (
    <div className="space-y-5">
      <Panel
        title={
          <span className="flex items-center gap-2">
            <WalletCards size={17} className="text-slate-500" />
            工作区月预算
          </span>
        }
        actions={
          !!s.user.root && (
            <Button variant="secondary" disabled={busy} onClick={() => setDraft({ budget: limit, spent: s.spent })}>
              <Pencil size={15} />
              设置工作区预算
            </Button>
          )
        }
      >
        <div className="space-y-4 px-5 pb-5">
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div>
              <div className="mb-1 text-xs text-slate-500">本月已用（点）</div>
              <span className="text-3xl font-semibold tracking-tight">{num(s.spent)}</span>
              <span className="ml-2 text-base text-slate-500">/ {limit ? num(limit) : "不限"}</span>
            </div>
            {exhausted ? (
              <Badge tone="red">预算已用完，已暂停新调用</Badge>
            ) : (
              limit > 0 && (
                <div className="text-[13px] text-slate-500">
                  剩余 <strong className="text-emerald-700">{num(limit - s.spent)}</strong> 点
                </div>
              )
            )}
          </div>
          {limit > 0 && (
            <progress aria-label="工作区月预算使用进度" className="block h-2" value={s.spent} max={limit} />
          )}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-[13px] text-slate-500">
            <span className="inline-flex items-center gap-1.5">
              <CalendarClock size={15} />
              下次重置（本地时间）{date(s.reset)}
            </span>
            <span>已用点数包含两种模式下的已结算和预占成本，每月按 UTC 重置。</span>
          </div>
        </div>
      </Panel>

      <Panel
        title={s.manager ? "成员预算" : "我的预算"}
        description="每月点数设为 0 表示不限。达到成员或工作区预算后，系统将暂停相应的新调用。"
        actions={
          s.manager && (
            <Search value={query} onChange={setQuery} placeholder="搜索成员邮箱" className="w-full sm:w-56" />
          )
        }
      >
        {!rows.length ? (
          query.trim() ? (
            <Empty
              title="没有找到匹配的成员"
              action={
                <Button variant="secondary" onClick={() => setQuery("")}>
                  清除搜索
                </Button>
              }
            />
          ) : (
            <Empty title="暂无成员预算" />
          )
        ) : (
          <div className="overflow-x-auto">
            <table className="max-sm:block max-sm:min-w-0!">
              <thead className="max-sm:sr-only">
                <tr>
                  <th>成员</th>
                  <th>本月已用（点）</th>
                  <th>月预算（点）</th>
                  <th>剩余（点）</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody className="max-sm:block">
                {rows.map((row) => {
                  const edit = s.user.root || (s.manager && roles.get(row.email) === "成员")
                  const remaining = Math.max(0, row.budget - row.spent)
                  return (
                    <tr
                      key={row.email}
                      className="max-sm:grid max-sm:grid-cols-3 max-sm:gap-y-3 max-sm:border-t max-sm:border-slate-100 max-sm:p-4 max-sm:[&>td]:border-none max-sm:[&>td]:p-0"
                    >
                      <td className="font-medium max-sm:col-span-3">{row.email}</td>
                      <td>
                        <div className="text-xs text-slate-500 sm:hidden">本月已用</div>
                        {num(row.spent)}
                      </td>
                      <td>
                        <div className="text-xs text-slate-500 sm:hidden">月预算</div>
                        {row.budget ? num(row.budget) : "不限"}
                      </td>
                      <td>
                        <div className="text-xs text-slate-500 sm:hidden">剩余</div>
                        {!row.budget ? "—" : remaining ? num(remaining) : <Badge tone="red">已用完</Badge>}
                      </td>
                      <td className="text-right max-sm:col-span-3">
                        {edit ? (
                          <Button variant="link" size="sm" disabled={busy} onClick={() => setDraft(row)}>
                            设置预算
                          </Button>
                        ) : (
                          <span className="text-xs text-slate-500">只读</span>
                        )}
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {draft && <BudgetForm item={draft} close={() => setDraft(null)} />}
    </div>
  )
}

function BudgetForm({ item, close }) {
  const { s, busy, act } = useConsole()
  const [amount, setAmount] = useState(String(item.budget))
  const title = item.email ? "成员预算" : "工作区预算"
  async function submit(e) {
    e.preventDefault()
    const result = await act(title, { email: item.email, budget: String(Number(amount)) }, title + "已更新")
    if (result) close()
  }
  return (
    <Modal
      title={"设置" + title}
      description={
        <span className="wrap-anywhere">
          {item.email || s.info.name} · 本月已用 {num(item.spent)} 点
        </span>
      }
      onClose={() => !busy && close()}
    >
      <form className="space-y-4" onSubmit={submit}>
        <Field label="每月点数" hint="输入 0 解除上限。修改预算不会清除当月已用点数。">
          <input
            type="number"
            name="budget"
            min="0"
            step="1"
            max="100000000"
            required
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
        </Field>
        {Number(amount) > 0 && Number(amount) <= item.spent && (
          <Notice tone="amber">
            设置后，{item.email ? "该成员" : "整个工作区"}将暂停新调用，直至提高预算或当月用量重置。
          </Notice>
        )}
        <div className="modal-actions">
          <Button variant="secondary" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button type="submit" disabled={busy || Number(amount) === item.budget}>
            保存预算
          </Button>
        </div>
      </form>
    </Modal>
  )
}
