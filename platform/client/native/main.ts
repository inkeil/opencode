import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { address, ClientError, current, login, logout, nativeSession, origin, request, saved, summary, type Summary } from "../account"
import { authorize } from "../oauth"
import { prepareLayout } from "./layout"
import { connect } from "../opencode"

type Service = Awaited<ReturnType<typeof connect>>
type Input = Record<string, unknown>

const home = Bun.env.PRISM_HOME!
const desktop = Bun.env.PRISM_DESKTOP!
const addressFile = join(home, "address.txt")
const fallback = address(Bun.env.PRISM_DEFAULT_ORIGIN || "http://127.0.0.1:8787")
const fixed = Bun.env.PRISM_FIXED_ORIGIN === "1"
const brandID = Bun.env.PRISM_BRAND_ID
let appearance: ReturnType<typeof policy>
const state: { service?: Service; next?: Service; returning?: boolean } = {}
let flow: ReturnType<typeof authorize> | undefined
nativeSession(fallback)

function lastAddress() {
  if (fixed) return fallback
  try {
    return address(readFileSync(addressFile, "utf8").trim())
  } catch {
    return fallback
  }
}

async function cancel() {
  const pending = flow
  if (!pending) return
  flow = undefined
  pending.cancel()
  // A callback can finish between the last poll and a cancel or window close.
  const account = await pending.result.catch(() => undefined)
  if (account) await request("退出", {}, account).catch(() => {})
}

async function signOut() {
  try {
    await cancel()
    await logout()
  } finally {
    // Always drop the local token, including when the server is unreachable.
    appearance = undefined
    nativeSession(fallback)
  }
}

async function enter(data: Summary) {
  const service = await connect(current(), data, { home })
  if (!service.alive()) {
    await service.close()
    throw new ClientError("本机 OpenCode 服务未能保持连接，请重试")
  }
  state.next = service
}

async function account(input: Input) {
  if (input.action === "logout") {
    await signOut().catch(() => {})
    state.returning = true
    return
  }
  if (input.action === "status" || input.action === "select") {
    const select = input.action === "select"
    if (select && (!Number.isSafeInteger(input.space) || typeof input.model !== "string"))
      throw new ClientError("请选择工作区和模型")
    const data = select ? await summary(current(), Number(input.space), String(input.model), true) : await summary()
    await state.service?.sync(data)
    return data
  }
  if (input.action !== "enter") throw new ClientError("未知操作")
  const data = await summary()
  if (data.email !== input.email || data.active?.id !== input.space || input.model !== data.model)
    throw new ClientError("工作区或授权已变更，请刷新后再试")
  await enter(data)
}

// Only the launcher can start or poll a browser login. The Rune bridge below
// calls account() directly and cannot access the authorization URL or token.
async function command(input: Input) {
  if (input.action === "cancel") {
    await cancel()
    return {}
  }
  if (input.action === "login") {
    if (saved()) throw new ClientError("请先退出当前账户")
    if (typeof input.origin !== "string") throw new ClientError("请填写服务地址")
    if (fixed && address(input.origin) !== fallback) throw new ClientError("服务地址由管理员指定")
    await cancel()
    nativeSession(input.origin)
    flow = authorize(origin)
    return { authorization: { url: flow.url, expires: flow.expires } }
  }
  if (input.action === "enter") appearance = policy(input.display)
  if (input.action !== "poll") return { data: await account(input) }
  if (!flow) throw new ClientError("登录请求已失效，请重新登录")
  const pending = flow
  flow = undefined
  const accountToken = pending.poll()
  if (!accountToken) {
    flow = pending
    return { waiting: true }
  }
  try {
    const data = await login(accountToken)
    writeFileSync(addressFile, origin, { mode: 0o600 })
    return { data }
  } catch (err) {
    await signOut().catch(() => {})
    throw err
  }
}

function message(err: unknown) {
  return err instanceof ClientError ? err.message : "操作失败，请检查客户端和服务状态"
}

async function run() {
  console.log("LOGIN " + JSON.stringify({ origin: lastAddress() }))
  for await (const line of console) {
    if (!line.trim()) continue
    try {
      const input = JSON.parse(line)
      if (input.action === "quit") break
      const reply = await command(input)
      console.log("RESULT " + JSON.stringify({ ...reply, running: !!state.next }))
    } catch (err) {
      console.log("RESULT " + JSON.stringify({ error: message(err), expired: !saved(), running: false }))
      continue
    }
    if (!state.next) continue
    while (state.next) {
      state.service = state.next
      state.next = undefined
      state.returning = false
      try {
        await showWorkspace(state.service)
      } finally {
        await state.service.close()
        state.service = undefined
      }
    }
    if (!state.returning) break
    console.log("LOGIN " + JSON.stringify({ origin: lastAddress() }))
  }
}

function policy(input: unknown) {
  if (!input || typeof input !== "object") return
  const { brand, config } = input as { brand?: Input; config?: Input }
  if (brandID && origin === fallback && brand?.id !== brandID) return
  if (typeof brand?.name !== "string" || !brand.name.trim() || brand.name.length > 36 ||
    typeof brand.accent !== "string" || !/^#[\da-f]{6}$/i.test(brand.accent) ||
    (brand.subtitle != null && (typeof brand.subtitle !== "string" || brand.subtitle.length > 90)) ||
    !config || (config.announcement != null && (typeof config.announcement !== "string" || config.announcement.length > 300)) ||
    ["showTemplates", "showQuickStart", "colorIcons"].some((key) => typeof config[key] !== "boolean")) return
  return {
    name: brand.name, accent: brand.accent, subtitle: brand.subtitle || "", announcement: config.announcement || "",
    templates: config.showTemplates, quickStart: config.showQuickStart, colorIcons: config.colorIcons,
  }
}

// Public display preferences use a separate request. Never send platform tokens or trigger model refresh.
async function display(server: string) {
  const response = await fetch(server + "/api/client/bootstrap", { redirect: "error", signal: AbortSignal.timeout(5000) })
  if (!response.ok || !response.body) return
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body) {
    if ((size += chunk.byteLength) > 16384) return
    chunks.push(chunk)
  }
  const { brand, config } = JSON.parse(Buffer.concat(chunks).toString("utf8"))
  if (typeof config?.announcement !== "string") return
  const view = policy({ brand, config })
  return view ? { view, brand, config } : undefined
}

async function showWorkspace(service: Service) {
  const endpoint = origin
  const directory = mkdtempSync(join(home, "plugins-"))
  const plugin = join(directory, "prism")
  const key = crypto.randomUUID()
  let busy = false
  let app: Bun.Subprocess | undefined
  const bridge = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    development: false,
    idleTimeout: 120,
    maxRequestBodySize: 16384,
    async fetch(req, server) {
      if (
        req.method !== "POST" ||
        req.headers.get("host") !== server.url.host ||
        new URL(req.url).pathname !== "/account" ||
        req.headers.has("origin") ||
        req.headers.get("x-prism") !== key
      ) return new Response(null, { status: 403 })
      const result = (data?: Summary, error?: string) =>
        Response.json({ data, error, running: true },
          { headers: { "Cache-Control": "no-store" } })
      const input = await req.json().catch(() => null)
      if (!input) return result(undefined, "请求无效")
      if (input.action === "display") {
        if (!input.cached) {
          const next = await display(endpoint).catch(() => undefined)
          if (next && app?.exitCode === null && !state.returning) {
            appearance = next.view
            console.log("DISPLAY " + JSON.stringify({ brand: next.brand, config: next.config }))
          }
        }
        return Response.json({ display: appearance }, { headers: { "Cache-Control": "no-store" } })
      }
      if (busy || state.next || state.returning) return result(undefined, "切换中，请先关闭原工作区窗口")
      busy = true
      try {
        const data = await account(input)
        if (state.next || state.returning) {
          // Ask the host to close only our desktop, preserving native save prompts.
          setTimeout(() => {
            if (app && app.exitCode === null) console.log("CLOSE " + app.pid)
          }, 200)
        }
        return result(data)
      } catch (err) {
        return result(undefined, message(err))
      } finally {
        busy = false
      }
    },
  })
  try {
    mkdirSync(plugin)
    await Bun.write(join(plugin, "plugin.toml"), Bun.file(join(import.meta.dir, "rune/plugin.toml")))
    await Bun.write(join(plugin, "layout.js"), Bun.file(join(import.meta.dir, "rune/layout.js")))
    const script = await Bun.file(join(import.meta.dir, "rune/init.js")).text()
    await Bun.write(join(plugin, "init.js"), script.replace("__PRISM_ENDPOINT__", bridge.url.origin + "/account").replace("__PRISM_KEY__", key))
    if (service.env.RUNE_DIRS_ROOT) prepareLayout(service.env.RUNE_DIRS_ROOT)
    app = Bun.spawn([desktop, "--plugin-dir", directory, "--server", service.ready], {
      env: service.env,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    })
    console.log("WINDOW " + app.pid)
    if ((await app.exited) !== 0) throw Error("Desktop unavailable")
  } finally {
    bridge.stop(true)
    while (busy) await Bun.sleep(50)
    rmSync(directory, { recursive: true, force: true })
  }
}

try {
  await run()
} finally {
  await state.next?.close()
  await signOut().catch(() => {})
}
