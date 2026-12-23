import { db, rows, run, month, fail, finish, hash } from "./store"
import { connection } from "./provider"

function authorize(req: Request) {
  const pass = req.headers.get("authorization")?.match(/^Bearer (pc_[a-f0-9]{64})$/i)?.[1]
  if (pass) {
    const device = rows<{ id: number; space: number; email: string; expires: number }>(
      `select p.id,p.space,p.email,s.expires from client_passes p
      join sessions u on u.hash=p.session and u.email=p.email
      join members m on m.space=p.space and m.email=p.email
      join spaces s on s.id=p.space join users a on a.email=p.email where a.status='正常' and s.status='正常' and p.hash=? and u.expires>?`,
      hash(pass),
      Date.now(),
    )[0]
    if (!device) fail(401, "客户端已退出或会话过期")
    if (device.expires <= Date.now()) fail(403, "订阅未开通或已过期")
    return { ...device, prefix: "D" }
  }
  const token = req.headers.get("authorization")?.match(/^Bearer (ap_[a-f0-9]{64})$/i)?.[1]
  const key =
    token &&
    rows<{ id: number; space: number; email: string; expires: number }>(
      `select k.id,k.space,k.email,s.expires from keys k join members m using(space,email)
 join spaces s on s.id=k.space join users a on a.email=k.email where a.status='正常' and s.status='正常' and k.hash=? and k.revoked=0`,
      hash(token),
    )[0]
  if (!key) fail(401, "无效或已撤销的密钥")
  if (key.expires <= Date.now()) fail(403, "订阅未开通或已过期")
  return { ...key, prefix: "K" }
}
const available = `from grants g join models m on m.name=g.model join providers p on p.name=m.provider
where g.space=? and m.enabled=1 and p.enabled=1`

function reserve(req: Request, name: string) {
  const key = authorize(req)
  const model = rows<{ remote: string; provider: string; slot: string; price: number }>(
    "select m.remote,m.provider,p.slot,m.price " + available + " and m.name=?",
    key.space,
    name,
  )[0]
  if (!model) fail(403, "无模型访问权限")
  const upstream = connection(model.provider)
  const nonce = req.headers.get("idempotency-key") ?? crypto.randomUUID()
  if (!/^[\w.:-]{1,128}$/.test(nonce)) fail(400, "请求标识无效")
  const ref = key.prefix + key.id + "-" + hash(nonce)
  if (rows("select id from ledger where space=? and ref=?", key.space, ref).length)
    fail(409, "请求已受理，请勿重复提交")
  const start = Date.now()
  const limits = rows<{ workspace: number; personal: number; total: number; spent: number }>(
    `
 select s.budget workspace,m.budget personal,coalesce(-sum(l.amount),0) total,
 coalesce(-sum(case when l.email=m.email then l.amount end),0) spent
 from spaces s join members m on m.space=s.id left join ledger l on l.space=s.id
 and l.time>=? and l.state in ('预占','已结算') where s.id=? and m.email=?`,
    month(start),
    key.space,
    key.email,
  )[0]
  if (limits.workspace && limits.total + model.price > limits.workspace)
    fail(429, "工作区月预算不足", "insufficient_quota")
  if (limits.personal && limits.spent + model.price > limits.personal) fail(429, "成员月预算不足", "insufficient_quota")
  if (
    !run(
      "update spaces set used=used+1,balance=balance-? where id=? and used<quota and balance>=?",
      model.price,
      key.space,
      model.price,
    ).changes
  )
    fail(429, "余额或套餐次数不足", "insufficient_quota")
  const charge = run(
    "insert into ledger(space,email,ref,route,model,amount,state,time) values(?,?,?,?,?,?,'预占',?)",
    key.space,
    key.email,
    ref,
    (model.slot || model.provider) + " / " + model.remote,
    name,
    -model.price,
    start,
  )
  return { id: Number(charge.lastInsertRowid), upstream, remote: model.remote }
}

export async function gateway(req: Request, path: string) {
  if (path === "/v1/models" && req.method === "GET") {
    const key = authorize(req)
    return Response.json({
      object: "list",
      data: rows("select m.name as id " + available, key.space).map((x) => ({
        ...x,
        object: "model",
        created: 0,
        owned_by: "platform",
      })),
    })
  }
  if (path !== "/v1/chat/completions" || req.method !== "POST") fail(404, "接口不存在")
  authorize(req)
  const input = await req.json().catch(() => null)
  if (
    typeof input?.model !== "string" ||
    !Array.isArray(input.messages) ||
    !input.messages.length ||
    typeof (input.stream ?? false) !== "boolean" ||
    (input.n ?? 1) !== 1
  )
    fail(400, "请检查模型、消息与流式参数")
  const hold = db.transaction(reserve).immediate(req, input.model)
  const controller = new AbortController()
  const signal = AbortSignal.any([req.signal, controller.signal, AbortSignal.timeout(180000)])
  const cancel = () => {
    controller.abort()
    finish(hold.id)
  }
  signal.addEventListener("abort", () => finish(hold.id), { once: true })
  try {
    const options = [
      "messages",
      "tools",
      "tool_choice",
      "parallel_tool_calls",
      "temperature",
      "top_p",
      "stop",
      "max_tokens",
      "max_completion_tokens",
      "response_format",
      "frequency_penalty",
      "presence_penalty",
      "seed",
      "reasoning_effort",
    ]
    const response = await fetch(hold.upstream.url + "/chat/completions", {
      method: "POST",
      redirect: "error",
      signal,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + hold.upstream.key },
      body: JSON.stringify({
        ...Object.fromEntries(options.map((k) => [k, input[k]])),
        model: hold.remote,
        stream: !!input.stream,
        stream_options: input.stream ? { include_usage: true } : undefined,
        store: false,
      }),
    })
    if (!response.ok || !response.body) {
      if ([400, 413, 422].includes(response.status)) fail(response.status, "请检查请求参数与上下文长度")
      throw Error()
    }
    if (!input.stream) {
      const result = await response.json()
      if (!result?.choices?.[0]?.message || result.error || !finished(result.choices)) throw Error()
      const out = Response.json(completion(result, input.model), { headers: { "cache-control": "no-store" } })
      signal.throwIfAborted()
      finish(hold.id, usage(result.usage))
      return out
    }
    const body = response.body
    return new Response(
      new ReadableStream<Uint8Array>({
        cancel,
        async start(stream) {
          const encoder = new TextEncoder()
          const send = (data: string) => stream.enqueue(encoder.encode("data: " + data + "\n\n"))
          let buffer = ""
          let tokens: number | undefined
          let complete = false
          try {
            for await (const part of body.pipeThrough(new TextDecoderStream())) {
              buffer += part
              const frames = buffer.split(/\r?\n\r?\n/)
              buffer = frames.pop()!
              if (buffer.length > 8388608) throw Error()
              for (const frame of frames) {
                const data = frame
                  .split(/\r?\n/)
                  .filter((line) => line.startsWith("data:"))
                  .map((line) => line.slice(5).trim())
                  .join("\n")
                if (!data) continue
                if (data === "[DONE]") {
                  if (!complete || tokens === undefined) throw Error()
                  signal.throwIfAborted()
                  finish(hold.id, tokens)
                  send(data)
                  stream.close()
                  return
                }
                const chunk = JSON.parse(data)
                if (chunk.error || !Array.isArray(chunk.choices)) throw Error()
                if (finished(chunk.choices)) complete = true
                if (chunk.usage) tokens = usage(chunk.usage)
                send(JSON.stringify(completion(chunk, input.model)))
              }
            }
            throw Error()
          } catch {
            cancel()
            stream.error(new Error("上游响应中断或缺少用量"))
          }
        },
      }),
      { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } },
    )
  } catch (err) {
    cancel()
    if (err instanceof Response) throw err
    fail(502, "供应商请求失败、超时或缺少用量")
  }
}
// Keep successful termination reasons aligned with packages/ai/src/protocols/openai-chat.ts.
const endings = new Set([
  "stop",
  "end",
  "length",
  "model_context_window_exceeded",
  "content_filter",
  "sensitive",
  "function_call",
  "tool_calls",
])

function finished(choices: { error?: unknown; finish_reason?: string | null }[]) {
  if (!Array.isArray(choices) || choices.length > 1 || choices[0]?.error) throw Error()
  const reason = choices[0]?.finish_reason
  if (reason == null) return false
  if (!endings.has(reason)) throw Error()
  return true
}

function usage(value: { total_tokens: number }) {
  if (!Number.isSafeInteger(value?.total_tokens) || value.total_tokens < 0) throw Error()
  return value.total_tokens
}

function completion(
  value: { id: string; object: string; created: number; choices: unknown[]; usage: unknown },
  model: string,
) {
  return {
    id: value.id,
    object: value.object,
    created: value.created,
    model,
    choices: value.choices,
    usage: value.usage,
  }
}
