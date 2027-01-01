import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { address, ClientError, current, defaultBrand, login, logout, nativeRenew, nativeSession, origin, request, saved, summary, type Summary } from "../account"
import { authorize, refresh, revoke, supportsDeviceLogin, type Refresh } from "../oauth"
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
const about = Bun.env.PRISM_ABOUT
delete Bun.env.PRISM_ABOUT
const updateBridge = Bun.env.PRISM_UPDATE_BRIDGE === "1"
const deviceBridge = Bun.env.PRISM_DEVICE_BRIDGE === "1"
delete Bun.env.PRISM_UPDATE_BRIDGE
delete Bun.env.PRISM_DEVICE_BRIDGE
let appearance: ReturnType<typeof policy>
const state: { service?: Service; next?: Service; returning?: boolean } = {}
let flow: ReturnType<typeof authorize> | undefined
let session: Refresh | undefined
let rotating: Promise<void> | undefined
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

function clearDevice() {
  if (deviceBridge) console.log("DEVICE_CLEAR " + JSON.stringify({ origin }))
}

function persistDevice() {
  if (!session?.remember || !deviceBridge) return
  const { refreshToken, expires } = session
  const { space, model } = current()
  console.log("DEVICE_SAVE " + JSON.stringify({ origin, device: { refreshToken, expires, space, model } }))
}

// Renewal is shared by account actions, model polling and the local chat relay.
// A rotating refresh token is single-use, even when requests arrive concurrently.
function maintain(device: Refresh) {
  session = device
  const account = current()
  let retry = 0
  nativeRenew(async (force) => {
    if (rotating) return rotating
    if (!session) throw new ClientError("请重新登录", 401)
    const now = Date.now()
    if (!force && account.expires > now &&
      (account.expires > now + 300000 || account.expires >= session.expires || retry > now)) return
    rotating = refresh(origin, session).then((grant) => {
      account.token = grant.token
      account.expires = grant.expires
      session = grant.refresh
      retry = 0
      persistDevice()
    }).catch((err) => {
      if (err instanceof ClientError && err.status === 401) {
        if (session?.remember) clearDevice()
        session = undefined
        nativeSession(origin)
      } else {
        retry = Date.now() + 30000
        if (!force && account.expires > Date.now()) return
      }
      throw err
    }).finally(() => { rotating = undefined })
    return rotating
  })
  persistDevice()
}

async function signOut(explicit = false) {
  try {
    await cancel()
    await rotating?.catch(() => {})
    nativeRenew(undefined)
    if (!session) await logout()
    else if (session.remember && !explicit) {
      const account = saved()
      if (account) await request("休眠", {}, account)
    } else {
      if (session.remember) clearDevice()
      await revoke(origin, session)
    }
  } finally {
    // Always drop the local token, including when the server is unreachable.
    session = undefined
    appearance = undefined
    nativeSession(fallback)
  }
}

function workspaceBrand() {
  return appearance ?? (!brandID && origin === fallback ? defaultBrand : undefined)
}

async function enter(data: Summary) {
  const service = await connect(current(), data, { home, name: workspaceBrand()?.name })
  if (!service.alive()) {
    await service.close()
    throw new ClientError("本机工作区服务连接中断，请重试")
  }
  state.next = service
}

async function account(input: Input) {
  if (input.action === "logout") {
    await signOut(true).catch(() => {})
    state.returning = !!state.service
    return
  }
  if (input.action === "status" || input.action === "select") {
    const select = input.action === "select"
    if (select && (!Number.isSafeInteger(input.space) || typeof input.model !== "string"))
      throw new ClientError("请选择工作区和模型")
    const { space, model } = current()
    const data = select ? await summary(current(), Number(input.space), String(input.model), true) : await summary()
    const selection = current()
    if (space !== selection.space || model !== selection.model) persistDevice()
    await state.service?.sync(data)
    return data
  }
  if (input.action !== "enter") throw new ClientError("未知操作")
  const data = await summary()
  if (data.email !== input.email || data.active?.id !== input.space || input.model !== (data.model ?? ""))
    throw new ClientError("工作区或授权已变更，请刷新后再试")
  await enter(data)
  persistDevice()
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
    const supported = deviceBridge && (input.supportsDeviceLogin === true || await supportsDeviceLogin(origin))
    if (input.remember === true && !supported)
      throw new ClientError("暂时无法确认服务支持记住设备，请检查网络或取消勾选后重试")
    flow = authorize(origin, supported ? input.remember === true : undefined, input.display, origin === fallback ? brandID : undefined)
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
    if (!accountToken.refresh?.remember) clearDevice()
    if (accountToken.refresh) maintain(accountToken.refresh)
    return { data }
  } catch (err) {
    await signOut().catch(() => {})
    throw err
  }
}

function message(err: unknown) {
  return err instanceof ClientError ? err.message : "操作失败，请检查客户端和服务状态"
}

// Only the launcher's private pipes carry a session between processes. The plugin
// cannot request a handoff. A broken pipe or missing acknowledgement logs out.
const lines = console[Symbol.asyncIterator]()
async function exitCommand() {
  const timer = setTimeout(async () => {
    await signOut().catch(() => {})
    process.exit(0)
  }, 15000)
  try {
    const line = await lines.next()
    if (!line.done) return JSON.parse(line.value)?.action
  } catch {
    return
  } finally {
    clearTimeout(timer)
  }
}

async function handoff() {
  await rotating?.catch(() => {})
  const account = saved()
  if (session?.remember || !account?.space || flow || state.returning || origin !== lastAddress()) {
    console.log("UPDATE_SESSION null")
    return false
  }
  const transfer = session ? { ...account, refreshToken: session.refreshToken, refreshExpires: session.expires } : account
  console.log("UPDATE_SESSION " + JSON.stringify({ origin, account: transfer }))
  return (await exitCommand()) === "handoffSaved"
}

async function resume(input: Input) {
  if (typeof input.origin !== "string" || input.origin !== lastAddress())
    throw new ClientError("更新前的服务地址已变更，请重新登录")
  try {
    const remember = input.action === "resumeDevice"
    const item = (remember ? input.device : input.account) as Input | undefined
    if (remember || item?.refreshToken !== undefined) {
      const expires = remember ? item?.expires : item?.refreshExpires
      if (!deviceBridge || typeof item?.refreshToken !== "string" || !/^[a-f0-9]{64}$/i.test(item.refreshToken) ||
        typeof expires !== "number" || !Number.isSafeInteger(expires))
        throw new ClientError("设备登录信息不完整，请重新登录")
      nativeSession(input.origin)
      const grant = await refresh(origin, { refreshToken: item.refreshToken, expires, remember }).catch((err) => {
        if (remember && err instanceof ClientError && err.status === 401) clearDevice()
        throw err
      })
      nativeSession(input.origin, { ...grant, space: item.space ?? undefined, model: item.model ?? undefined })
      maintain(grant.refresh!)
    } else nativeSession(input.origin, item)
    appearance = policy(input.display)
    const account = current()
    // Do not silently switch to a different profile if access was revoked during installation.
    const { space, model } = account
    const data = await summary(account, space, model, !remember)
    if (!space || data.active?.id !== space || data.model !== model || (!model && data.billingMode !== "internal")) {
      if (remember) return { data }
      throw new ClientError("原工作区或模型已不可用，请重新登录")
    }
    try {
      await enter(data)
    } catch (err) {
      if (remember && saved()) return { data, error: message(err) }
      throw err
    }
    return {}
  } catch (err) {
    await signOut().catch(() => {})
    throw err
  }
}

async function run() {
  console.log("LOGIN " + JSON.stringify({ origin: lastAddress() }))
  let first = true
  for await (const line of lines) {
    if (!line.trim()) continue
    const restoring = first
    first = false
    try {
      const input = JSON.parse(line)
      if (input.action === "quit") break
      if (updateBridge && input.action === "updateExit") return await handoff()
      const restore = (updateBridge && input.action === "resume") || (deviceBridge && input.action === "resumeDevice")
      const reply = restoring && restore ? await resume(input) : await command(input)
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
    if (!state.returning) {
      if (!updateBridge) break
      // Drain the last model poll's credential notification before the launcher
      // switches from the workspace event loop to the exit protocol.
      await rotating?.catch(() => {})
      console.log("WORKSPACE_EXIT")
      if ((await exitCommand()) === "updateExit") return await handoff()
      break
    }
    state.returning = false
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
  let busy: Promise<void> | undefined
  let app: Bun.Subprocess | undefined
  const bridge = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    development: false,
    idleTimeout: 120,
    maxRequestBodySize: 18 * 1024 * 1024, // A remote chat request includes an escaped JSON body.
    async fetch(req, server) {
      const path = new URL(req.url).pathname
      if (
        req.method !== "POST" ||
        req.headers.get("host") !== server.url.host ||
        (path !== "/account" && path !== "/remote") ||
        req.headers.has("origin") ||
        req.headers.get("x-prism") !== key
      ) return new Response(null, { status: 403 })
      if (path === "/remote") {
        if (!service.remote || state.next || state.returning || app?.exitCode != null) return new Response(null, { status: 403 })
        try {
          const answer = await service.remote.handle(await req.json())
          return Response.json(answer, { headers: { "Cache-Control": "no-store" } })
        } catch {
          return Response.json({ error: "本机模型请求失败，请检查工作区连接。" }, { status: 400 })
        }
      }
      if (!req.headers.has("content-length") || Number(req.headers.get("content-length")) > 400 * 1024)
        return new Response(null, { status: 413 })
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
        return Response.json({ display: workspaceBrand() }, { headers: { "Cache-Control": "no-store" } })
      }
      if (input.action === "workspace-overview")
        return Response.json(state.next || state.returning ? {} : service.overview ?? {}, { headers: { "Cache-Control": "no-store" } })
      // Closing the account dialog does not cancel its poll. Let the next panel
      // load after it finishes, but never queue an edit, install or sign-out.
      if (input.action === "status" || input.action === "skills" || input.action === "center-list") {
        while (busy && !req.signal.aborted) await busy
      }
      if (req.signal.aborted || app?.exitCode != null) return new Response(null, { status: 204 })
      if (state.next || state.returning) return result(undefined, "切换中，请先关闭原工作区窗口")
      if (busy && input.action !== "personal-list") return result(undefined, "正在同步，请稍后再试。")
      const pending = input.action === "personal-list" ? undefined : Promise.withResolvers<void>()
      if (pending) busy = pending.promise
      try {
        if (input.action === "history-save") {
          if (!service.history) throw new ClientError("当前工作区不支持历史对话检索")
          return Response.json(service.history.save(input.scope), { headers: { "Cache-Control": "no-store" } })
        }
        if (typeof input.action === "string" && input.action.startsWith("personal-")) {
          if (!service.personal) return result(undefined, "此工作区暂不支持个人模型")
          return Response.json(await service.personal.handle(input), { headers: { "Cache-Control": "no-store" } })
        }
        if (typeof input.action === "string" && input.action.startsWith("center-")) {
          if (!service.center) throw new ClientError("当前工作区不支持智能体中心")
          return Response.json(await service.center.handle(input), { headers: { "Cache-Control": "no-store" } })
        }
        if (["skills", "skill-preview", "skill-install", "skill-remove"].includes(input.action)) {
          if (!service.skills) throw new ClientError("当前工作区不支持团队技能")
          return Response.json(await service.skills.handle(input), { headers: { "Cache-Control": "no-store" } })
        }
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
        if (pending) {
          busy = undefined
          pending.resolve()
        }
      }
    },
  })
  try {
    mkdirSync(plugin)
    for (const file of ["plugin.toml", "layout.js", "personal.js", "center.js", "history.js", "servers.js", "remote.js"]) {
      await Bun.write(join(plugin, file), Bun.file(join(import.meta.dir, "rune", file)))
    }
    const script = await Bun.file(join(import.meta.dir, "rune/init.js")).text()
    await Bun.write(join(plugin, "init.js"), script.replace("__PRISM_ENDPOINT__", bridge.url.origin + "/account").replace("__PRISM_KEY__", key))
    if (service.env.RUNE_DIRS_ROOT) prepareLayout(service.env.RUNE_DIRS_ROOT)
    app = Bun.spawn([desktop, "--plugin-dir", directory, "--server", service.ready, "--app-id=OpenCode.Prism"], {
      // Keep the validated gateway label available even if the launcher
      // cannot create or refresh its optional logo / About snapshot.
      env: { ...service.env, PRISM_ABOUT: about, PRISM_WORKSPACE_NAME: workspaceBrand()?.name || "工作区" },
      stdin: "ignore",
      stdout: "ignore",
      stderr: "ignore",
    })
    console.log("WINDOW " + app.pid)
    if ((await app.exited) !== 0) throw Error("工作区异常退出，请重启客户端。")
  } finally {
    bridge.stop(true)
    await busy
    rmSync(directory, { recursive: true, force: true })
  }
}

let transferred = false
try {
  transferred = !!(await run())
} finally {
  await state.next?.close()
  if (!transferred) await signOut().catch(() => {})
}
