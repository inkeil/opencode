import { useEffect, useState } from "react"
import { ExternalLink, LoaderCircle, GraduationCap } from "lucide-react"
import { request } from "./context"
import { Button, Notice } from "./ui"

export function loginResult() {
  const hash = new URLSearchParams(location.hash.slice(1))
  if (!hash.has("oauth")) return null
  const status = hash.get("oauth")
  const bind = hash.get("mode") === "bind" || status === "bound" || status === "conflict"
  const route = bind && location.pathname === "/" ? "#/settings" : ""
  history.replaceState(null, "", location.pathname + location.search + route)
  if (status === "login") return { success: true }
  if (status === "bound") return { success: true, message: "登录方式已绑定" }
  if (status === "unbound") {
    return { message: "此账号尚未绑定。请先使用邮箱和密码登录控制台，在「个人设置」中绑定后再试。" }
  }
  if (status === "conflict") return { message: "此登录方式已关联其他账号，请检查绑定关系。" }
  if (status === "denied") return { message: bind ? "已取消绑定" : "已取消快捷登录" }
  return { message: bind ? "绑定未完成，请重新发起绑定。" : "快捷登录未完成，请重试或使用邮箱登录。" }
}

export async function startLogin(id, mode, send = request) {
  const query = location.pathname === "/oauth/authorize" ? location.search : ""
  const result = await send("发起快捷登录", { id, mode, query })
  let url
  try {
    url = new URL(result.location)
  } catch {
    throw Error("授权地址无效，请联系平台管理员")
  }
  if (url.protocol !== "https:" || url.username || url.password) throw Error("授权地址无效，请联系平台管理员")
  location.assign(url.href)
}

export function useQuickLogin() {
  const [pending, setPending] = useState("")
  const [error, setError] = useState("")
  async function start(id) {
    setPending(id)
    setError("")
    try {
      await startLogin(id, "login")
    } catch (err) {
      setPending("")
      setError(err.message)
    }
  }
  return { start, pending, setPending, error, setError }
}

export function QuickLogin({ busy, pending, onStart }) {
  const [providers, setProviders] = useState([])
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    request("快捷登录列表")
      .then((result) => setProviders(result.providers))
      .catch(() => setFailed(true))
  }, [])
  if (failed) return <Notice className="mt-4">暂时无法加载快捷登录方式，你可以使用邮箱登录。</Notice>
  if (!providers.length) return null
  return (
    <div className="mt-5 space-y-2.5">
      <div className="mb-3 flex items-center gap-3 text-xs text-slate-500">
        <span className="h-px grow bg-slate-200" />
        快捷登录
        <span className="h-px grow bg-slate-200" />
      </div>
      {providers.map((provider) => (
        <Button
          key={provider.id}
          variant="secondary"
          className="min-h-10 w-full text-sm"
          disabled={busy}
          onClick={() => onStart(provider.id)}
        >
          {pending === provider.id ? (
            <LoaderCircle className="shrink-0 animate-spin" size={16} />
          ) : provider.type === "cas" ? (
            <GraduationCap className="shrink-0" size={18} />
          ) : (
            <ExternalLink className="shrink-0" size={16} />
          )}
          <span className="wrap-anywhere whitespace-normal">使用 {provider.name} 登录</span>
        </Button>
      ))}
      <p className="text-center text-xs text-slate-500">首次使用，请先到控制台「个人设置」绑定账号</p>
    </div>
  )
}
