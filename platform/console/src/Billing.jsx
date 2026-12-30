import { useEffect, useRef, useState } from "react"
import {
  ArrowRight,
  BadgeCheck,
  ChevronLeft,
  ChevronRight,
  Download,
  History,
  Layers3,
  LoaderCircle,
  Plus,
  RotateCcw,
  Wallet,
} from "lucide-react"
import { useConsole } from "./context"
import { Badge, Button, Empty, Field, Modal, Notice, Panel, Search, date, num } from "./ui"

const mobileRow =
  "max-sm:grid max-sm:items-center max-sm:gap-x-3 max-sm:gap-y-2.5 max-sm:border-t max-sm:border-slate-100 max-sm:p-4 max-sm:[&>td]:border-none max-sm:[&>td]:p-0!"

export default function Billing() {
  const { s, tab } = useConsole()
  if (tab === "计费模式" && s.user.root) return <BillingSettings />
  if (tab === "用量明细" && s.active) return <Records audit={false} />
  if (tab === "审计日志" && s.manager) return <Records audit />
  return <Empty title="当前账号无权查看此页面" />
}

const modes = {
  internal: {
    label: "内部使用",
    description: "共享模型按授权使用，统计 Token 和预估成本，不扣余额或套餐次数。桌面端可接入个人模型。",
    effect: "成员可在预算内使用已授权的共享模型，也可在桌面端直连个人供应商并自行承担费用。原有余额和套餐次数保留，套餐到期时间不顺延。",
  },
  commercial: {
    label: "商业计费",
    description: "按有效套餐、剩余次数和余额校验模型调用。可管理套餐、手动充值和冲正。",
    effect: "所有工作区的新调用将按套餐和余额计费。套餐过期、次数或余额不足时将无法调用。桌面端将停用个人模型，保留本机配置。",
  },
}
export function modeLabel(mode) {
  return modes[mode]?.label ?? "—"
}

export function Outcome({ value }) {
  if (!value) return "—"
  return <Badge tone={value === "完成" ? "green" : value === "已取消" ? "gray" : "amber"}>{value}</Badge>
}

function BillingSettings() {
  const { s, act, confirm, busy } = useConsole()
  async function change(mode) {
    const { label, effect } = modes[mode]
    const ok = await confirm({
      title: "切换到「" + label + "」？",
      body: effect + "\n此次切换不清空历史记录和当月预算用量。正在处理的请求仍按原模式结算。",
      confirm: "确认切换",
      danger: mode === "commercial",
    })
    if (ok) await act("设置计费模式", { mode, revision: s.billingRevision }, "已切换到" + label)
  }
  return (
    <div className="space-y-5">
      <Panel
        title="平台计费模式"
        description="切换后对所有工作区的新请求生效。共享模型始终需要授权，并受工作区和成员预算限制。"
      >
        <div role="group" aria-label="选择计费模式" className="grid gap-3 px-5 pb-5 md:grid-cols-2">
          {Object.entries(modes).map(([mode, item]) => {
            const current = s.billingMode === mode
            return (
              <button
                type="button"
                key={mode}
                aria-pressed={current}
                aria-label={item.label}
                disabled={busy || current}
                onClick={() => change(mode)}
                className="rounded-xl border border-slate-200 p-4 text-left enabled:hover:border-accent aria-pressed:cursor-default aria-pressed:border-accent aria-pressed:bg-accent-soft aria-pressed:opacity-100"
              >
                <span className="flex items-center justify-between gap-2 font-semibold">
                  {item.label}
                  {current ? (
                    <Badge tone="green">当前模式</Badge>
                  ) : (
                    <span className="text-xs font-medium text-accent-text">切换模式</span>
                  )}
                </span>
                <span className="mt-2 block text-[13px] leading-6 text-slate-600">{item.description}</span>
              </button>
            )
          })}
        </div>
        <div className="border-t border-slate-100 px-5 py-4 text-[13px] leading-6 text-slate-500">
          共享模型按每次调用设置的点数估算成本。个人模型将对话上下文直接发送给成员选择的供应商，费用自理，不计入网关统计。
        </div>
      </Panel>
      {s.billingMode === "commercial" && <Plans />}
    </div>
  )
}

function terms(plan) {
  return { name: plan.name, terms: plan.days + "/" + plan.quota }
}

function PlanEditor({ plan, onClose }) {
  const { act, busy } = useConsole()
  async function save(event) {
    event.preventDefault()
    const fields = Object.fromEntries(new FormData(event.currentTarget))
    const data = plan ? { ...fields, ...terms(plan), editing: "1" } : { ...fields, editing: "0" }
    if (await act("保存套餐", data, plan ? "套餐已更新" : "套餐已创建")) onClose()
  }
  return (
    <Modal
      title={plan ? "编辑套餐" : "新增套餐"}
      onClose={onClose}
      description={
        plan
          ? "修改后仅对新开通和续订生效，现有权益保持不变。"
          : "所有工作区都可使用此套餐。创建后，套餐名称将无法修改。"
      }
    >
      <form onSubmit={save}>
        <div className="grid gap-4">
          <Field label="套餐名称">
            <input
              name="name"
              maxLength={100}
              required
              pattern=".*\S.*"
              defaultValue={plan?.name}
              disabled={!!plan}
              placeholder="输入套餐名称"
            />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="有效天数" hint="1 至 3,650 天">
              <input type="number" name="days" min={1} max={3650} required defaultValue={plan?.days ?? 30} />
            </Field>
            <Field label="调用次数" hint="1 至 100,000,000 次">
              <input type="number" name="quota" min={1} max={100000000} required defaultValue={plan?.quota ?? 1000} />
            </Field>
          </div>
        </div>
        <div className="modal-actions">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button type="submit" disabled={busy}>
            保存套餐
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function Credit({ onClose }) {
  const { s, act, busy } = useConsole()
  const [review, setReview] = useState(null)
  async function submit(event) {
    event.preventDefault()
    if (!review) {
      const data = new FormData(event.currentTarget)
      setReview({ amount: data.get("amount"), ref: data.get("ref").trim() })
      return
    }
    if (await act("手动充值", review, "已入账 " + num(review.amount) + " 点")) onClose()
  }
  return (
    <Modal
      title={review ? "确认充值" : "手动充值"}
      onClose={onClose}
      description={review ? "请核对收款工作区、点数与流水号，确认后立即入账。" : "仅登记平台点数，请勿重复入账。"}
    >
      <form onSubmit={submit}>
        <div className="mb-4 rounded-lg bg-slate-50 p-4">
          <div className="text-xs text-slate-500">充值工作区</div>
          <div className="mt-1 font-semibold wrap-anywhere">{s.info.name}</div>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-slate-600">
            可用余额 {num(s.info.balance)} 点
            {review && (
              <>
                <ArrowRight size={15} />
                <strong className="text-emerald-700">{num(s.info.balance + Number(review.amount))} 点</strong>
              </>
            )}
          </div>
        </div>
        <div className="grid gap-4">
          <Field label="充值点数" hint={!review && "请输入 1 至 100,000,000 的整数"}>
            <input
              type="number"
              name="amount"
              required
              min={1}
              max={100000000}
              readOnly={!!review}
              placeholder="输入点数"
            />
          </Field>
          <Field label="外部流水号" hint={!review && "同一工作区的每笔充值都需要唯一的外部流水号。"}>
            <input
              name="ref"
              maxLength={100}
              required
              pattern=".*\S.*"
              readOnly={!!review}
              placeholder="输入外部流水号"
            />
          </Field>
        </div>
        <div className="modal-actions">
          <Button variant="secondary" disabled={busy} onClick={review ? () => setReview(null) : onClose}>
            {review ? "返回修改" : "取消"}
          </Button>
          <Button type="submit" disabled={busy}>
            {review ? "确认入账" : "核对充值"}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function Plans() {
  const { s, go, busy, act, confirm } = useConsole()
  const [editor, setEditor] = useState(null)
  const { info, plans } = s
  const active = info?.expires > Date.now()
  const current = plans.find((plan) => plan.name === info?.plan)
  const close = () => {
    if (!busy) setEditor(null)
  }

  async function remove(plan) {
    if (
      await confirm({
        title: "删除套餐？",
        body:
          "删除「" +
          plan.name +
          "」后无法再开通或续订。正在使用的 " +
          num(plan.subscribers) +
          " 个工作区将保留权益至到期，历史记录不受影响。",
        confirm: "删除套餐",
        danger: true,
      })
    )
      await act("删除套餐", terms(plan), "套餐已删除")
  }
  async function end() {
    if (
      await confirm({
        title: "立即终止订阅？",
        body:
          "工作区「" +
          info.name +
          "」的套餐「" +
          info.plan +
          "」将立即失效，剩余 " +
          num(info.quota - info.used) +
          " 次调用清零。所有成员将暂停调用，余额、流水和审计记录将保留。",
        confirm: "终止套餐",
        danger: true,
      })
    )
      await act("终止套餐", { expires: info.expires }, "订阅已终止")
  }
  async function subscribe(plan) {
    const renew = plan === current
    const change = !renew && info.expires > Date.now()
    const action = renew ? "续订套餐" : "开通套餐"
    const label = change ? "切换套餐" : action
    const effect = change
      ? "将立即替换「" + info.plan + "」，原套餐剩余的 " + num(info.quota - info.used) + " 次调用将清零。"
      : renew && info.expires > Date.now()
        ? "将从 " + date(info.expires) + " 起顺延，保留已用次数并增加额度。"
        : "将立即生效，重新计算有效期和调用次数。"
    if (
      await confirm({
        title: "确认" + label + "？",
        body:
          "工作区「" +
          info.name +
          "」\n套餐「" +
          plan.name +
          "」有效期 " +
          num(plan.days) +
          " 天，含 " +
          num(plan.quota) +
          " 次调用。\n" +
          effect +
          "工作区余额不变。",
        confirm: label,
        danger: change,
      })
    )
      await act(action, { ...terms(plan), expires: info.expires }, label + "成功")
  }
  return (
    <div className="space-y-5">
      {info ? (
        <div className="grid gap-5 md:grid-cols-2">
          <Panel className="flex flex-col p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="flex items-center gap-2 font-medium text-slate-600">
                <Layers3 size={17} />
                当前订阅
              </h2>
              <Badge tone={active ? "green" : info.plan ? "amber" : "gray"}>
                {active ? "生效中" : info.plan ? "已到期" : "未开通"}
              </Badge>
            </div>
            <div className="mt-3 text-2xl font-semibold wrap-anywhere">{info.plan || "尚未选择套餐"}</div>
            {info.plan ? (
              <div className="mt-2 space-y-2 text-[13px] text-slate-500">
                <div>{date(info.expires)} 到期</div>
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span>
                    已用 {num(info.used)} / {num(info.quota)} 次
                  </span>
                  {active && <span>剩余 {num(info.quota - info.used)} 次</span>}
                </div>
                <progress className="block" aria-label="套餐已用次数" max={info.quota || 1} value={info.used} />
                {!current && (
                  <p className="text-amber-800">原套餐已下架，{active ? "现有权益保留至到期。" : "请选择其他套餐。"}</p>
                )}
              </div>
            ) : (
              <p className="mt-2 text-[13px] text-slate-500 wrap-anywhere">从下方目录为「{info.name}」开通套餐。</p>
            )}
            {(current || active) && (
              <div className="mt-auto flex flex-wrap gap-2 pt-5">
                {current && (
                  <Button disabled={busy} onClick={() => subscribe(current)}>
                    续订套餐
                  </Button>
                )}
                {active && (
                  <Button disabled={busy} variant="ghost" className="text-red-700" onClick={end}>
                    终止套餐
                  </Button>
                )}
              </div>
            )}
          </Panel>
          <Panel className="flex flex-col p-5">
            <h2 className="flex items-center gap-2 font-medium text-slate-600">
              <Wallet size={17} />
              工作区可用余额
            </h2>
            <div className="mt-3 text-3xl font-semibold tracking-tight wrap-anywhere">
              {num(info.balance)} <span className="text-sm font-normal text-slate-500">点</span>
            </div>
            <p className="mt-2 text-[13px] leading-relaxed text-slate-500 wrap-anywhere">
              「{info.name}」的可用余额已扣除预占点数。若充值有误，请从原充值记录发起冲正。
            </p>
            <div className="mt-auto flex flex-wrap gap-2 pt-5">
              <Button onClick={() => setEditor({ credit: true })} disabled={busy}>
                <Plus size={16} />
                手动充值
              </Button>
              <Button
                variant="secondary"
                onClick={() => go("用量明细", { filter: "billing?state=充值" })}
                disabled={busy}
              >
                <History size={16} />
                查看充值记录
              </Button>
            </div>
          </Panel>
        </div>
      ) : (
        <Panel>
          <Empty
            title="尚无工作区"
            description="可以先配置套餐目录。创建工作区后即可开通套餐和充值。"
            action={
              <Button variant="secondary" onClick={() => go("工作区与账号")}>
                创建工作区
                <ArrowRight size={15} />
              </Button>
            }
          />
        </Panel>
      )}
      <Panel
        title="套餐目录"
        description="适用于所有工作区。修改天数和次数将在下次开通或续订时生效。"
        actions={
          <Button disabled={busy} onClick={() => setEditor({})}>
            <Plus size={16} />
            新增套餐
          </Button>
        }
      >
        {!plans.length ? (
          <Empty title="暂无套餐" description="添加套餐后，即可为工作区开通订阅。" />
        ) : (
          <div className="overflow-x-auto" role="region" aria-label="套餐及操作" tabIndex={0}>
            <table className="max-sm:block max-sm:min-w-0!">
              <thead className="max-sm:sr-only">
                <tr>
                  <th>套餐名称</th>
                  <th>有效期</th>
                  <th>调用次数</th>
                  <th>生效工作区</th>
                  <th className="text-right">操作</th>
                </tr>
              </thead>
              <tbody className="max-sm:block">
                {plans.map((plan) => (
                  <tr className={mobileRow + " max-sm:grid-cols-2"} key={plan.name}>
                    <td className="max-sm:col-span-2">
                      <div className="flex flex-wrap items-center gap-2 font-medium sm:max-w-72">
                        {plan.name}
                        {plan === current && (
                          <Badge tone={active ? "green" : "gray"}>
                            {active && <BadgeCheck size={13} />}
                            {active ? "当前套餐" : "已到期"}
                          </Badge>
                        )}
                      </div>
                    </td>
                    <td className="sm:whitespace-nowrap">
                      <span className="mr-2 text-slate-500 sm:hidden">有效期</span>
                      {num(plan.days)} 天
                    </td>
                    <td className="sm:whitespace-nowrap">
                      <span className="mr-2 text-slate-500 sm:hidden">调用</span>
                      {num(plan.quota)} 次
                    </td>
                    <td className="max-sm:col-span-2">
                      <span className="mr-2 text-slate-500 sm:hidden">生效工作区</span>
                      {num(plan.subscribers)}
                    </td>
                    <td className="max-sm:col-span-2">
                      <div className="flex flex-wrap items-center justify-end gap-1 sm:flex-nowrap">
                        {info && plan !== current && (
                          <Button variant="link" size="sm" disabled={busy} onClick={() => subscribe(plan)}>
                            {active ? "切换套餐" : "开通套餐"}
                          </Button>
                        )}
                        <Button variant="ghost" size="sm" disabled={busy} onClick={() => setEditor({ plan })}>
                          编辑
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="text-red-700"
                          disabled={busy}
                          onClick={() => remove(plan)}
                        >
                          删除
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      {editor && (editor.credit ? <Credit onClose={close} /> : <PlanEditor plan={editor.plan} onClose={close} />)}
    </div>
  )
}

function Records({ audit }) {
  const { s, refresh, query = {}, busy } = useConsole()
  const commercial = s.billingMode === "commercial"
  const title = audit ? "操作记录" : "调用与用量记录"
  const [reversal, setReversal] = useState(null)
  const [loading, setLoading] = useState(false)
  const { filter = "", page = 1 } = query
  const total = audit ? s.auditTotal : s.ledgerTotal
  const pages = Math.max(1, Math.ceil(total / s.billingPageSize))
  const rows = audit ? s.audit : s.ledger
  const description = audit
    ? s.user.root
      ? "查看当前工作区和全局操作，按时间倒序排列。"
      : "查看当前工作区的操作，按时间倒序排列。"
    : (s.manager ? "当前工作区的全部流水。" : "仅显示本人的流水。") +
      "CSV 包含筛选后的所有页，省略账号、外部流水号和上游路由。"
  async function load(value, next = 1) {
    setLoading(true)
    try {
      return await refresh({ filter: value, page: String(next) })
    } finally {
      setLoading(false)
    }
  }
  return (
    <Panel
      title={title}
      description={description}
      actions={!audit && total > 0 && <Export key={filter} filter={filter} disabled={loading || busy} />}
    >
      <Filters key={filter} audit={audit} filter={filter} load={load} disabled={busy || loading} />
      {!audit && (
        <div className="mx-5 mb-5 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg bg-slate-50 px-4 py-3 text-[13px] text-slate-500">
          <span className="font-medium text-slate-700">筛选合计</span>
          <span>
            Token <strong className="text-slate-800">{num(s.ledgerStats.tokens)}</strong>
          </span>
          <span>
            估算成本 <strong className="text-slate-800">{num(s.ledgerStats.cost)}</strong> 点
          </span>
          {commercial && (
            <>
              <span>
                净充值 <strong className="text-emerald-700">{num(s.ledgerStats.credit)}</strong> 点
              </span>
              <span>
                已扣 <strong className="text-slate-800">{num(s.ledgerStats.debit)}</strong> 点
              </span>
              <span>
                预占 <strong className="text-amber-800">{num(s.ledgerStats.held)}</strong> 点
              </span>
            </>
          )}
          <span className="basis-full text-xs leading-5">
            Token 和估算成本只累计已结算的调用。成本按调用时的模型点数估算。供应商返回用量后，即使内容被过滤也可能结算。
          </span>
        </div>
      )}
      {rows.length === 0 ? (
        <Empty
          title={filter ? "没有匹配的记录" : "暂无记录"}
          description={filter ? "请调整关键词、日期或其他筛选条件。" : undefined}
        />
      ) : (
        <div className="overflow-x-auto" role="region" aria-label={title} tabIndex={0}>
          {audit ? <Audit rows={rows} /> : <Ledger rows={rows} onReverse={setReversal} disabled={busy || loading} />}
        </div>
      )}
      <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 px-5 py-4 text-[13px] text-slate-500">
        <span>共 {num(total)} 条</span>
        <div className="flex flex-wrap items-center gap-3">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => load(filter, Number(page) - 1)}
            disabled={busy || loading || page <= 1}
          >
            <ChevronLeft size={14} />
            上一页
          </Button>
          <span>
            {page} / {pages}
          </span>
          <Button
            variant="secondary"
            size="sm"
            onClick={() => load(filter, Number(page) + 1)}
            disabled={busy || loading || page >= pages}
          >
            下一页
            <ChevronRight size={14} />
          </Button>
        </div>
      </footer>
      {commercial && reversal && (
        <Reverse
          row={reversal}
          onClose={() => {
            if (!busy) setReversal(null)
          }}
        />
      )}
    </Panel>
  )
}

function localDate(timestamp, until = false) {
  if (!timestamp) return ""
  const value = new Date(Number(timestamp) - (until ? 1 : 0))
  return [value.getFullYear(), value.getMonth() + 1, value.getDate()]
    .map((part) => String(part).padStart(2, "0"))
    .join("-")
}

function Filters({ audit, filter, load, disabled }) {
  const { s, toast } = useConsole()
  const query = filter.startsWith("billing?")
    ? new URLSearchParams(filter.slice(8))
    : new URLSearchParams({ q: filter })
  const [q, setQ] = useState(query.get("q") || "")
  function submit(event) {
    event.preventDefault()
    const params = new URLSearchParams()
    for (const [key, value] of new FormData(event.currentTarget)) {
      if (!value.trim()) continue
      if (key === "from" || key === "until") {
        const day = new Date(value + "T00:00:00")
        if (key === "until") day.setDate(day.getDate() + 1)
        params.set(key, String(day.valueOf()))
      } else params.set(key, value.trim())
    }
    if (params.has("from") && params.has("until") && Number(params.get("from")) >= Number(params.get("until")))
      return toast("开始日期不能晚于结束日期", "error")
    load(params.size ? "billing?" + params : "")
  }
  async function clear(form) {
    if (await load("")) {
      setQ("")
      form.reset()
    }
  }
  return (
    <form onSubmit={submit} className="flex flex-wrap items-end gap-3 px-5 pb-5">
      <Field label="关键词" className="min-w-44 flex-[2_1_12rem]">
        <Search
          name="q"
          value={q}
          onChange={setQ}
          maxLength={100}
          placeholder={audit ? "邮箱、操作、对象" : "流水号、邮箱、模型"}
        />
      </Field>
      {audit ? (
        !!s.user.root && (
          <Field label="范围" className="min-w-32 flex-[1_1_8rem]">
            <select name="scope" defaultValue={query.get("scope") || ""}>
              <option value="">全部范围</option>
              {s.active && <option value="workspace">当前工作区</option>}
              <option value="global">全局</option>
            </select>
          </Field>
        )
      ) : (
        <Field label="状态" className="min-w-28 flex-[1_1_7rem]">
          <select name="state" defaultValue={query.get("state") || ""}>
            <option value="">全部状态</option>
            {["充值", "冲正", "已结算", "预占", "已释放"].map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </Field>
      )}
      {!audit && (
        <Field label="调用结果" className="min-w-32 flex-[1_1_8rem]">
          <select name="outcome" defaultValue={query.get("outcome") || ""}>
            <option value="">全部结果</option>
            {s.billingOutcomes.map((value) => (
              <option key={value}>{value}</option>
            ))}
          </select>
        </Field>
      )}
      <Field label="开始日期" className="min-w-36 flex-[1_1_9rem]">
        <input type="date" name="from" min="1970-01-02" defaultValue={localDate(query.get("from"))} />
      </Field>
      <Field label="结束日期" className="min-w-36 flex-[1_1_9rem]">
        <input type="date" name="until" min="1970-01-02" defaultValue={localDate(query.get("until"), true)} />
      </Field>
      <div className="flex items-center gap-2">
        <Button type="submit" disabled={disabled}>
          查询
        </Button>
        <Button variant="secondary" disabled={disabled} onClick={(event) => clear(event.currentTarget.form)}>
          <RotateCcw size={14} />
          重置
        </Button>
      </div>
    </form>
  )
}

function Audit({ rows }) {
  return (
    <table className="max-sm:block max-sm:min-w-0!">
      <thead className="max-sm:sr-only">
        <tr>
          <th>时间</th>
          <th>范围</th>
          <th>操作者</th>
          <th>操作</th>
          <th>对象</th>
        </tr>
      </thead>
      <tbody className="max-sm:block">
        {rows.map((row) => (
          <tr key={row.id} className={mobileRow + " max-sm:grid-cols-[minmax(0,1fr)_auto]"}>
            <td className="text-slate-500 sm:whitespace-nowrap">{date(row.time)}</td>
            <td>
              <Badge tone={row.space ? "gray" : "blue"}>{row.space ? "工作区 #" + row.space : "全局"}</Badge>
            </td>
            <td className="max-sm:col-span-2">
              <div className="sm:min-w-32 sm:max-w-64">
                <span className="mr-2 text-slate-500 sm:hidden">操作者</span>
                {row.email}
              </div>
            </td>
            <td className="font-medium max-sm:col-span-2 sm:whitespace-nowrap">
              <span className="mr-2 font-normal text-slate-500 sm:hidden">操作</span>
              {row.action}
            </td>
            <td className="max-sm:col-span-2">
              <div className="sm:min-w-48 sm:max-w-lg">
                <span className="mr-2 text-slate-500 sm:hidden">对象</span>
                {row.target}
              </div>
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}

const tones = { 充值: "green", 冲正: "red", 已结算: "blue", 预占: "amber", 已释放: "gray" }

function Ledger({ rows, onReverse, disabled }) {
  const { s } = useConsole()
  const root = !!s.user.root
  const reverse = root && s.billingMode === "commercial"
  const amounts = s.billingMode === "commercial" || rows.some((row) => row.mode === "commercial" || !row.model)
  return (
    <table className="max-sm:block max-sm:min-w-0!">
      <thead className="max-sm:sr-only">
        <tr>
          <th>时间</th>
          <th>流水号</th>
          <th>账号</th>
          <th>模型</th>
          {amounts && <th className="text-right">点数变动</th>}
          <th className="text-right">估算成本（点）</th>
          <th className="text-right">Token</th>
          <th>状态</th>
          <th>调用结果</th>
          {reverse && <th className="text-right">操作</th>}
        </tr>
      </thead>
      <tbody className="max-sm:block">
        {rows.map((row) => (
          <tr key={row.id} className={mobileRow + " max-sm:grid-cols-[minmax(0,1fr)_auto]"}>
            <td className="text-slate-500 sm:whitespace-nowrap">{date(row.time)}</td>
            <td className="max-sm:col-span-2">
              <details className="text-xs sm:min-w-28 sm:max-w-56">
                <summary className="font-medium text-emerald-700">
                  #{row.id} · {row.model ? row.ref.split("-")[0] : row.ref}
                </summary>
                <div className="mt-2 space-y-1 text-slate-500">
                  {row.model && <div>{row.ref}</div>}
                  {root && row.route && <div>{row.route}</div>}
                  <div>
                    {row.closed
                      ? date(row.closed)
                      : row.state === "预占"
                        ? "处理中"
                        : row.state === "冲正"
                          ? "原充值 #" + row.ref.slice(2)
                          : "已入账"}
                  </div>
                </div>
              </details>
            </td>
            <td className="max-sm:col-span-2">
              <div className="sm:min-w-28 sm:max-w-52">
                <span className="mr-2 text-slate-500 sm:hidden">账号</span>
                {row.email}
              </div>
            </td>
            <td className="max-sm:col-span-2">
              <div className="sm:max-w-44">
                <span className="mr-2 text-slate-500 sm:hidden">模型</span>
                {row.model || "—"}
                {row.model && <div className="mt-1 text-xs text-slate-500">{modeLabel(row.mode)}</div>}
              </div>
            </td>
            {amounts && (
              <td className="font-medium max-sm:col-span-2 sm:text-right sm:whitespace-nowrap">
                <span className="mr-2 font-normal text-slate-500 sm:hidden">点数变动</span>
                {row.state === "已释放" ? (
                  <>
                    0
                    {row.amount < 0 && (
                      <div className="text-xs font-normal text-slate-500">退回 {num(-row.amount)}</div>
                    )}
                  </>
                ) : (
                  <span className={row.amount > 0 ? "text-emerald-700" : ""}>
                    {row.amount > 0 && "+"}
                    {num(row.amount)}
                  </span>
                )}
              </td>
            )}
            <td className="font-medium sm:text-right sm:whitespace-nowrap">
              <span className="mr-2 font-normal text-slate-500 sm:hidden">估算成本（点）</span>
              {row.model && row.state !== "已释放" ? num(row.cost) : "—"}
            </td>
            <td className="text-right whitespace-nowrap">
              <span className="mr-2 text-slate-500 sm:hidden">Token</span>
              {row.model && row.tokens != null ? num(row.tokens) : "—"}
            </td>
            <td className="max-sm:col-start-2 max-sm:row-start-1 max-sm:text-right">
              <Badge tone={tones[row.state]}>{row.state}</Badge>
              {!!row.reversal && (
                <div className="mt-1 text-xs whitespace-nowrap text-slate-500">已冲正 #{row.reversal}</div>
              )}
            </td>
            <td className="max-sm:col-span-2">
              <span className="mr-2 text-slate-500 sm:hidden">调用结果</span>
              <Outcome value={row.outcome} />
            </td>
            {reverse &&
              (row.state === "充值" && !row.reversal ? (
                <td className="text-right max-sm:col-span-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    className="text-red-700"
                    onClick={() => onReverse(row)}
                  >
                    冲正
                  </Button>
                </td>
              ) : (
                <td className="text-right max-sm:hidden">—</td>
              ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

function Reverse({ row, onClose }) {
  const { s, act, busy } = useConsole()
  async function submit(event) {
    event.preventDefault()
    const reason = new FormData(event.currentTarget).get("reason").trim()
    if (await act("冲正充值", { id: String(row.id), reason }, "已全额冲正，原流水已保留")) onClose()
  }
  return (
    <Modal title={"冲正充值 #" + row.id} onClose={onClose}>
      <form onSubmit={submit}>
        <p className="mb-3 text-[13px] text-slate-600 wrap-anywhere">原充值流水号 {row.ref}</p>
        <Notice tone="red" className="mb-4">
          将从「{s.info.name}」扣回 {num(row.amount)}{" "}
          点。原流水会保留，系统将新增一条冲正记录。每笔充值只能冲正一次，确认后无法撤销。
        </Notice>
        <Field label="冲正原因" hint="原因将写入审计日志。">
          <input required pattern=".*\S.*" maxLength={100} name="reason" placeholder="填写冲正原因" />
        </Field>
        <div className="modal-actions">
          <Button variant="secondary" disabled={busy} onClick={onClose}>
            取消
          </Button>
          <Button variant="danger" type="submit" disabled={busy}>
            确认全额冲正
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function quote(value) {
  const text = String(value ?? "")
  const formula = typeof value === "string" && /^[\s\u0000-\u001f\uFEFF]*[=+\-@＝＋－＠]/u.test(text)
  return '"' + (formula ? "'" : "") + text.replaceAll('"', '""') + '"'
}

function Export({ filter, disabled }) {
  const { s, space, call, toast } = useConsole()
  const [progress, setProgress] = useState("")
  const request = useRef(null)
  useEffect(() => () => request.current?.abort(), [])

  async function download() {
    const controller = new AbortController()
    request.current = controller
    setProgress("准备导出")
    try {
      const csv = ["流水ID,时间(UTC),模型,点数变动,Token,状态,对应冲正ID,完成时间(UTC),计费模式,估算成本(点),调用结果"]
      // Fix the upper ID on the first page so later inserts cannot shift the remaining pages.
      let ledgerMaxId
      let total
      for (let page = 1; ; page++) {
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(30000)])
        const result = await call("读取", { space, filter, page: String(page), ledgerMaxId }, signal)
        if (controller.signal.aborted) return
        if (
          String(result.active?.id) !== space ||
          result.user.email !== s.user.email ||
          result.manager !== s.manager ||
          result.user.root !== s.user.root
        )
          throw Error("账号或权限已变更，请刷新后重新导出")
        total ??= result.ledgerTotal
        if (!total) return toast("没有可导出的记录")
        if (!result.ledger.length || result.ledgerTotal !== total) throw Error("记录已变化，请重新导出")
        ledgerMaxId ??= result.ledger[0].id
        for (const row of result.ledger) {
          csv.push(
            [
              row.id,
              new Date(row.time).toISOString(),
              row.model,
              row.state === "已释放" ? 0 : row.amount,
              row.tokens || 0,
              row.state,
              row.reversal,
              row.closed ? new Date(row.closed).toISOString() : "",
              row.model ? modeLabel(row.mode) : "",
              row.model && row.state !== "已释放" ? row.cost : "",
              row.outcome,
            ]
              .map(quote)
              .join(","),
          )
        }
        if (csv.length - 1 >= total) break
        setProgress("导出中 " + num(csv.length - 1) + " / " + num(total))
      }
      const file = new Blob(["\uFEFF", csv.join("\r\n")], { type: "text/csv;charset=utf-8" })
      const link = document.createElement("a")
      link.href = URL.createObjectURL(file)
      link.download = "用量明细-" + space + "-" + Date.now() + ".csv"
      link.click()
      setTimeout(() => URL.revokeObjectURL(link.href), 30000)
      toast("已导出 " + num(total) + " 条记录")
    } catch (error) {
      if (!controller.signal.aborted) toast(error.name === "TimeoutError" ? "导出超时，请重试" : error.message, "error")
    } finally {
      setProgress("")
    }
  }
  return (
    <Button variant="secondary" disabled={disabled || !!progress} onClick={download}>
      {progress ? <LoaderCircle size={16} className="animate-spin" /> : <Download size={16} />}
      {progress || "导出 CSV"}
    </Button>
  )
}
