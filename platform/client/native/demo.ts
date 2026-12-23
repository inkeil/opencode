import { mkdirSync } from "node:fs"
import { isAbsolute, join } from "node:path"

type Ready = { origin: string; email: string; password: string }
type Message = { role: string; content: string | { text?: string }[] | null }
type Chat = {
  messages: Message[]
  model: string
  stream?: boolean
  tools?: { function?: { name: string } }[]
  tool_choice?: unknown
}

function completion(input: Chat) {
  const last = input.messages.at(-1)
  const prompt = Array.isArray(last?.content) ? last.content.map((p) => p.text).join("") : last?.content || ""
  const title = /Reply with only (the|a different) title\./i.test(prompt)
  const tool =
    !title &&
    last?.role === "user" &&
    /演示工具调用|演示文件查找/.test(prompt) &&
    input.tool_choice !== "none" &&
    input.tools?.some((t) => t.function?.name === "glob")
  const text = title
    ? "棱镜本机体验"
    : last?.role === "tool"
      ? "【本机模拟】已收到工具返回的信息，本次工具调用演示结束。请在工具记录中查看实际结果。"
      : "【本机模拟】你好！这条回复由本地演示服务生成，没有调用在线模型。你可以刷新用量查看本次请求的扣点记录，或输入“演示工具调用”查找项目根目录的 Markdown 文件。"
  const call = {
    id: "call_" + crypto.randomUUID(),
    type: "function",
    function: { name: "glob", arguments: JSON.stringify({ pattern: "*.md", limit: 5 }) },
  }
  const base = { id: "chatcmpl-" + crypto.randomUUID(), created: Math.floor(Date.now() / 1000), model: input.model }
  const finish_reason = tool ? "tool_calls" : "stop"
  const output = title ? 4 : 32
  const usage = { prompt_tokens: 16, completion_tokens: output, total_tokens: 16 + output }
  if (!input.stream) {
    const message = tool
      ? { role: "assistant", content: null, tool_calls: [call] }
      : { role: "assistant", content: text }
    return Response.json({ ...base, object: "chat.completion", choices: [{ index: 0, message, finish_reason }], usage })
  }
  const deltas = tool
    ? [{ tool_calls: [{ ...call, index: 0 }] }]
    : text.match(/.{1,8}/gu)!.map((content) => ({ content }))
  const frames = [
    ...[{ role: "assistant" }, ...deltas].map((delta) => ({ choices: [{ index: 0, delta, finish_reason: null }] })),
    { choices: [{ index: 0, delta: {}, finish_reason }] },
    { choices: [], usage },
  ]
  const encoder = new TextEncoder()
  return new Response(
    new ReadableStream({
      async pull(stream) {
        const frame = frames.shift()
        if (!frame) {
          stream.enqueue(encoder.encode("data: [DONE]\n\n"))
          return stream.close()
        }
        const data = JSON.stringify({ ...base, object: "chat.completion.chunk", ...frame })
        stream.enqueue(encoder.encode("data: " + data + "\n\n"))
        await Bun.sleep(25)
      },
    }),
    { headers: { "content-type": "text/event-stream", "cache-control": "no-store" } },
  )
}

// Keep the platform's database, environment and module singletons out of the launcher.
if (import.meta.main && Bun.argv[2] === "--demo-host" && process.send) {
  process.on("disconnect", () => process.exit(0))
  const key = crypto.randomUUID()
  const model = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    development: false,
    async fetch(req) {
      if (req.method === "GET" && new URL(req.url).pathname === "/v1/models") {
        if (req.headers.get("authorization") !== "Bearer " + key) return new Response(null, { status: 403 })
        return Response.json({ object: "list", data: [{ id: "demo", object: "model" }] })
      }
      if (req.method !== "POST" || new URL(req.url).pathname !== "/v1/chat/completions")
        return new Response(null, { status: 404 })
      if (req.headers.get("authorization") !== "Bearer " + key) return new Response(null, { status: 403 })
      return completion((await req.json()) as Chat)
    },
  })
  Bun.env.UPSTREAM_DEMO_URL = model.url.origin + "/v1"
  Bun.env.UPSTREAM_DEMO_KEY = key
  const { transaction, run, rows } = await import("../../store")
  const email = "demo@prism.invalid"
  const password = crypto.randomUUID()
  const digest = await Bun.password.hash(password)
  await transaction(async () => {
    await run(
      "insert into users(email,password,root) values(?,?,1) on conflict(email) do update set password=excluded.password",
      email,
      digest,
    )
    if ((await rows("select id from spaces limit 1")).length) return
    const now = Date.now()
    const expires = now + 3650 * 86400000
    await run("insert into plans values('本机体验',3650,100000)")
    const { lastInsertRowid: id } = await run(
      "insert into spaces(name,plan,expires,quota,balance) values('本机演示','本机体验',?,100000,100000)",
      expires,
    )
    await run("insert into members(space,email,role) values(?,?,'管理员')", id, email)
    await run("insert into providers values('本机模拟','DEMO',1)")
    await run("insert into models values('demo','本机模拟','demo',1,1)")
    await run("insert into grants values(?,'demo')", id)
    await run("insert into ledger(space,email,ref,amount,state,time) values(?,?,'R-DEMO',100000,'充值',?)", id, email, now)
  })
  const { server } = await import("../../server")
  process.send({ origin: server.url.origin, email, password })
}

export async function startDemo() {
  const home = Bun.env.PRISM_HOME
  if (!home || !isAbsolute(home)) throw Error("本机体验需要单独的 PRISM_HOME 绝对路径")
  const dir = join(home, "demo")
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const ready = Promise.withResolvers<Ready>()
  const child = Bun.spawn([process.execPath, "--no-env-file", import.meta.path, "--demo-host"], {
    cwd: dir,
    env: {
      SYSTEMROOT: Bun.env.SYSTEMROOT,
      TMP: Bun.env.TMP,
      TEMP: Bun.env.TEMP,
      NO_PROXY: "127.0.0.1",
      PLATFORM_DATABASE: "sqlite",
      PLATFORM_DB: join(dir, "platform.sqlite"),
      PORT: "0",
      PLATFORM_ORIGIN: "http://127.0.0.1:0",
    },
    windowsHide: true,
    stdout: "ignore",
    stderr: "inherit",
    ipc(data) {
      ready.resolve(data as Ready)
    },
    onExit() {
      ready.reject(Error("本机演示服务启动失败"))
    },
  })
  const close = () => {
    process.off("exit", close)
    if (child.exitCode === null && !child.killed) child.kill()
  }
  process.once("exit", close)
  const timer = setTimeout(() => ready.reject(Error("本机演示服务启动超时")), 15000)
  try {
    return { ...(await ready.promise), close }
  } catch (error) {
    close()
    throw error
  } finally {
    clearTimeout(timer)
  }
}
