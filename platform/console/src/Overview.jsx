import { useState } from "react"
import {
  ArrowRight,
  ChevronRight,
  Wallet,
  Activity,
  Layers3,
  Box,
  Plus,
  CircleAlert,
  Users,
  DatabaseZap,
  KeyRound,
  Check,
} from "lucide-react"
import { useConsole } from "./context"
import { Panel, Button, Badge, Tabs, Empty, num, date, Field, Modal } from "./ui"

function Start() {
  const { s, act, busy, go } = useConsole()
  const [open, setOpen] = useState(false)
  async function create(e) {
    e.preventDefault()
    await act("创建工作区", Object.fromEntries(new FormData(e.currentTarget)), "工作区已创建")
  }
  if (!s.user.root)
    return (
      <Panel>
        <Empty
          title="尚未加入工作区"
          description={"请联系管理员，将账号 " + s.user.email + " 加入工作区。加入后点击右上角刷新。"}
        />
      </Panel>
    )
  return (
    <div className="space-y-5">
      <article className="artwork relative overflow-hidden rounded-2xl p-7 text-white sm:p-10">
        <svg className="absolute -top-10 -right-6 hidden h-[350px] sm:block" aria-hidden="true" viewBox="0 0 420 350">
          {Array.from({ length: 36 }, (_, i) => (
            <path
              key={i}
              d="m200 42 166 86-166 86-166-86Z"
              fill="none"
              stroke="var(--brand-light)"
              strokeWidth=".9"
              opacity={0.22 + i / 100}
              transform={"translate(0 " + i * 3 + ") rotate(" + i * 0.55 + " 200 128)"}
            />
          ))}
        </svg>
        <div className="relative max-w-[410px] sm:max-w-[55%]">
          <p className="text-sm font-medium text-white/90">首次配置</p>
          <h2 className="mt-3 text-2xl font-semibold">创建团队的第一个工作区</h2>
          <p className="mt-3 mb-6 leading-6 text-white/80">
            一个工作区有独立的成员、模型权限和预算。可以先用测试工作区验证模型接入，再邀请团队成员。
          </p>
          <Button variant="secondary" onClick={() => setOpen(true)}>
            <Plus size={16} />
            创建工作区
          </Button>
        </div>
      </article>
      <Panel title="配置指南" description="工作区创建后，按以下步骤开通模型访问。">
        {[
          [DatabaseZap, "接入模型", "保存供应商连接，拉取模型列表或手动录入。", "供应商与模型"],
          [Layers3, "配置套餐和余额", "创建套餐并为工作区开通订阅、充值点数。", "套餐与充值"],
          [Users, "添加团队账号", "新建成员账号后，在成员管理中分配角色。", "工作区与账号"],
        ].map(([Icon, k, desc, tab]) => (
          <button
            key={k}
            onClick={() => go(tab)}
            className="flex w-full items-center gap-4 border-t border-slate-100 px-5 py-4 text-left hover:bg-slate-50"
          >
            <span className="rounded-xl bg-accent-soft p-2.5 text-accent-text">
              <Icon size={19} />
            </span>
            <div className="flex-1">
              <div className="font-medium">{k}</div>
              <div className="mt-1 text-[13px] text-slate-500">{desc}</div>
            </div>
            <ChevronRight size={17} className="text-slate-400" />
          </button>
        ))}
      </Panel>
      {open && (
        <Modal title="创建工作区" description="创建后，你将自动成为该工作区的管理员。" onClose={() => setOpen(false)}>
          <form onSubmit={create}>
            <Field label="工作区名称">
              <input required name="name" maxLength={100} placeholder="例如，研发团队" />
            </Field>
            <div className="modal-actions">
              <Button variant="secondary" onClick={() => setOpen(false)}>
                取消
              </Button>
              <Button type="submit" disabled={busy}>
                创建工作区
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}
function Trend() {
  const { s } = useConsole()
  const [unit, set] = useState("调用次数")
  const [hover, focus] = useState(null)
  const field = unit === "调用次数" ? "calls" : "points"
  const days = Array.from({ length: 7 }, (_, i) => {
    const t = (s.since || Date.now() - 6 * 86400000) + i * 86400000
    const label = new Date(t).toISOString().slice(5, 10).replace("-", "/")
    return { label, value: s.trend?.find((x) => x.bucket === Math.floor(t / 86400000))?.[field] || 0 }
  })
  const max = Math.max(...days.map((d) => d.value), 1)
  const scale = 10 ** Math.floor(Math.log10(max))
  const top = Math.max(4, (Math.ceil((max / scale) * 2) * scale) / 2)
  const y = (n) => 146 - (136 * n) / top
  const points = days.map(({ value }, i) => [i * 100, y(value)])
  const line = points.reduce(
    (d, [x, v], i) =>
      i ? d + " C " + (x - 55) + " " + points[i - 1][1] + " " + (x - 45) + " " + v + " " + x + " " + v : "M0 " + v,
    "",
  )
  const total = days.reduce((n, d) => n + d.value, 0)
  return (
    <Panel title="近 7 天用量" actions={<Tabs items={["调用次数", "消耗点数"]} value={unit} onChange={set} />}>
      <div className="px-5 pb-4">
        <div className="flex flex-wrap justify-between gap-2 text-xs text-slate-500">
          <span>{s.manager ? "全工作区" : "我的调用"} · 已结算 · UTC</span>
          <span className="font-medium text-accent-text">
            {hover === null ? "累计" : days[hover].label} {num(hover === null ? total : days[hover].value)}{" "}
            {field === "calls" ? "次" : "点"}
          </span>
        </div>
        <div className="mt-3 flex gap-2 pb-1">
          <div className="flex h-[161px] flex-col justify-between py-0.5 text-right text-[11px] text-slate-400">
            {[4, 3, 2, 1, 0].map((n) => (
              <span key={n}>{num(Math.round((n * top) / 4))}</span>
            ))}
          </div>
          <div className="relative min-w-0 flex-1 px-3">
            <svg
              viewBox="0 0 600 156"
              preserveAspectRatio="none"
              className="h-[158px] w-full overflow-visible"
              aria-hidden="true"
            >
              <defs>
                <linearGradient id="area" x1="0" x2="0" y1="0" y2="1">
                  <stop stopColor="var(--brand-line)" stopOpacity=".22" />
                  <stop offset="1" stopColor="var(--brand-line)" stopOpacity=".015" />
                </linearGradient>
              </defs>
              {[0, 1, 2, 3, 4].map((n) => (
                <path
                  key={n}
                  d={"M0 " + (10 + n * 34) + "h600"}
                  stroke="#e2e9ee"
                  strokeDasharray={n === 4 ? "0" : "4 4"}
                />
              ))}
              <path d={line + " L600 146H0Z"} fill="url(#area)" />
              <path
                d={line}
                fill="none"
                stroke="var(--brand-line)"
                strokeWidth="2.5"
                vectorEffect="non-scaling-stroke"
              />
              {points.map(([x, v], i) => (
                <circle
                  key={i}
                  cx={x}
                  cy={v}
                  r={i === hover ? 5 : 3.4}
                  fill="white"
                  stroke="var(--brand-line)"
                  strokeWidth="2"
                />
              ))}
            </svg>
            {!total && (
              <div className="pointer-events-none absolute inset-x-0 top-16 text-center text-xs text-slate-400">
                暂无已结算的调用
              </div>
            )}
            <div className="-mx-3 flex justify-between">
              {days.map(({ label, value }, i) => (
                <button
                  key={label}
                  aria-label={label + " " + num(value)}
                  onFocus={() => focus(i)}
                  onBlur={() => focus(null)}
                  onMouseEnter={() => focus(i)}
                  onMouseLeave={() => focus(null)}
                  onClick={() => focus(i)}
                  className={
                    "-mt-[156px] pt-[156px] text-[11px] " + (hover === i ? "text-accent-text" : "text-slate-500")
                  }
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </Panel>
  )
}

export default function Overview() {
  const { s, go } = useConsole()
  const a = s.info
  if (!a) return <Start />
  const root = !!s.user.root
  const models = s.models.filter((x) => x.granted && x.enabled && x.online)
  const ok = a.expires > Date.now()
  const mine = s.budgets.find((x) => x.email === s.user.email)
  const personal = mine?.budget ? mine.budget - mine.spent : Infinity
  const workspace = a.budget ? a.budget - s.spent : Infinity
  const min = Math.min(...models.map((x) => x.price))
  const setup = root && !a.used && !a.expires && !a.plan
  const steps = [
    ["录入模型", "供应商与模型", s.models.length > 0],
    ["授权工作区", "模型访问", models.length > 0],
    ["开通套餐", "套餐与充值", ok],
    ["充值点数", "套餐与充值", a.balance > 0 && (!models.length || a.balance >= min)],
  ]
  const issue = [
    [!s.models.length && root, "接入第一个模型", "供应商与模型", "先保存供应商连接，再导入或手动录入模型。"],
    [!models.length, "没有可用的授权模型", "模型访问", "检查工作区授权，以及供应商和模型的启用状态。"],
    [!ok, a.plan ? "套餐已到期" : "尚未开通套餐", "套餐与充值", "开通有效套餐后才能发起模型调用。"],
    [a.used >= a.quota, "套餐次数已用完", "套餐与充值", "请为工作区续订或更换套餐。"],
    [a.balance < min, "工作区余额不足", "套餐与充值", "可用点数不足以支付一次调用。"],
    [Math.min(personal, workspace) < min, "月预算剩余不足", "用量预算", "可调整预算或等待下月重置。"],
  ].find((row) => row[0])
  const metrics = [
    [
      Wallet,
      "可用余额",
      num(a.balance),
      "点",
      "本月消耗 " + num(s.spent) + " 点（含预占）",
      "bg-accent-soft text-accent-text",
      "账单流水",
    ],
    [
      Activity,
      "套餐已用",
      num(a.used),
      " / " + num(a.quota) + " 次",
      <progress key="usage" aria-label="套餐用量" value={a.used} max={a.quota || 1} />,
      "bg-blue-50 text-blue-600",
      "用量预算",
    ],
    [
      Box,
      "已授权并启用",
      num(models.length),
      "个模型",
      "查看模型及单次点数",
      "bg-violet-50 text-violet-600",
      "模型访问",
    ],
    [
      KeyRound,
      "我的密钥",
      num(s.keys.filter((k) => !k.revoked && k.email === s.user.email).length),
      "个",
      "仅统计有效密钥",
      "bg-orange-50 text-orange-600",
      "API 密钥",
    ],
  ]
  return (
    <div className="space-y-5">
      {setup ? (
        <Panel
          title="开通模型服务"
          description="完成以下配置后，工作区成员即可使用客户端发起对话。"
          actions={<Badge tone="green">{steps.filter((x) => x[2]).length} / 4 已完成</Badge>}
        >
          <div className="grid grid-cols-2 gap-2 px-5 pb-5 lg:grid-cols-4">
            {steps.map(([label, link, done], i) => (
              <button
                key={label}
                onClick={() => go(link)}
                className="flex items-center gap-2 rounded-lg bg-slate-50 p-3 text-left text-[13px] font-medium hover:bg-accent-soft"
              >
                <span
                  className={
                    "grid size-6 shrink-0 place-items-center rounded-full border text-xs " +
                    (done ? "border-emerald-600 bg-emerald-600 text-white" : "border-slate-200 bg-white text-slate-500")
                  }
                >
                  {done ? <Check size={14} /> : i + 1}
                </span>
                {label}
                <ChevronRight size={15} className="ml-auto shrink-0 text-slate-400" />
              </button>
            ))}
          </div>
        </Panel>
      ) : (
        issue && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-amber-200/70 bg-[#fffaf0] p-4">
            <CircleAlert size={19} className="text-amber-600" />
            <div className="min-w-44 flex-1">
              <h2 className="font-medium text-amber-950">{issue[1]}</h2>
              <div className="mt-0.5 text-[13px] text-amber-900/75">
                {root ? issue[3] : "请联系管理员检查工作区配置。"}
              </div>
            </div>
            {root && (
              <Button variant="secondary" onClick={() => go(issue[2])}>
                {issue[2]} <ArrowRight size={14} />
              </Button>
            )}
          </div>
        )
      )}
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4 xl:gap-4">
        {metrics.map(([Icon, k, v, suffix, hint, tone, tab]) => (
          <button key={k} onClick={() => go(tab)} className="panel p-3.5 text-left hover:border-accent sm:p-5">
            <div className="flex items-center justify-between gap-1 text-[13px] text-slate-500">
              {k}
              <span className={"rounded-lg p-2 " + tone}>
                <Icon size={17} />
              </span>
            </div>
            <div className="mt-2 flex flex-wrap items-baseline gap-1.5 text-[23px] font-semibold tracking-tight wrap-anywhere sm:text-[28px]">
              {v}
              <span className="text-xs font-normal text-slate-500">{suffix}</span>
            </div>
            <div className="mt-2 flex min-h-5 items-center text-xs text-slate-500">{hint}</div>
          </button>
        ))}
      </div>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1.8fr)_minmax(320px,1fr)]">
        <Trend />
        <Panel
          title="工作区订阅"
          actions={<Badge tone={ok ? "green" : "amber"}>{ok ? "生效中" : a.plan ? "已过期" : "未开通"}</Badge>}
        >
          <div className="px-5 pb-5">
            <div className="text-xl font-semibold wrap-anywhere">{a.plan || "暂无套餐"}</div>
            <div className="my-4 space-y-3 text-[13px]">
              {[
                ["到期时间", date(a.expires)],
                ["剩余次数", num(a.quota - a.used) + " 次"],
                ["本月预算", a.budget ? num(a.budget) + " 点" : "不限"],
              ].map(([k, v]) => (
                <div key={k} className="flex justify-between">
                  <span className="text-slate-500">{k}</span>
                  <span>{v}</span>
                </div>
              ))}
            </div>
            <Button variant="secondary" className="w-full" onClick={() => go(root ? "套餐与充值" : "用量预算")}>
              {root ? "管理套餐与充值" : "查看用量预算"} <ChevronRight size={14} />
            </Button>
          </div>
        </Panel>
      </div>
      <Panel
        title="最近流水"
        actions={
          <Button variant="link" onClick={() => go("账单流水")}>
            查看全部 <ArrowRight size={14} />
          </Button>
        }
      >
        {s.ledger.length ? (
          <div className="overflow-x-auto">
            <table className="activity-table">
              <thead>
                <tr>
                  {["时间", "账号", "模型 / 业务", "点数变动", "状态"].map((k) => (
                    <th key={k}>{k}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {s.ledger.slice(0, 5).map((x) => (
                  <tr key={x.id}>
                    <td>{date(x.time)}</td>
                    <td>{x.email}</td>
                    <td>{x.model || x.state}</td>
                    <td className={x.amount > 0 ? "font-medium text-emerald-700" : ""}>
                      {x.state === "已释放" ? "0" : (x.amount > 0 ? "+" : "") + num(x.amount)}
                    </td>
                    <td>
                      <Badge
                        tone={x.state === "预占" ? "amber" : ["充值", "已结算"].includes(x.state) ? "green" : "gray"}
                      >
                        {x.state}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title="还没有流水" description="充值、调用和冲正记录将显示在这里。" />
        )}
      </Panel>
    </div>
  )
}
