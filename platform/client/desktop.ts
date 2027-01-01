import { mkdtempSync, mkdirSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { ClientError, current, defaultBrand, discard, login, logout, origin, requireModel, saved, summary } from "./account"
import { authorize } from "./oauth"
import { connect } from "./opencode"

function launch(url: string) {
  const chromium = Bun.which("chromium") || Bun.which("google-chrome") || Bun.which("msedge")
  const command = chromium
    ? [chromium, "--app=" + url]
    : process.platform === "darwin"
      ? ["open", url]
      : process.platform === "win32"
        ? ["rundll32", "url.dll,FileProtocolHandler", url]
        : ["xdg-open", url]
  if (Bun.env.PRISM_NO_OPEN !== "1" && Bun.which(command[0]))
    Bun.spawn(command, { stdout: "ignore", stderr: "ignore" }).unref()
}

export function desktop() {
  const key = crypto.randomUUID()
  const native = Bun.env.PRISM_DESKTOP || Bun.which("opencode-desktop")
  const dir = mkdtempSync(join(tmpdir(), "prism-"))
  const files = new Map([
    ["/", "window.html"],
    ["/window.js", "window.js"],
    ["/window.css", "window.css"],
    ["/style.css", "../style.css"],
    ["/huanghuai.png", "../web/huanghuai.png"],
  ])
  const state: { busy: boolean; service?: Awaited<ReturnType<typeof connect>>; identity?: string } = { busy: false }
  let flow: ReturnType<typeof authorize> | undefined
  async function cancel() {
    const pending = flow
    flow = undefined
    if (!pending) return
    pending.cancel()
    const account = await pending.result.catch(() => undefined)
    if (account) await discard(origin, account)
  }
  async function stop() {
    const service = state.service
    state.service = undefined
    await service?.close()
  }
  async function action(input: Record<string, unknown>) {
    if (input.action === "logout" || input.action === "cancel") {
      await cancel()
      await stop()
      if (input.action === "logout") return logout()
      return
    }
    if (input.action === "login" && !saved()) {
      await stop()
      flow ??= authorize(origin)
    }
    if (flow && (input.action === "login" || input.action === "status")) {
      const pending = flow
      flow = undefined
      const account = pending.poll()
      if (account) return login(account)
      flow = pending
      return { authorization: { url: pending.url, expires: pending.expires } }
    }
    if (!saved()) {
      await stop()
      return
    }
    const account = current()
    if (input.action === "select") {
      if (!Number.isSafeInteger(input.space) || typeof input.model !== "string")
        throw new ClientError("请选择工作区与模型")
      await stop()
      return summary(account, Number(input.space), input.model, true)
    }
    const data = await summary(account)
    const identity = JSON.stringify([account.token, data.active?.id, data.model])
    if (identity !== state.identity || !state.service?.alive()) await stop()
    else await state.service.sync(data)
    if (input.action === "status" || input.action === "login") return data
    if (input.space !== data.active?.id || input.model !== data.model || input.email !== data.email)
      throw new ClientError("账号或授权已变更，请刷新后确认模型")
    if (!["send", "native"].includes(String(input.action))) throw new ClientError("未知操作")
    requireModel(data)
    if (!state.service) {
      state.service = await connect(account, data)
      state.identity = identity
    }
    const service = state.service
    if (input.action === "native") {
      if (!native) throw new ClientError("请设置 PRISM_DESKTOP 指向桌面程序")
      const folder = join(dir, "prism")
      mkdirSync(folder, { recursive: true })
      await Bun.write(join(folder, "plugin.toml"), Bun.file(join(import.meta.dir, "rune/plugin.toml")))
      const script = await Bun.file(join(import.meta.dir, "rune/init.js")).text()
      await Bun.write(join(folder, "init.js"), script.replace("__PRISM_WINDOW__", link))
      const app = Bun.spawn([native, "--server", service.ready, "--plugin-dir", dir], {
        env: service.env,
        stdout: "ignore",
        stderr: "ignore",
      })
      app.unref()
      const exit = await Promise.race([app.exited, Bun.sleep(500).then(() => null)])
      if (exit !== null && exit !== 0) throw new ClientError("原生桌面启动失败，请检查 PRISM_DESKTOP 或图形环境")
      return data
    }
    if (typeof input.text !== "string" || !input.text.trim()) throw new ClientError("请输入任务")
    const answer = await service.send(input.text)
    return { ...(await summary(account)), answer }
  }
  const server = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    development: false,
    idleTimeout: 0,
    maxRequestBodySize: 65536,
    async fetch(req, server) {
      const path = new URL(req.url).pathname
      if (req.headers.get("host") !== server.url.host) return new Response(null, { status: 403 })
      const file = files.get(path)
      if (file && req.method === "GET")
        return new Response(Bun.file(join(import.meta.dir, file)), {
          headers: {
            "Cache-Control": "no-store",
            "Referrer-Policy": "no-referrer",
            "Content-Security-Policy":
              "default-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
            "X-Content-Type-Options": "nosniff",
          },
        })
      if (
        path !== "/action" ||
        req.method !== "POST" ||
        req.headers.get("origin") !== server.url.origin ||
        req.headers.get("x-prism") !== key
      )
        return new Response(null, { status: 403 })
      if (state.busy) return Response.json({ error: "正在处理上一项操作" }, { status: 409 })
      state.busy = true
      try {
        const data = await action(await req.json())
        return Response.json(
          { data, origin, native: !!native, directory: process.cwd() },
          { headers: { "cache-control": "no-store" } },
        )
      } catch (err) {
        if (err instanceof ClientError && err.status === 401) await stop()
        return Response.json(
          { error: err instanceof ClientError ? err.message : "无法完成操作，请检查本地工作区配置", origin },
          { status: err instanceof ClientError ? err.status : 500 },
        )
      } finally {
        state.busy = false
      }
    },
  })
  const link = server.url.href + "#" + key
  console.log(defaultBrand.name + " · 仅限本机，请勿分享链接\n" + link)
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }))
  for (const signal of ["SIGINT", "SIGTERM"])
    process.once(signal, async () => {
      server.stop(true)
      await cancel()
      await stop()
      process.exit()
    })
  launch(link)
}
