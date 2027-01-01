import { useState } from "react"
import { Mail, LockKeyhole, Eye, EyeOff, ArrowRight, LoaderCircle, Plus, Globe2, Monitor } from "lucide-react"
import universityLogo from "../public/huanghuai-university.png?inline"
import { useConsole } from "./context"
import { Announcement, BrandIcon, Credits, defaultBrand, useBrand } from "./Brand"
import { QuickLogin, useLoginProviders, useQuickLogin } from "./QuickLogin"
import LoginMethods from "./LoginMethods"
import { Button, Badge, CopyValue, Modal, Panel, Field, Empty, Notice, Search, date } from "./ui"

function LoginArt() {
  return (
    <svg
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-[32%] w-full"
      viewBox="0 0 600 210"
      preserveAspectRatio="none"
      stroke="var(--brand-light)"
      strokeWidth=".85"
      fill="none"
    >
      {Array.from({ length: 22 }, (_, i) => (
        <path
          key={i}
          d={`M-10 ${30 + i * 5} C160 ${240 - i * 7} 344 ${8 + i * 10} 610 ${85 - i * 3}`}
          opacity={0.28 - i * 0.009}
        />
      ))}
    </svg>
  )
}

export function LoginLayout({ children, wide }) {
  const { brand } = useBrand()
  const campus = brand.name === defaultBrand.name && brand.vendor === defaultBrand.vendor
  return (
    <main className="grid min-h-dvh bg-white md:grid-cols-[46%_minmax(0,1fr)]">
      <div
        className="artwork relative isolate hidden min-w-0 flex-col p-10 text-center text-white md:flex xl:p-14"
        data-campus={(campus && brand.accent.toLowerCase() === defaultBrand.accent.toLowerCase()) || undefined}
      >
        <LoginArt />
        <div className="my-auto flex flex-col items-center pt-10 pb-20 wrap-anywhere">
          <div className={campus ? "drop-shadow-xl" : "rounded-xl bg-white p-1.5 shadow-xl"}>
            <BrandIcon logoUrl={brand.logoUrl} className="size-28 lg:size-36" />
          </div>
          <h2 className="mt-9 text-4xl leading-tight font-semibold tracking-wide lg:text-5xl">{brand.name}</h2>
          {campus && (
            <>
              <p lang="en" className="mt-3 text-xs font-medium tracking-[0.2em] text-white/85 uppercase lg:text-sm">
                Smart Huanghuai
              </p>
              <div aria-hidden="true" className="mt-6 h-0.5 w-12 bg-[#f3ad00]" />
            </>
          )}
          {brand.subtitle && <p className="mt-6 text-lg leading-relaxed text-white/90 lg:text-xl">{brand.subtitle}</p>}
        </div>
        {campus ? (
          <footer className="flex flex-col items-center gap-3">
            <div className="flex items-center gap-3 text-left">
              <img src={universityLogo} className="size-10 rounded-full" alt="" />
              <div>
                <p className="font-semibold tracking-[0.25em]">{brand.vendor}</p>
                <p lang="en" className="text-[10px] tracking-wider text-white/80 uppercase">
                  Huanghuai University
                </p>
              </div>
            </div>
            {brand.copyright && <p className="text-xs text-white/80">{brand.copyright}</p>}
          </footer>
        ) : (
          <Credits className="justify-center text-white/80" />
        )}
      </div>
      <div className="flex min-w-0 items-center justify-center p-6">
        <div className={wide ? "w-full max-w-[420px]" : "w-full max-w-[360px]"}>
          <div className="mb-8 flex items-center gap-3 md:hidden">
            <BrandIcon logoUrl={brand.logoUrl} className="size-12" />
            <div className="min-w-0 wrap-anywhere">
              <p className="text-lg font-semibold">{brand.name}</p>
              {brand.subtitle && <p className="text-[13px] text-slate-500">{brand.subtitle}</p>}
            </div>
          </div>
          <Announcement />
          {children}
          <Credits className="mt-8 justify-center text-slate-500 md:hidden" />
        </div>
      </div>
    </main>
  )
}

function CampusLogout({ url }) {
  let target
  try {
    target = new URL(url)
    if (target.protocol !== "https:" || target.username || target.password || target.search || target.hash) return null
  } catch {
    return null
  }
  return (
    <Notice className="mb-5" tone="amber">
      已退出控制台。校园账号可能仍在登录，注销会影响其他校园系统。
      <a href={target.href} target="_blank" rel="noopener noreferrer" className="ml-1 font-medium underline">
        同时注销校园账号
      </a>
    </Notice>
  )
}

export function Login({ error, logoutUrl }) {
  const { act, busy } = useConsole()
  const quick = useQuickLogin()
  return (
    <LoginLayout>
      {logoutUrl && <CampusLogout url={logoutUrl} />}
      <h1 className="text-[28px] font-semibold tracking-tight">登录控制台</h1>
      <p className="mt-2 mb-8 text-slate-500">使用平台账号进入你的工作区</p>
      <LoginForm
        error={quick.error || error}
        busy={busy || !!quick.pending}
        submitting={busy}
        pending={quick.pending}
        onStart={quick.start}
        onLogin={(data) => {
          quick.setError("")
          act("登录", data, "")
        }}
      />
    </LoginLayout>
  )
}

export function LoginForm({ error, busy, submitting, pending, onStart, onLogin }) {
  const [visible, show] = useState(false)
  const providers = useLoginProviders()
  const campus = providers.primary.length > 0
  function submit(e) {
    e.preventDefault()
    if (!busy) onLogin(Object.fromEntries(new FormData(e.currentTarget)))
  }
  return (
    <>
      {error && (
        <Notice tone="red" className="mb-4">
          {error}
        </Notice>
      )}
      <QuickLogin primary providers={providers.primary} busy={busy} pending={pending} onStart={onStart} />
      <form onSubmit={submit} className="space-y-5">
        <Field label="邮箱">
          <div className="relative">
            <Mail size={17} className="absolute top-3.5 left-3 text-slate-400" />
            <input
              type="email"
              autoComplete="username"
              name="email"
              className="h-11 pl-10"
              required
              maxLength={100}
              placeholder="请输入账号邮箱"
            />
          </div>
        </Field>
        <Field label="密码">
          <div className="relative">
            <LockKeyhole size={17} className="absolute top-3.5 left-3 text-slate-400" />
            <input
              type={visible ? "text" : "password"}
              autoComplete="current-password"
              name="password"
              className="h-11 px-10"
              required
              maxLength={256}
              placeholder="请输入密码"
            />
            <button
              type="button"
              aria-label={visible ? "隐藏密码" : "显示密码"}
              className="icon-btn absolute top-1.5 right-1.5"
              onClick={() => show(!visible)}
            >
              {visible ? <EyeOff size={17} /> : <Eye size={17} />}
            </button>
          </div>
        </Field>
        <Button
          type="submit"
          variant={campus ? "secondary" : "primary"}
          className="mt-1 h-11 w-full text-[15px]"
          disabled={busy}
        >
          {submitting ? (
            <>
              <LoaderCircle size={17} className="animate-spin" />
              正在登录
            </>
          ) : (
            <>
              {campus ? "邮箱登录" : "登录"} <ArrowRight size={17} />
            </>
          )}
        </Button>
      </form>
      {providers.failed && <Notice className="mt-4">暂时无法加载快捷登录方式，你可以使用邮箱登录。</Notice>}
      <QuickLogin providers={providers.others} busy={busy} pending={pending} onStart={onStart} />
      <p className="mt-6 text-center text-[13px] text-slate-500">
        {campus ? "登录遇到问题？请联系平台管理员" : "没有账号或忘记密码？请联系平台管理员"}
      </p>
    </>
  )
}

export function Settings() {
  const { s, confirm, act, busy } = useConsole()
  const [show, set] = useState(false),
    [error, setError] = useState("")
  async function save(e) {
    e.preventDefault()
    const { password, repeat } = Object.fromEntries(new FormData(e.currentTarget))
    if (password !== repeat) return setError("两次密码不一致，请重新输入")
    setError("")
    await act("修改密码", { password })
  }
  async function closeOthers() {
    if (
      await confirm({
        title: "退出其他会话",
        body: "其他浏览器和桌面端都将断开，当前会话和独立 API 密钥仍有效。",
        confirm: "退出其他会话",
        danger: true,
      })
    )
      await act("退出其他会话", {}, "已退出其他会话")
  }
  async function revoke(x) {
    const name = x.deviceName || x.kind
    const label = x.created ? date(x.created) + " 登录" : date(x.expires) + " 到期"
    if (
      await confirm({
        title: "退出这台设备？",
        body: `将结束「${name}」的本次登录（${label}）。该设备需要重新授权才能继续使用。其他设备和历史记录不受影响。`,
        confirm: "确认退出",
        danger: true,
      })
    )
      await act("撤销会话", { id: x.id }, "已退出所选设备")
  }
  return (
    <div className="space-y-5">
      <Panel
        title="账号安全"
        description={s.user.campus && "校园账号和密码由学校统一管理。如需修改密码，请前往学校统一身份认证平台。"}
        actions={
          !s.user.campus && (
            <Button
              variant="secondary"
              onClick={() => {
                set(true)
                setError("")
              }}
            >
              <LockKeyhole size={15} />
              修改密码
            </Button>
          )
        }
      >
        <div className="flex flex-wrap gap-x-16 gap-y-4 px-5 pb-6">
          {[
            s.user.campus ? ["校园账号", s.user.campusId] : ["账号邮箱", s.user.email],
            ["账号类型", s.user.root ? "平台管理员" : s.user.campus ? "校园身份" : "普通账号"],
            ...(s.user.root ? [["当前数据库", s.database === "postgres" ? "PostgreSQL" : "SQLite"]] : []),
          ].map(([k, v]) => (
            <div key={k}>
              <div className="mb-1 text-xs text-slate-500">{k}</div>
              <div className="font-medium wrap-anywhere">{v}</div>
            </div>
          ))}
        </div>
      </Panel>
      <LoginMethods />
      <Panel
        title="登录设备"
        description="按登录会话列出。同一台电脑的浏览器与桌面端可分别退出。"
        actions={
          s.sessions.length > 1 && (
            <Button variant="secondary" onClick={closeOthers} disabled={busy}>
              退出其他会话
            </Button>
          )
        }
      >
        {s.sessions.map((x, i) => (
          <div key={x.id || i} className="flex flex-wrap items-center gap-3 border-t border-slate-100 px-5 py-4">
            <div className="rounded-xl bg-slate-100 p-2.5 text-slate-600">
              {x.kind === "控制台" ? <Globe2 size={18} /> : <Monitor size={18} />}
            </div>
            <div className="min-w-0 flex-1 basis-48">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium wrap-anywhere">{x.deviceName || x.kind}</span>
                {x.deviceName && <span className="text-xs text-slate-500">{x.kind}</span>}
                {!!x.currentSession && <Badge tone="green">当前会话</Badge>}
                {x.remembered && <Badge tone="blue">已记住</Badge>}
              </div>
              <div className="mt-1 flex flex-wrap gap-x-4 gap-y-1 text-xs leading-relaxed text-slate-500">
                {x.created && <span>登录于 {date(x.created)}</span>}
                {x.refreshed > x.created && <span>最近续期 {date(x.refreshed)}</span>}
                <span>
                  {x.absoluteExpires ? "未续期将于 " : ""}
                  {date(x.expires)} 到期
                </span>
                {x.absoluteExpires > x.expires && <span>最长至 {date(x.absoluteExpires)}</span>}
              </div>
            </div>
            {!x.currentSession && x.id && (
              <Button variant="secondary" size="sm" disabled={busy} onClick={() => revoke(x)}>
                退出设备
              </Button>
            )}
          </div>
        ))}
      </Panel>
      {show && !s.user.campus && (
        <Modal title="修改密码" description="保存后，所有设备都需要重新登录。" onClose={() => set(false)}>
          <form className="space-y-4" onSubmit={save}>
            {["password", "repeat"].map((v, i) => (
              <Field key={v} label={i ? "确认新密码" : "新密码"}>
                <input
                  type="password"
                  name={v}
                  placeholder="至少 12 位"
                  minLength={12}
                  maxLength={256}
                  autoComplete="new-password"
                  required
                />
              </Field>
            ))}
            {error && <Notice tone="red">{error}</Notice>}
            <div className="modal-actions">
              <Button variant="secondary" onClick={() => set(false)}>
                取消
              </Button>
              <Button disabled={busy} type="submit">
                修改并重新登录
              </Button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  )
}

export function Keys() {
  const { s, confirm, act, busy } = useConsole()
  const [q, search] = useState("")
  const [draft, set] = useState(null)
  const [token, show] = useState("")
  const rows = s.keys.filter((k) =>
    [k.email, k.name, k.prefix].join(" ").toLowerCase().includes(q.trim().toLowerCase()),
  )
  async function save(e) {
    e.preventDefault()
    const name = new FormData(e.currentTarget).get("name")
    if (!name.trim()) return
    const res = draft.id
      ? await act("重命名密钥", { name, id: String(draft.id) }, "密钥用途已更新")
      : await act("生成密钥", { name }, "")
    if (res) {
      set(null)
      show(res.token || "")
    }
  }
  async function remove(k) {
    const action = k.revoked ? "删除密钥" : "撤销密钥"
    const text = k.revoked
      ? "从列表中移除已撤销的密钥，历史用量记录不受影响。"
      : "使用此密钥的程序会立即失去访问权限。此操作无法撤回。"
    if (
      await confirm({
        title: action,
        body: k.email + " · " + k.name + "（" + k.prefix + "…）\n" + text,
        confirm: action,
        danger: true,
      })
    )
      await act(action, { id: String(k.id) }, k.revoked ? "密钥已删除" : "密钥已撤销")
  }
  return (
    <div className="space-y-5">
      <Panel
        title="密钥管理"
        description="第三方应用使用 API 密钥调用工作区模型。桌面客户端可直接用账号登录。"
        actions={
          <Button onClick={() => set({})}>
            <Plus size={16} />
            生成密钥
          </Button>
        }
      >
        <Search placeholder="搜索用途、前缀或所属账号" className="mx-5 mb-4 sm:max-w-sm" value={q} onChange={search} />
        {rows.length ? (
          <div className="overflow-x-auto">
            <table className="key-table">
              <thead>
                <tr>
                  {["用途", "密钥前缀", "所属账号", "状态", "操作"].map((t) => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.map((k) => (
                  <tr key={k.id}>
                    <td>{k.name}</td>
                    <td>
                      <code>{k.prefix}…</code>
                    </td>
                    <td>{k.email}</td>
                    <td>
                      <Badge tone={k.revoked ? "gray" : "green"}>{k.revoked ? "已撤销" : "有效"}</Badge>
                    </td>
                    <td>
                      <div className="flex gap-1">
                        {!k.revoked && (
                          <Button size="sm" variant="ghost" onClick={() => set(k)}>
                            重命名
                          </Button>
                        )}
                        <Button className="text-red-700" variant="ghost" size="sm" onClick={() => remove(k)}>
                          {k.revoked ? "删除" : "撤销"}
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <Empty title={q ? "没有匹配的密钥" : "尚未生成密钥"} />
        )}
      </Panel>
      <Panel title="OpenAI 兼容地址">
        <div className="max-w-xl px-5 pb-5">
          <CopyValue value={location.origin + "/v1"} />
        </div>
      </Panel>
      {draft && (
        <Modal
          title={draft.id ? "重命名密钥" : "生成密钥"}
          description={
            draft.id ? "变更用途不会更换密钥。" : "新密钥归当前账号所有，继承「" + s.info.name + "」的模型权限。"
          }
          onClose={() => set(null)}
        >
          <form onSubmit={save}>
            <Field label="用途">
              <input
                required
                name="name"
                pattern=".*\S.*"
                maxLength={100}
                defaultValue={draft.name}
                placeholder="如研发环境"
              />
            </Field>
            <div className="modal-actions">
              <Button variant="secondary" onClick={() => set(null)}>
                取消
              </Button>
              <Button type="submit" disabled={busy}>
                {draft.id ? "保存" : "生成密钥"}
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {token && (
        <Modal title="请立即保存密钥" description="完整密钥仅显示一次。请将它保存在安全位置。" onClose={() => show("")}>
          <CopyValue value={token} />
          <div className="modal-actions">
            <Button onClick={() => show("")}>我已保存</Button>
          </div>
        </Modal>
      )}
    </div>
  )
}
