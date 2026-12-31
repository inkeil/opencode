import { homedir } from "node:os"
import { get } from "node:http"
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import type { Profile } from "../profile"
import { type Account, ClientError, ensureAccess, origin, request, requireModel, type Summary } from "./account"
import { agentCenter, prepareCenter } from "./center"
import { skillCenter } from "./skills"
import { personalModels, type PersonalModel } from "./personal"
import { codeModeEnabled } from "./model-order"
import { remoteModels } from "./remote-models"
import { clientFailure } from "./model-response"

function variants(profile: Profile) {
  if (!profile.reasoning) return []
  const levels = profile.efforts.filter((level) => level !== "none")
  const ids = profile.toggle ? ["none", ...(levels.length ? levels : ["thinking"])] : profile.efforts
  return ids.map((id) => {
    const enabled = id !== "none"
    const field = profile.toggleField
    if (!profile.toggle || field === "reasoning_effort")
      return { id, settings: { reasoningEffort: id === "thinking" ? "medium" : id } }
    const settings = enabled && levels.length ? { reasoningEffort: id } : undefined
    if (field === "thinking") return { id, settings, body: { thinking: { type: enabled ? "enabled" : "disabled" } } }
    const body = { enable_thinking: enabled }
    return { id, settings, body: field === "chat_template_kwargs" ? { chat_template_kwargs: body } : body }
  })
}

function modelConfig({ name, profile }: Summary["models"][number]) {
  if (!profile)
    return {
      name,
      limit: { context: 32000, output: 4096 },
      capabilities: { tools: true, input: ["text"], output: ["text"] },
    }
  return {
    name,
    limit: { context: profile.context, input: profile.inputLimit, output: profile.output },
    capabilities: {
      tools: profile.tools,
      input: profile.input,
      output: ["text"],
      temperature: profile.temperature,
      reasoning: { supported: profile.reasoning },
    },
    compatibility: {
      reasoningField: profile.reasoningField === "none" ? undefined : profile.reasoningField,
      maxTokensField: profile.maxTokensField === "auto" ? undefined : profile.maxTokensField,
    },
    variants: variants(profile),
  }
}

function catalog(models: Summary["models"], preferred: string, personal?: PersonalModel[]) {
  const selected = models.find((m) => m.name === preferred) ?? models[0]
  // Older gateways cannot resolve aliases. Leave those IDs to OpenCode's own defaults.
  const modes: [string, boolean][] = []
  for (const model of models) {
    if (model.profile?.tools === false || typeof model.codeModeEnabled === "boolean")
      modes.push(["prism/" + model.name, model.profile?.tools !== false && model.codeModeEnabled === true])
  }
  for (const model of personal ?? [])
    modes.push(["prism-personal/" + model.id, codeModeEnabled(model.model, model.tools)])
  // OpenCode matches without case, last rule wins. Prefer off if two old aliases differ only by case.
  modes.sort((a, b) => Number(b[1]) - Number(a[1]))
  const own = personal?.map((item) => [item.id, {
    name: item.name,
    limit: { context: 32000, output: 4096 },
    capabilities: { tools: item.tools, input: ["text"], output: ["text"] },
  }])
  return JSON.stringify({
    model: selected ? "prism/" + selected.name : !preferred && personal?.[0] ? "prism-personal/" + personal[0].id : undefined,
    experimental: modes.length ? { full_codemode: Object.fromEntries(modes) } : undefined,
    providers: {
      prism: { models: Object.fromEntries(models.map((m) => [m.name, modelConfig(m)])) },
      ...(own?.length ? { "prism-personal": { models: Object.fromEntries(own) } } : {}),
    },
  })
}

// Use a private loopback relay per workspace. Never let a system-wide Browse
// instance, the first executable on PATH, or a previous login own these tabs.
async function workspaceBrowser(root: string, base: Record<string, string | undefined>) {
  const bin = fileURLToPath(new URL("../../runtime/browse.exe", import.meta.url))
  if (process.platform !== "win32" || !(await Bun.file(bin).exists())) return
  if (["CI", "RUNE_HEADLESS", "RUNE_VERIFY", "RUNE_STAGE_WARM", "OPENCODE_STAGE_WARM"]
    .some((key) => !/^(?:0|false)?$/i.test(base[key]?.trim() ?? ""))) return
  const home = join(root, "browse")
  mkdirSync(home, { recursive: true, mode: 0o700 })
  // Prefer the same port on later launches so an explicitly paired browser
  // can reconnect. Fall back to a free port instead of attaching to a stranger.
  const reserve = (port: number) => Bun.listen({ hostname: "127.0.0.1", port, socket: { data() {} } })
  const preferred = 20000 + new Bun.CryptoHasher("sha256").update(root).digest().readUInt16LE(0) % 28000
  let lease
  try {
    lease = reserve(preferred)
  } catch {
    lease = reserve(0)
  }
  const port = String(lease.port)
  lease.stop(true)
  const environment = {
    OPENCODE_BROWSER_HOME: home,
    OPENCODE_BROWSER_PORT: port,
    OPENCODE_BROWSER_ALLOW_REMOTE_DRIVERS: "0",
    OPENCODE_BROWSER_AUTO_UPDATE: "off",
    OPENCODE_BROWSER_UPDATE_CHECK: "0",
    OPENCODE_BROWSER_AUTOSTART: "0",
  }
  const env = Object.fromEntries(Object.entries(base).filter(([key]) =>
    /^(?:systemroot|windir|comspec|temp|tmp|userprofile|localappdata|appdata|programfiles(?:\(x86\))?|path)$/i.test(key)))
  const child = Bun.spawn([bin, "serve"], {
    cwd: home, env: { ...env, ...environment }, windowsHide: true,
    stdin: "ignore", stdout: "ignore", stderr: "ignore",
  })
  const stop = () => {
    if (child.exitCode === null && !child.killed) child.kill()
  }
  // Do not block an offline sign-in indefinitely or redirect to another process.
  for (let n = 0; n < 30 && child.exitCode === null; n++) {
    await Bun.sleep(80)
    const ok = await new Promise<boolean>((resolve) => {
      const req = get({ host: "127.0.0.1", port, path: "/version", agent: false }, (res) => {
        res.resume()
        resolve(res.statusCode === 200)
      })
      req.setTimeout(200, () => req.destroy())
      req.on("error", () => resolve(false))
    })
    if (!ok || child.exitCode !== null) continue
    Object.assign(base, environment, { PRISM_BROWSE_BIN: bin })
    return { stop, server: { type: "local", command: [bin, "mcp", "--tools", "plain"], cwd: home, environment, pool: true } }
  }
  stop()
  throw new Error("浏览器服务未就绪")
}

// One setting per gateway, user and workspace, shared by all its desktop windows.
function historyPreference(root: string) {
  const file = join(root, "config", "opencode", "history.scope")
  if (!existsSync(file)) writeFileSync(file, "project", { mode: 0o600, flag: "wx" })
  return {
    file,
    get scope() {
      try {
        const value = readFileSync(file, "utf8")
        return value === "project" || value === "workspace" ? value : "off"
      } catch {
        return "off"
      }
    },
    save(scope: unknown) {
      if (scope !== "project" && scope !== "workspace" && scope !== "off")
        throw new ClientError("请选择有效的历史对话检索范围")
      const temp = file + "." + crypto.randomUUID()
      try {
        writeFileSync(temp, scope, { mode: 0o600, flag: "wx" })
        renameSync(temp, file)
        return { history: scope }
      } finally {
        rmSync(temp, { force: true })
      }
    },
  }
}

function cli() {
  const binary = Bun.env.PRISM_CLI || Bun.which("opencode")
  if (binary) return [binary]
  const dir = join(import.meta.dir, "../../packages/cli")
  if (!Bun.file(join(dir, "node_modules/@opentui/solid/scripts/preload.js")).size)
    throw new ClientError("未找到本机命令行程序，请检查安装目录或 PRISM_CLI")
  return [
    process.execPath,
    "--tsconfig-override=" + join(dir, "tsconfig.json"),
    "--preload",
    join(dir, "node_modules/@opentui/solid/scripts/preload.js"),
    join(dir, "src/index.ts"),
  ]
}
export async function connect(account: Account, data: Summary, desktop?: { home: string; name?: string }) {
  // Shared-model budgets are enforced on each call by the gateway. They should not block opening
  // the desktop to manage a personal model, including for a member who has no shared model yet.
  const active = desktop && data.billingMode === "internal" && data.active && data.info
    ? { space: data.active.id, model: data.models.find((m) => m.name === data.model)?.name ?? "" }
    : requireModel(data)
  const endpoint = origin
  const cmd = cli()
  const profile = new Bun.CryptoHasher("sha256")
    .update(JSON.stringify([origin, data.email, active.space]))
    .digest("hex")
  const root = join(desktop?.home ?? join(homedir(), ".prism"), "profiles", profile)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  if (desktop) prepareCenter(root)
  const skills = desktop ? skillCenter(root, active.space) : undefined
  const history = desktop ? historyPreference(root) : undefined
  // The settings page follows the workspace poll even when the catalog is
  // unchanged or a running turn prevents rewriting it. Never authorize a call
  // from this snapshot: discovery, saving and relay still check the gateway.
  let workspace = data.active
  let usage = data.info
  let refreshed = Date.now()
  let internal: boolean | undefined = data.billingMode === "internal"
  let policyVersion = 0
  async function directory(latest?: Summary, withUsage = false) {
    const revision = ++policyVersion
    const result = latest ?? await request<Pick<Summary, "models" | "billingMode" | "active" | "info">>(
      withUsage ? "状态" : "模型目录", { space: active.space }, account,
    ).catch((err) => err.status === 401 || err.status === 403
      ? { models: [], billingMode: undefined, active: undefined, info: undefined }
      : undefined)
    if (closed || origin !== endpoint) return
    // A slower check must not restore an older policy after a mode switch.
    if (revision !== policyVersion) return internal === (result?.billingMode === "internal") ? result : undefined
    internal = result && result.billingMode === "internal"
    if (result && "active" in result) {
      workspace = result.active
      usage = result.info
      refreshed = Date.now()
    }
    return result
  }
  const own = desktop ? personalModels(root, profile, async () => {
    if (closed || origin !== endpoint) return false
    const latest = await directory()
    return latest && latest.billingMode === "internal" && internal === true && !closed && origin === endpoint
  }) : undefined
  const base: Record<string, string | undefined> = {
    ...process.env,
    OPENCODE_DB: join(root, "opencode.db"),
    RUNE_DIRS_ROOT: join(root, "desktop"),
  }
  if (desktop) {
    for (const key of ["CONFIG", "DATA", "STATE", "CACHE"]) base["XDG_" + key + "_HOME"] = join(root, key.toLowerCase())
    for (const key of Object.keys(base)) {
      if (/^(OPENCODE_(CONFIG|CONFIG_DIR|CONFIG_CONTENT|SERVER_URL|API_KEY|BROWSER_.*)|PRISM_BROWSE_BIN)$/i.test(key))
        delete base[key]
    }
    base.PRISM_MANAGED_WORKSPACE = "1"
    base.OPENCODE_DISABLE_FREE_MODELS = "1"
    base.OPENCODE_DISABLE_AUTOUPDATE = "1"
    base.OPENCODE_DISABLE_MODELS_FETCH = "1"
  }
  // Never pass credentials from a colocated platform installation to the agent.
  for (const name of Object.keys(base)) {
    const key = name.toUpperCase()
    if (key.startsWith("UPSTREAM_") || key.startsWith("PLATFORM_") || key === "ADMIN_PASSWORD") delete base[name]
  }
  const { pass } = await request<{ pass: string }>("连接", { space: active.space }, account)
  // OpenCode and its tools see only a random capability for this loopback relay.
  const capability = crypto.randomUUID()
  const privateCapability = crypto.randomUUID()
  const relay = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    development: false,
    idleTimeout: 200,
    maxRequestBodySize: 8388608,
    async fetch(req) {
      const path = new URL(req.url).pathname
      if (own && path === "/personal/v1/chat/completions" && req.method === "POST" &&
          req.headers.get("authorization") === "Bearer " + privateCapability) return own.relay(req)
      if (
        req.headers.get("authorization") !== "Bearer " + capability ||
        path !== "/v1/chat/completions" ||
        req.method !== "POST"
      )
        return new Response(null, { status: 403 })
      // A machine may have slept through the renewal window. Never replay a chat request.
      try {
        await ensureAccess(account)
      } catch (err) {
        return new Response(null, { status: err instanceof ClientError && err.status === 401 ? 401 : 503 })
      }
      const headers = new Headers({ authorization: "Bearer " + pass, "Content-Type": "application/json" })
      const nonce = req.headers.get("idempotency-key")
      if (nonce) headers.set("idempotency-key", nonce)
      return fetch(endpoint + path, {
        method: "POST",
        headers,
        body: req.body,
        redirect: "error",
        signal: req.signal,
      }).catch(() => new Response(null, { status: 502 }))
    },
  })
  const browser = desktop ? await workspaceBrowser(root, base).catch(() => {
    console.warn("浏览器自动化暂不可用，其他工作区功能可继续使用。")
    return undefined
  }) : undefined
  const config = {
    mcp: desktop ? { servers: { browse: browser?.server ?? {
      type: "local", command: ["browse", "mcp"], disabled: true,
    } } } : undefined,
    plugins: (desktop ? ["variants", "office", "coding", "history"] : ["variants"]).map((id) => pathToFileURL(join(import.meta.dir, id)).href),
    skills: skills ? [skills.directory] : undefined,
    experimental: desktop ? { project_overlay: true, sqlite_fts: true } : undefined,
    agents: desktop ? { "prism-office": { mode: "primary", description: "办公助手 · 文稿、表格和会议纪要" } } : undefined,
    policies: [
      ...(desktop ? ["opencode", "opencode-go"].map((resource) =>
        ({ action: "integration.connect", resource, effect: "deny" })) : []),
      { action: "provider.use", resource: "*", effect: "deny" },
      { action: "provider.use", resource: "prism", effect: "allow" },
      ...(own ? [{ action: "provider.use", resource: "prism-personal", effect: "allow" }] : []),
    ],
    providers: {
      ...(own ? {
        "prism-personal": {
          name: "个人模型",
          package: "@opencode/ai/providers/openai-compatible",
          settings: { apiKey: privateCapability, baseURL: relay.url.origin + "/personal/v1" },
        },
      } : {}),
      prism: {
        name: desktop?.name || "工作区模型",
        package: "@opencode/ai/providers/openai-compatible",
        settings: { apiKey: capability, baseURL: relay.url.origin + "/v1" },
      },
    },
  }
  const password = crypto.randomUUID()
  // OpenCode watches this file. Keep secrets in the small environment overlay,
  // and isolate each process even when two clients share the same workspace.
  const file = join(root, "models-" + crypto.randomUUID() + ".json")
  let current = catalog(data.models, active.model, data.billingMode === "internal" ? own?.list() : undefined)
  const remote = desktop ? remoteModels(() => current, (personal, body, signal) =>
    fetch(new URL(personal ? "/personal/v1/chat/completions" : "/v1/chat/completions", relay.url), {
      method: "POST",
      headers: {
        authorization: "Bearer " + (personal ? privateCapability : capability),
        "Content-Type": "application/json",
        "Idempotency-Key": crypto.randomUUID(),
      },
      body,
      signal,
      redirect: "error",
    }),
  ) : undefined
  let timer: ReturnType<typeof setInterval> | undefined
  let closed = false
  function stop() {
    closed = true
    browser?.stop()
    clearInterval(timer)
    remote?.close()
    relay.stop(true)
    rmSync(file, { force: true })
  }
  const disconnect = async () => {
    stop()
    if (origin === endpoint) await request("断开", { pass }, account).catch(() => {})
  }
  const child = spawnServer()
  function spawnServer() {
    try {
      writeFileSync(file, current, { mode: 0o600, flag: "wx" })
      return Bun.spawn([...cmd, "serve", "--stdio", "--port", "0"], {
        env: {
          ...base,
          PRISM_HISTORY_FILE: history?.file,
          OPENCODE_PASSWORD: password,
          OPENCODE_CONFIG: file,
          OPENCODE_CONFIG_CONTENT: JSON.stringify(config),
        },
        windowsHide: true,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "inherit",
        onExit: stop,
      })
    } catch {
      void disconnect()
      throw new ClientError("无法启动工作区服务，请检查安装目录或 PRISM_CLI")
    }
  }
  const close = async () => {
    if (child.exitCode === null) child.stdin.end()
    await disconnect()
  }
  try {
    const ready = await Promise.race([
      readAddress(child.stdout),
      new Promise<never>((_, reject) => setTimeout(reject, 60000).unref()),
    ])
    let version = 0
    async function sync(latest?: Summary) {
      if (closed || origin !== endpoint || (latest && latest.active?.id !== active.space)) return
      const revision = ++version
      // Substitute a usage summary for one catalog poll per minute on desktop.
      const result = await directory(latest, !!desktop && (!workspace || Date.now() - refreshed >= 60000))
      if (!result) return
      const next = catalog(result.models, active.model, result.billingMode === "internal" ? own?.list() : undefined)
      if (next === current) return true
      // Defer changes while a turn is running. No project writes or forced restart.
      const res = await fetch(new URL("/api/session/active", ready), {
        headers: { authorization: "Basic " + btoa("opencode:" + password) },
        redirect: "error",
        signal: AbortSignal.timeout(3000),
      })
      if (!res.ok) return
      const sessions = (await res.json()) as { data: Record<string, unknown> }
      if (Object.keys(sessions.data).length) return
      if (closed || revision !== version || origin !== endpoint) return
      try {
        writeFileSync(file + ".tmp", next, { mode: 0o600 })
        renameSync(file + ".tmp", file)
        current = next
        return true
      } finally {
        rmSync(file + ".tmp", { force: true })
      }
    }
    timer = setInterval(() => void sync().catch(() => {}), 15000).unref()
    const args = ["--server", ready, "-m", "prism/" + active.model]
    const env: Record<string, string | undefined> = { ...base, OPENCODE_SERVER_PASSWORD: password, OPENCODE_PASSWORD: password }
    return {
      close,
      sync,
      skills,
      history,
      remote,
      center: skills && agentCenter(root, {
        installed: skills.installed,
        models() {
          // Match the active native catalog, including deferred changes and personal model IDs.
          const config: { providers: Record<string, { models: Record<string, { name: string }> }> } = JSON.parse(current)
          return Object.entries(config.providers).flatMap(([provider, entry]) =>
            Object.entries(entry.models).map(([id, item]) => ({ id: provider + "/" + id, name: item.name })),
          )
        },
        async projects() {
          const res = await fetch(new URL("/api/project", ready), {
            headers: { authorization: "Basic " + btoa("opencode:" + password) },
            redirect: "error",
            signal: AbortSignal.timeout(3000),
          })
          if (!res.ok) throw new ClientError("无法读取本机项目")
          return res.json()
        },
      }),
      get overview() {
        if (closed || origin !== endpoint) return
        if (internal === undefined) return { history: history?.scope }
        return { name: workspace?.name, internal, calls: usage?.calls, balance: usage?.balance, expires: usage?.expires, history: history?.scope }
      },
      personal: own && {
        async handle(input: Record<string, unknown>) {
          const result = await own.handle(input)
          if (!("error" in result) && (input.action === "personal-save" || input.action === "personal-remove") && !(await sync().catch(() => false)))
            return { ...result, notice: "模型目录等待同步，当前任务结束、网络恢复后将自动刷新。" }
          return result
        },
      },
      ready,
      env,
      alive: () => child.exitCode === null,
      async interactive(prompt: string[]) {
        if (!prompt.length) return Bun.spawn([...cmd, ...args], {
          env, stdin: "inherit", stdout: "inherit", stderr: "inherit",
        }).exited
        const run = Bun.spawn([...cmd, "run", ...args, "--", ...prompt], {
          env,
          stdin: "inherit",
          stdout: "inherit",
          stderr: "pipe",
        })
        await diagnostics(run.stderr, true)
        return run.exited
      },
      async send(text: string) {
        const run = Bun.spawn([...cmd, "run", ...args], {
          env,
          stdin: new Blob([text]),
          stdout: "pipe",
          stderr: "pipe",
        })
        const [output, hint] = await Promise.all([new Response(run.stdout).text(), diagnostics(run.stderr, false)])
        if ((await run.exited) !== 0) throw new ClientError(hint || "模型调用失败，请刷新用量并检查模型状态")
        return Bun.stripANSI(output).trim()
      },
    }
  } catch {
    await close()
    throw new ClientError("工作区服务未就绪，请检查本机程序和配置")
  }
}
async function diagnostics(stream: ReadableStream<Uint8Array>, echo: boolean) {
  let pending = ""
  let last: string | undefined
  function write(line: string) {
    const hint = clientFailure(line)
    if (hint) last = hint
    if (echo) process.stderr.write(hint ? hint + "\n" : line)
  }
  const decoder = new TextDecoder()
  for await (const chunk of stream) {
    const lines = (pending + decoder.decode(chunk, { stream: true })).split("\n")
    pending = lines.pop() ?? ""
    for (const line of lines) write(line + "\n")
    if (pending.length > 8192) {
      write(pending)
      pending = ""
    }
  }
  pending += decoder.decode()
  if (pending) write(pending)
  return last
}

async function readAddress(stream: ReadableStream<Uint8Array>) {
  let line = ""
  const reader = stream.getReader()
  while (!line.includes("\n")) {
    const chunk = await reader.read()
    if (chunk.done) throw Error()
    line += new TextDecoder().decode(chunk.value)
  }
  reader.releaseLock()
  void stream.pipeTo(new WritableStream()).catch(() => {})
  const address = JSON.parse(line.split("\n")[0]).url
  if (!/^http:\/\/127\.0\.0\.1:\d+\/?$/.test(address)) throw Error()
  return String(address)
}
