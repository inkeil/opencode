import { homedir } from "node:os"
import { mkdirSync } from "node:fs"
import { join } from "node:path"
import { type Account, ClientError, origin, request, requireModel, type Summary } from "./account"

function cli() {
  const binary = Bun.env.PRISM_CLI || Bun.which("opencode")
  if (binary) return [binary]
  const dir = join(import.meta.dir, "../../packages/cli")
  if (!Bun.file(join(dir, "node_modules/@opentui/solid/scripts/preload.js")).size)
    throw new ClientError("请安装 OpenCode v2 或指定 PRISM_CLI")
  return [
    process.execPath,
    "--tsconfig-override=" + join(dir, "tsconfig.json"),
    "--preload",
    join(dir, "node_modules/@opentui/solid/scripts/preload.js"),
    join(dir, "src/index.ts"),
  ]
}
export async function connect(account: Account, data: Summary, desktop?: { home: string; demo: boolean }) {
  const active = requireModel(data)
  const cmd = cli()
  const profile = new Bun.CryptoHasher("sha256")
    .update(JSON.stringify([desktop?.demo ? "demo" : origin, data.email, active.space]))
    .digest("hex")
  const root = join(desktop?.home ?? join(homedir(), ".prism"), "profiles", profile)
  mkdirSync(root, { recursive: true, mode: 0o700 })
  const base: Record<string, string | undefined> = {
    ...process.env,
    OPENCODE_DB: join(root, "opencode.db"),
    RUNE_DIRS_ROOT: join(root, "desktop"),
  }
  if (desktop) {
    for (const key of ["CONFIG", "DATA", "STATE", "CACHE"]) base["XDG_" + key + "_HOME"] = join(root, key.toLowerCase())
    for (const key of ["OPENCODE_CONFIG", "OPENCODE_CONFIG_DIR", "OPENCODE_CONFIG_CONTENT", "OPENCODE_SERVER_URL"])
      delete base[key]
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
  const relay = Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    development: false,
    idleTimeout: 200,
    maxRequestBodySize: 8388608,
    async fetch(req) {
      const path = new URL(req.url).pathname
      if (
        req.headers.get("authorization") !== "Bearer " + capability ||
        path !== "/v1/chat/completions" ||
        req.method !== "POST"
      )
        return new Response(null, { status: 403 })
      const headers = new Headers({ authorization: "Bearer " + pass, "Content-Type": "application/json" })
      const nonce = req.headers.get("idempotency-key")
      if (nonce) headers.set("idempotency-key", nonce)
      return fetch(origin + path, {
        method: "POST",
        headers,
        body: req.body,
        redirect: "error",
        signal: req.signal,
      }).catch(() => new Response(null, { status: 502 }))
    },
  })
  const model = "prism/" + active.model
  const config = {
    model,
    policies: [
      { action: "provider.use", resource: "*", effect: "deny" },
      { action: "provider.use", resource: "prism", effect: "allow" },
    ],
    providers: {
      prism: {
        name: "棱镜",
        package: "aisdk:@ai-sdk/openai-compatible",
        settings: { apiKey: capability, baseURL: relay.url.origin + "/v1" },
        models: Object.fromEntries(
          data.models.map((m) => [
            m.name,
            {
              name: m.name,
              limit: { context: 32000, output: 4096 },
              capabilities: { tools: true, input: ["text"], output: ["text"] },
            },
          ]),
        ),
      },
    },
  }
  const password = crypto.randomUUID()
  const disconnect = async () => {
    relay.stop(true)
    await request("断开", { pass }, account).catch(() => {})
  }
  const child = spawnServer()
  function spawnServer() {
    try {
      return Bun.spawn([...cmd, "serve", "--stdio", "--port", "0"], {
        env: { ...base, OPENCODE_PASSWORD: password, OPENCODE_CONFIG_CONTENT: JSON.stringify(config) },
        windowsHide: true,
        stdin: "pipe",
        stdout: "pipe",
        stderr: "inherit",
        onExit: () => {
          relay.stop(true)
        },
      })
    } catch {
      void disconnect()
      throw new ClientError("无法启动 OpenCode v2，请检查 PRISM_CLI")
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
    const args = ["--server", ready, "-m", model]
    const env = { ...base, OPENCODE_SERVER_PASSWORD: password, OPENCODE_PASSWORD: password }
    return {
      close,
      ready,
      env,
      alive: () => child.exitCode === null,
      interactive: (prompt: string[]) =>
        Bun.spawn([...cmd, ...(prompt.length ? ["run"] : []), ...args, ...(prompt.length ? ["--", ...prompt] : [])], {
          env,
          stdin: "inherit",
          stdout: "inherit",
          stderr: "inherit",
        }).exited,
      async send(text: string) {
        const run = Bun.spawn([...cmd, "run", ...args], {
          env,
          stdin: new Blob([text]),
          stdout: "pipe",
          stderr: "ignore",
        })
        const output = await new Response(run.stdout).text()
        if ((await run.exited) !== 0) throw new ClientError("OpenCode 调用失败，请刷新用量并检查模型状态")
        return Bun.stripANSI(output).trim()
      },
    }
  } catch {
    await close()
    throw new ClientError("OpenCode 服务未就绪，请检查 v2 可执行文件和配置")
  }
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
