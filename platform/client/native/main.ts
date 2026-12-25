import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { ClientError, current, login, logout, nativeSession, origin, saved, summary, type Summary } from "../account"
import { connect } from "../opencode"
import { startDemo } from "./demo"

type Service = Awaited<ReturnType<typeof connect>>
type Demo = Awaited<ReturnType<typeof startDemo>>
type Input = Record<string, unknown>

const home = Bun.env.PRISM_HOME!
const desktop = Bun.env.PRISM_DESKTOP!
const address = join(home, "address.txt")
const state: { demo?: Demo; service?: Service; next?: Service; returning?: boolean } = {}
nativeSession("http://127.0.0.1")

function lastAddress() {
  return Bun.file(address).size ? readFileSync(address, "utf8").trim() : ""
}

async function signOut() {
  try {
    await logout()
  } finally {
    // Always drop the local token, including when the server is unreachable.
    nativeSession("http://127.0.0.1")
    state.demo?.close()
    state.demo = undefined
  }
}

async function enter(data: Summary) {
  const service = await connect(current(), data, { home, demo: !!state.demo })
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

async function signIn(input: Input) {
  if (saved()) throw new ClientError("请先退出当前账户")
  try {
    if (input.origin === "demo") {
      state.demo = await startDemo()
      nativeSession(state.demo.origin)
      const data = await login(state.demo.email, state.demo.password)
      await enter(data)
      return
    }
    if (typeof input.origin !== "string" || typeof input.email !== "string" || typeof input.password !== "string")
      throw new ClientError("请填写平台地址、邮箱和密码")
    nativeSession(input.origin)
    const data = await login(input.email, input.password)
    writeFileSync(address, origin, { mode: 0o600 })
    return data
  } catch (err) {
    await signOut().catch(() => {})
    throw err
  }
}

function message(err: unknown) {
  return err instanceof ClientError ? err.message : "操作失败，请检查客户端和服务状态"
}

// Only the Windows client can sign in, over its private stdio pipes. Rune is never
// started in an unpaired state and the plugin never receives the user's password.
async function run() {
  console.log("LOGIN " + JSON.stringify({ origin: lastAddress() }))
  for await (const line of console) {
    if (!line.trim()) continue
    try {
      const input = JSON.parse(line)
      if (input.action === "quit") break
      const data = input.action === "login" ? await signIn(input) : await account(input)
      console.log("RESULT " + JSON.stringify({ data, running: !!state.next }))
    } catch (err) {
      console.log("RESULT " + JSON.stringify({ error: message(err), expired: !saved() }))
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

async function showWorkspace(service: Service) {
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
        Response.json({ data, error, origin: state.demo ? "demo" : origin, running: true },
          { headers: { "Cache-Control": "no-store" } })
      if (busy || state.next || state.returning) return result(undefined, "切换中，请先关闭原工作区窗口")
      busy = true
      try {
        const data = await account(await req.json())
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
    const script = await Bun.file(join(import.meta.dir, "rune/init.js")).text()
    await Bun.write(join(plugin, "init.js"), script.replace("__PRISM_ENDPOINT__", bridge.url.origin + "/account").replace("__PRISM_KEY__", key))
    app = Bun.spawn([desktop, "--plugin-dir", directory, "--server", service.ready], {
      env: service.env,
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    })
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
