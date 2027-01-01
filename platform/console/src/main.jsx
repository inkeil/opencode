import { useEffect, useState, useRef } from "react"
import { createRoot } from "react-dom/client"
import { createPortal } from "react-dom"
import {
  LayoutDashboard,
  KeyRound,
  Boxes,
  WalletCards,
  Users,
  FileClock,
  DatabaseZap,
  Settings2,
  ReceiptText,
  LogOut,
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  ChevronsUpDown,
  Building2,
  Menu,
  X,
  Layers3,
  ChevronRight,
  LoaderCircle,
  PanelLeft,
  MonitorCog,
  BookOpen,
} from "lucide-react"
import { Announcement, BrandIcon, BrandProvider, Credits, useBrand } from "./Brand"
import ClientManagement from "./ClientManagement"
import Skills from "./Skills"
import { ConsoleContext, request, useConsole } from "./context"
import Authorize from "./Authorize"
import { loginResult } from "./QuickLogin"
import { Modal, Button, Badge } from "./ui"
import { Login, Settings, Keys } from "./Account"
import Overview from "./Overview"
import Catalog from "./Catalog"
import Models from "./Models"
import Directory from "./Directory"
import Members from "./Members"
import Billing, { modeLabel } from "./Billing"
import "./main.css"

const pages = {
  概览: ["overview", LayoutDashboard, Overview],
  模型访问: ["models", Boxes, Models],
  "API 密钥": ["keys", KeyRound, Keys],
  用量预算: ["usage", WalletCards, Members],
  用量明细: ["ledger", ReceiptText, Billing],
  成员管理: ["members", Users, Members],
  审计日志: ["audit", FileClock, Billing],
  工作区与账号: ["directory", Building2, Directory],
  供应商与模型: ["providers", DatabaseZap, Catalog],
  计费模式: ["plans", Layers3, Billing],
  客户端管理: ["clients", MonitorCog, ClientManagement],
  技能中心: ["skills", BookOpen, Skills],
  个人设置: ["settings", Settings2, Settings],
}
const home = "概览"
const fromHash = () => Object.keys(pages).find((k) => "#/" + pages[k][0] === location.hash.split("?")[0]) || home
function routeSpace() {
  const id = new URLSearchParams(location.hash.split("?")[1]).get("space")
  return /^[1-9]\d{0,14}$/.test(id) ? id : ""
}
function groups(s) {
  const items = s.active
    ? [home, "模型访问", "API 密钥", "用量预算", "用量明细", ...(s.manager ? ["成员管理", "审计日志"] : [])]
    : [home, ...(s.user.root ? ["审计日志"] : [])]
  return [
    { label: "工作区", items: items },
    ...(s.user.root
      ? [{ label: "平台管理", items: ["工作区与账号", "供应商与模型", "计费模式", "客户端管理", "技能中心"] }]
      : []),
  ]
}
function allowed(s, tab) {
  return tab === "个人设置" || groups(s).some((g) => g.items.includes(tab)) ? tab : home
}

function Shell({ logout, loading }) {
  const { brand } = useBrand()
  const { s, space, switchSpace, tab, go, busy, refresh } = useConsole()
  const [nav, setNav] = useState(false)
  const role = s.user.root ? "平台管理员" : s.manager ? "工作区管理员" : s.active ? "工作区成员" : "普通账号"
  const account = s.user.campusId || s.user.email
  const section = groups(s).find((g) => g.items.includes(tab))?.label || "账号"
  const Page = pages[tab][2]
  useEffect(() => {
    if (!nav) return
    const key = (e) => {
      if (e.key === "Escape") setNav(false)
    }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [nav])
  const link = (name) => {
    const Icon = pages[name][1]
    return (
      <button
        type="button"
        className="nav-item"
        aria-current={tab === name ? "page" : undefined}
        key={name}
        onClick={() => {
          setNav(false)
          go(name)
        }}
      >
        <Icon size={18} />
        {name}
      </button>
    )
  }
  const name = s.active?.name || "尚无工作区"
  return (
    <div className="min-h-dvh lg:pl-[232px]">
      {nav && (
        <button
          className="fixed inset-0 z-30 bg-slate-900/30 lg:hidden"
          aria-label="收起菜单"
          onClick={() => setNav(false)}
        />
      )}
      <aside
        className={
          "fixed inset-y-0 left-0 z-40 w-[232px] flex-col border-r border-[#e1e7eb] bg-white " +
          (nav ? "flex" : "hidden lg:flex")
        }
      >
        <div className="flex h-[76px] shrink-0 items-center gap-2.5 px-5">
          <BrandIcon logoUrl={brand.logoUrl} className="size-10" />
          <div className="min-w-0">
            <div className="truncate text-base font-bold tracking-tight" title={brand.name}>
              {brand.name}
            </div>
            {brand.subtitle && (
              <div className="truncate text-xs text-slate-500" title={brand.subtitle}>
                {brand.subtitle}
              </div>
            )}
          </div>
          <button className="icon-btn ml-auto lg:hidden" onClick={() => setNav(false)} aria-label="关闭菜单">
            <X size={17} />
          </button>
        </div>
        <div className="relative mx-4 mt-1 mb-3 flex h-11 shrink-0 items-center gap-2.5 rounded-lg border border-slate-200 bg-[#fafbfc] px-3 focus-within:ring-2 focus-within:ring-accent">
          <span className="grid size-6 shrink-0 place-items-center rounded-md bg-accent-soft text-xs font-semibold text-accent-text">
            {s.active ? name.slice(0, 1) : "—"}
          </span>
          <span className="truncate text-[13px] font-medium">{name}</span>
          <ChevronsUpDown className="ml-auto shrink-0 text-slate-400" size={15} />
          <select
            aria-label="切换工作区"
            className="absolute! inset-0 h-full! w-full opacity-0"
            value={space}
            disabled={busy || !space}
            onChange={(e) => {
              setNav(false)
              switchSpace(e.target.value)
            }}
          >
            {!space && <option value="">尚无工作区</option>}
            {s.spaces.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </select>
        </div>
        <nav className="min-h-0 flex-1 space-y-5 overflow-y-auto px-3 pt-2 pb-5">
          {groups(s).map((g) => (
            <div key={g.label} className="space-y-0.5">
              <div className="px-3 pb-1.5 text-xs font-medium text-slate-400">{g.label}</div>
              {g.items.map(link)}
            </div>
          ))}
        </nav>
        <div className="border-t border-slate-100 p-3">
          {link("个人设置")}
          <div className="mt-1 flex items-center gap-2.5 py-2 pl-2">
            <span className="grid size-8 shrink-0 place-items-center rounded-full bg-accent-soft font-semibold text-accent-text">
              {account.slice(0, 1).toUpperCase()}
            </span>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[13px] font-medium" title={account}>
                {account}
              </div>
              <div className="text-xs text-slate-500">{role}</div>
            </div>
            <button onClick={logout} disabled={busy} className="icon-btn" title="退出登录" aria-label="退出登录">
              <LogOut size={16} />
            </button>
          </div>
        </div>
      </aside>
      <header className="flex h-[60px] items-center gap-2 border-b border-[#e1e7eb] bg-white px-4 text-[13px] text-slate-500 sm:px-7 lg:px-9">
        <button type="button" className="icon-btn -ml-1 lg:hidden" onClick={() => setNav(true)} aria-label="展开菜单">
          <Menu size={20} />
        </button>
        <PanelLeft className="mr-1 hidden lg:block" size={16} />
        <BrandIcon logoUrl={brand.logoUrl} className="size-6 lg:hidden" />
        <span className="truncate font-medium lg:hidden" title={brand.name}>
          {brand.name}
        </span>
        <span className="hidden truncate lg:inline">{section === "工作区" && s.active ? name : section}</span>
        <ChevronRight size={14} className="shrink-0 text-slate-400" />
        <span className="shrink-0 text-slate-700">{tab}</span>
        <button
          type="button"
          className="ml-auto inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2 py-2 hover:bg-slate-50"
          onClick={() => refresh()}
          disabled={loading || busy}
        >
          <RefreshCw size={14} className={loading ? "animate-spin" : ""} />
          刷新
        </button>
      </header>
      <main className="mx-auto max-w-[1512px] px-4 pt-6 pb-12 sm:px-7 lg:px-9 lg:pt-7">
        <Announcement />
        <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-[24px] leading-tight font-semibold tracking-tight">
            {tab === home && space ? "工作区概览" : tab}
          </h1>
          {tab === home &&
            (s.user.root ? (
              <Button variant="secondary" size="sm" onClick={() => go("计费模式")}>
                {modeLabel(s.billingMode)} · 计费模式 <ChevronRight size={14} />
              </Button>
            ) : (
              <Badge tone="blue">{modeLabel(s.billingMode)}</Badge>
            ))}
        </div>
        <Page key={[tab, space, s.user.email, role].join(":")} />
        <Credits className="mt-8 justify-center text-slate-500" />
      </main>
    </div>
  )
}

function App({ result }) {
  const { brand } = useBrand()
  const [logoutUrl, setLogoutUrl] = useState("")
  const [s, setState] = useState()
  const [tab, setTab] = useState(fromHash)
  const [busy, setBusy] = useState(false)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState(null)
  const [prompt, setPrompt] = useState(null)
  const [failure, setFailure] = useState("")
  const [loginError, setLoginError] = useState("")
  const timer = useRef()
  const sequence = useRef(0)
  const lock = useRef(false)
  const params = useRef({})
  const space = String(s?.active?.id ?? "")
  function toast(text, tone) {
    clearTimeout(timer.current)
    setMessage({ text, tone })
    timer.current = setTimeout(() => setMessage(null), tone === "error" ? 5500 : 3000)
  }
  function confirm(options) {
    return new Promise((resolve) => setPrompt({ ...options, resolve }))
  }
  function finish(answer) {
    prompt.resolve(answer)
    setPrompt(null)
  }
  function reset() {
    setLogoutUrl("")
    sequence.current++
    params.current = {}
    setState(null)
    setPrompt(null)
    setMessage(null)
    setTab(home)
    setLoading(false)
    setFailure("")
    history.replaceState(null, "", location.pathname)
  }
  async function call(action, data = {}, signal) {
    try {
      return await request(action, { space, ...data }, signal)
    } catch (err) {
      if (err.status !== 401 || action === "登录") throw err
      reset()
      if (s) setLoginError("会话已过期，请重新登录")
      throw Error("请重新登录")
    }
  }
  function locate(page, id, replace = false) {
    const url = "#/" + pages[page][0] + (id ? "?space=" + id : "")
    if (location.hash !== url) history[replace ? "replaceState" : "pushState"](null, "", url)
    setTab(page)
  }
  async function read(query = params.current, id = space, page = tab, replace = true) {
    const n = ++sequence.current
    setLoading(true)
    setFailure("")
    try {
      const result = await call("读取", { ...query, space: String(id || ""), overview: page === home ? "1" : "0" })
      if (n !== sequence.current) return null
      const next = allowed(result, page)
      if (next === home && page !== home && result.active) return read({}, result.active.id, home)
      setState(result)
      params.current = query
      locate(next, result.active?.id, replace)
      if (next !== tab || String(result.active?.id || "") !== space) window.scrollTo(0, 0)
      return result
    } catch (error) {
      if (n !== sequence.current) return null
      if (error.message === "无工作区权限" && id) {
        toast("工作区权限已变化，已刷新可访问范围", "error")
        return read({}, "", home)
      }
      if (s) toast(error.message, "error")
      else setFailure(error.message)
      return null
    } finally {
      if (n === sequence.current) setLoading(false)
    }
  }
  useEffect(() => {
    read({}, routeSpace()).then((account) => {
      if (!result) return
      if (!account) setLoginError(result.success ? "请允许本站使用 Cookie 后重新登录" : result.message)
      else if (result.message) toast(result.message, result.success ? undefined : "error")
    })
  }, [])
  useEffect(() => {
    const back = () => {
      if (s && !lock.current) read({}, routeSpace(), fromHash())
    }
    window.addEventListener("popstate", back)
    return () => window.removeEventListener("popstate", back)
  })
  useEffect(() => {
    document.title = (s ? tab : "登录") + " · " + brand.name + " 控制台"
  }, [tab, s, brand.name])
  async function act(action, data = {}, success = "操作成功") {
    if (lock.current) return null
    lock.current = true
    setBusy(true)
    setLoginError("")
    try {
      const result = await call(action, data)
      if (["退出", "修改密码"].includes(action)) {
        reset()
        if (action === "退出" && result.logoutUrl) setLogoutUrl(result.logoutUrl)
        if (action === "修改密码") toast("密码已更改，请重新登录")
        return result
      }
      const value = await read(params.current, String(result.space ?? (result.resetSpace ? "" : space)))
      if (success && value) toast(success)
      if (!value && action !== "登录") toast("操作已保存，请刷新查看最新数据", "error")
      return { ...result, updated: value }
    } catch (error) {
      if (action === "登录") setLoginError(error.message)
      else toast(error.message, "error")
      if (error.status === 403 || (error.status === 409 && action === "设置计费模式")) await read()
      return null
    } finally {
      setBusy(false)
      lock.current = false
    }
  }
  const go = (page, query = {}) => {
    if (!lock.current && page !== tab) return read(query, space, page, false)
  }
  const switchSpace = (id, page = home) => read({}, id, page, false)
  const api = {
    s,
    tab,
    space,
    go,
    switchSpace,
    query: params.current,
    refresh: (query) => read(query),
    act,
    call,
    toast,
    confirm,
    busy,
  }
  const logout = async () => {
    if (await confirm({ title: "退出登录", body: "将结束当前浏览器会话，桌面客户端不受影响。", confirm: "退出" }))
      act("退出")
  }
  const failed = message?.tone === "error"
  return (
    <ConsoleContext.Provider value={api}>
      {s ? (
        <Shell logout={logout} loading={loading} />
      ) : failure ? (
        <div className="grid min-h-dvh place-content-center justify-items-center gap-5 p-5 text-center">
          <BrandIcon logoUrl={brand.logoUrl} className="size-12" />
          <p className="text-lg font-semibold wrap-anywhere">{brand.name}</p>
          <p>{failure}</p>
          <Button onClick={() => read()}>重试</Button>
          <Credits className="justify-center text-slate-500" />
        </div>
      ) : s === null ? (
        <Login error={loginError} logoutUrl={logoutUrl} />
      ) : (
        <div className="grid min-h-dvh place-content-center justify-items-center gap-4 px-6 text-center" role="status">
          <BrandIcon logoUrl={brand.logoUrl} className="size-16" />
          <p className="text-lg font-semibold wrap-anywhere">{brand.name}</p>
          <LoaderCircle aria-label="正在加载" className="size-5 animate-spin text-accent" />
        </div>
      )}
      {prompt && (
        <Modal title={prompt.title} onClose={() => finish(false)}>
          <div className="text-sm leading-6 whitespace-pre-line text-slate-600 wrap-anywhere">{prompt.body}</div>
          <div className="modal-actions">
            <Button variant="secondary" onClick={() => finish(false)}>
              取消
            </Button>
            <Button variant={prompt.danger ? "danger" : "primary"} onClick={() => finish(true)}>
              {prompt.confirm || "确认"}
            </Button>
          </div>
        </Modal>
      )}
      {message &&
        createPortal(
          <div
            role={failed ? "alert" : "status"}
            onClick={() => setMessage(null)}
            className={
              "fixed top-5 left-1/2 z-[100] flex max-w-[90vw] -translate-x-1/2 items-center gap-2 rounded-xl px-4 py-3 text-sm text-white shadow-lg " +
              (failed ? "bg-red-800" : "bg-[#163c38]")
            }
          >
            {failed ? <AlertCircle size={17} /> : <CheckCircle2 className="text-emerald-300" size={17} />}{" "}
            {message.text}
          </div>,
          (failed && Array.from(document.querySelectorAll("dialog[open]")).at(-1)) || document.body,
        )}
    </ConsoleContext.Provider>
  )
}
const result = loginResult()
createRoot(document.getElementById("app")).render(
  <BrandProvider>
    {location.pathname === "/oauth/authorize" ? <Authorize result={result} /> : <App result={result} />}
  </BrandProvider>,
)
