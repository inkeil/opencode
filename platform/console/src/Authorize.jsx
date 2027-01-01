import { useEffect, useState } from "react"
import { LoaderCircle, Monitor, UserRound } from "lucide-react"
import { LoginForm, LoginLayout } from "./Account"
import { useQuickLogin } from "./QuickLogin"
import { request } from "./context"
import { useBrand } from "./Brand"
import { Button, Notice } from "./ui"

function callback(target, info, approve) {
  const query = new URLSearchParams(location.search)
  let url
  try {
    url = new URL(target)
  } catch {
    return null
  }
  if (
    url.protocol !== "http:" ||
    url.hostname !== "127.0.0.1" ||
    Number(url.port) < 1024 ||
    url.pathname !== "/oauth/callback" ||
    url.username ||
    url.password ||
    url.hash ||
    url.origin + url.pathname !== info.redirect ||
    info.redirect !== query.get("redirect_uri")
  )
    return null
  const params = url.searchParams
  if (
    !params.get("state") ||
    params.get("state") !== query.get("state") ||
    params.get("iss") !== info.origin ||
    Array.from(params.keys()).length !== 3
  )
    return null
  if (approve ? !params.get("code") : params.get("error") !== "access_denied") return null
  return url.href
}

export default function Authorize({ result }) {
  const { brand } = useBrand()
  const [info, setInfo] = useState(null)
  const [switching, setSwitching] = useState(false)
  const { start, pending, setPending, error, setError } = useQuickLogin()
  const busy = !!pending

  async function load(credentials, returned) {
    setPending(credentials ? "登录" : "授权信息")
    setError("")
    try {
      if (credentials) {
        await request("登录", credentials)
        setInfo(null)
      }
      const account = await request("授权信息", { query: location.search })
      setInfo(account)
      setSwitching(!!account.email && !!returned?.message)
      if (returned?.message) setError(returned.message)
      else if ((credentials || returned?.success) && !account.email)
        setError("登录状态未保存，请允许本站使用 Cookie 后重试")
    } catch (err) {
      setError(err.message)
    } finally {
      setPending("")
    }
  }

  useEffect(() => {
    document.title = "桌面端授权 · " + brand.name
  }, [brand.name])
  useEffect(() => {
    load(null, result)
  }, [])

  async function decide(approve) {
    setPending(approve ? "允许" : "拒绝")
    setError("")
    try {
      const result = await request("桌面授权", { query: location.search, approve, email: info.email })
      const destination = callback(result.location, info, approve)
      if (!destination) throw Error("回调地址或授权状态无效，请从桌面端重新发起登录")
      location.replace(destination)
    } catch (err) {
      setPending("")
      setSwitching(false)
      setInfo(err.status === 401 ? { ...info, email: null } : null)
      setError(err.status === 401 ? "登录已过期，请重新登录后确认授权" : err.message)
    }
  }

  if (!info)
    return (
      <LoginLayout>
        <h1 className="mb-4 text-xl font-semibold">桌面端授权</h1>
        {error ? (
          <>
            <Notice tone="red">{error}</Notice>
            <Button className="mt-5 h-11 w-full" onClick={() => load()}>
              重新检查授权请求
            </Button>
          </>
        ) : (
          <p role="status" className="flex items-center gap-2 text-slate-500">
            <LoaderCircle size={17} className="animate-spin" />
            正在检查授权请求
          </p>
        )}
      </LoginLayout>
    )

  if (!info.email || switching)
    return (
      <LoginLayout>
        <h1 className="text-[28px] font-semibold tracking-tight wrap-anywhere">
          {switching ? "切换账号" : "登录 " + brand.name}
        </h1>
        <p className="mt-2 text-slate-600">
          {switching ? "登录后，浏览器中的控制台也会切换账号。" : "登录后，再确认是否授权桌面端访问。"}
        </p>
        <p className="mt-1 mb-7 text-[13px] wrap-anywhere text-slate-500">{info.origin}</p>
        <LoginForm
          busy={busy}
          submitting={pending === "登录"}
          pending={pending}
          onStart={start}
          error={error}
          onLogin={load}
        />
        <div className="mt-3 flex justify-center gap-4">
          {switching && (
            <Button variant="link" disabled={busy} onClick={() => load()}>
              返回原账号
            </Button>
          )}
          <Button variant="ghost" disabled={busy} onClick={() => decide(false)}>
            {pending === "拒绝" ? "正在返回" : "拒绝授权"}
          </Button>
        </div>
      </LoginLayout>
    )

  return (
    <LoginLayout wide>
      <div className="mb-4 flex items-center gap-2 font-medium text-accent-text">
        <Monitor size={18} /> 桌面端登录
      </div>
      <h1 className="text-[26px] font-semibold tracking-tight wrap-anywhere">授权 {brand.name}</h1>
      <p className="mt-2 wrap-anywhere text-slate-500">{info.origin}</p>
      <div className="my-6 flex items-center gap-2.5 rounded-xl bg-slate-50 px-4 py-3">
        <UserRound size={17} className="shrink-0 text-slate-500" />
        <strong className="grow font-medium wrap-anywhere">{info.campusId || info.email}</strong>
        <Button variant="link" disabled={busy} onClick={() => setSwitching(true)}>
          切换账号
        </Button>
      </div>
      <p className="font-medium">授权后，桌面端可以使用你的账号</p>
      <ul className="mt-2 mb-5 list-disc space-y-1.5 pl-5 leading-relaxed text-slate-600 marker:text-accent">
        <li>访问你已加入的工作区，查看可用模型。</li>
        <li>调用模型，可能消耗工作区额度。</li>
        {typeof info.rememberDevice === "boolean" && (
          <li className="wrap-anywhere">
            {info.deviceName ? "设备「" + info.deviceName + "」" : "此设备"}
            {info.rememberDevice
              ? "将保持登录，最长 30 天。连续 7 天未使用需重新授权。可在个人设置中退出此设备。"
              : "仅在本次使用期间保持登录，正常退出客户端后需重新授权。"}
          </li>
        )}
      </ul>
      <Notice tone="amber">仅当你刚刚在本机的 {brand.name} 桌面端发起登录时才允许授权。若非本人操作，请拒绝。</Notice>
      <div className="mt-6 grid grid-cols-2 gap-3">
        <Button variant="secondary" className="h-11 text-[15px]" disabled={busy} onClick={() => decide(false)}>
          {pending === "拒绝" ? "正在返回" : "拒绝"}
        </Button>
        <Button className="h-11 text-[15px]" disabled={busy} onClick={() => decide(true)}>
          {pending === "允许" ? "正在授权" : "允许授权"}
        </Button>
      </div>
    </LoginLayout>
  )
}
