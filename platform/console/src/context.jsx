import { createContext, useContext } from "react"

export const ConsoleContext = createContext(null)
export function useConsole() {
  return useContext(ConsoleContext)
}

export async function request(action, data = {}, signal) {
  const response = await fetch("/api/experimental/console/action", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action, ...data }),
    signal: signal || AbortSignal.timeout(30000),
    redirect: "error",
  }).catch((err) => {
    throw signal?.aborted ? err : new Error("无法连接服务，请检查网络后重试")
  })
  const result = await response.json().catch(() => {
    throw Object.assign(Error("服务响应异常，请稍后重试"), { status: response.status })
  })
  if (!response.ok) throw Object.assign(Error(result.error?.message || "请求失败"), { status: response.status })
  return result
}
