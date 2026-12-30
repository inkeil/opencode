import type { Outcome } from "../store"
import type { Profile } from "../profile"

type Route = {
  remote: string
  upstream: { url: string; key?: string }
  profile: Pick<Profile, "tools" | "temperature" | "maxTokensField">
  output?: number
}
type Report = (reason: Outcome, tokens?: number) => Promise<void>
type Input = Record<string, unknown> & {
  model: string
  stream?: boolean
  thinking?: { type: string }
  chat_template_kwargs?: { enable_thinking: boolean }
}

// The desktop's personal relay and the workspace gateway share the wire protocol.
// Only the gateway reserves, requires verified usage and writes a ledger entry.
export async function chat(req: Request, input: Input, route: Route, report?: Report) {
  const controller = new AbortController()
  const timeout = AbortSignal.timeout(180000)
  const signal = AbortSignal.any([req.signal, controller.signal, timeout])
  // Timeout, client cancellation and a valid terminal frame can race while the database is busy.
  // The first decision owns the write. Every other path waits for that same result.
  let outcome: Promise<boolean> | undefined
  function settle(result: Outcome, tokens?: number) {
    signal.removeEventListener("abort", release)
    if (!report) return Promise.resolve(true)
    return (outcome ??= report(result, tokens).then(
      () => true,
      () => {
        console.error("网关用量更新失败，请核对预占记录")
        return false
      },
    ))
  }
  function release() {
    void settle(timeout.aborted ? "超时" : "已取消")
  }
  function stop(reason: Outcome) {
    const saved = settle(reason)
    controller.abort()
    return saved
  }
  function failure(err: unknown, fallback: FailureCode) {
    if (timeout.aborted) return new ModelFailure("upstream_timeout")
    if (req.signal.aborted || controller.signal.aborted) return new ModelFailure("cancelled")
    if (err instanceof ModelFailure) return err
    return new ModelFailure(err instanceof SyntaxError ? "invalid_response" : fallback)
  }
  signal.addEventListener("abort", release, { once: true })
  let received = false
  try {
    signal.throwIfAborted()
    // OpenCode can send tool definitions even if its model metadata disables tool use.
    const options = [
      "messages",
      ...(route.profile.tools ? ["tools", "tool_choice", "parallel_tool_calls"] : []),
      ...(route.profile.temperature ? ["temperature"] : []),
      "top_p",
      "stop",
      "response_format",
      "frequency_penalty",
      "presence_penalty",
      "seed",
      "reasoning_effort",
    ]
    const field =
      route.profile.maxTokensField === "auto"
        ? input.max_completion_tokens != null
          ? "max_completion_tokens"
          : "max_tokens"
        : route.profile.maxTokensField
    const limit = input.max_completion_tokens ?? input.max_tokens
    const response = await fetch(route.upstream.url + "/chat/completions", {
      method: "POST",
      redirect: "error",
      signal,
      headers: {
        "Content-Type": "application/json",
        ...(route.upstream.key ? { Authorization: "Bearer " + route.upstream.key } : {}),
      },
      body: JSON.stringify({
        ...Object.fromEntries(options.map((k) => [k, input[k]])),
        [field]: route.output && typeof limit === "number" ? Math.min(limit, route.output) : limit,
        enable_thinking: typeof input.enable_thinking === "boolean" ? input.enable_thinking : undefined,
        thinking: input.thinking && ["enabled", "disabled"].includes(input.thinking.type) ? { type: input.thinking.type } : undefined,
        chat_template_kwargs:
          typeof input.chat_template_kwargs?.enable_thinking === "boolean"
            ? { enable_thinking: input.chat_template_kwargs.enable_thinking }
            : undefined,
        model: route.remote,
        stream: !!input.stream,
        stream_options: input.stream && report ? { include_usage: true } : undefined,
        store: false,
      }),
    })
    received = true
    if (!response.ok) throw await httpFailure(response)
    if (!response.body) throw new ModelFailure("invalid_response")
    const reply = new ModelReply(!!report)
    if (!input.stream) {
      const result = await response.json()
      reply.read(result)
      const { reason, tokens } = reply.result(false)
      if (reason === "内容过滤") {
        // Some providers omit the message on a filtered completion. Never pass along blocked payloads or tools.
        result.choices = [{ index: 0, finish_reason: result.choices[0].finish_reason, message: { role: "assistant", content: null } }]
      } else if (!result.choices[0]?.message) throw new ModelFailure("invalid_response")
      const out = Response.json(completion(result, input.model), { headers: { "cache-control": "no-store" } })
      signal.throwIfAborted()
      if (!(await settle(reason, tokens))) return new ModelFailure("accounting_failed").response()
      return out
    }
    const body = response.body
    return new Response(
      new ReadableStream<Uint8Array>({
        async cancel() {
          await stop("已取消")
        },
        async start(stream) {
          const encoder = new TextEncoder()
          const send = (data: string) => stream.enqueue(encoder.encode("data: " + data + "\n\n"))
          let buffer = ""
          try {
            for await (const part of body.pipeThrough(new TextDecoderStream())) {
              buffer += part
              const frames = buffer.split(/\r?\n\r?\n/)
              buffer = frames.pop()!
              if (buffer.length > 8388608) throw new ModelFailure("invalid_response")
              for (const frame of frames) {
                if (frame.length > 8388608) throw new ModelFailure("invalid_response")
                const data = frame
                  .split(/\r?\n/)
                  .filter((line) => line.startsWith("data:"))
                  .map((line) => line.slice(5).trim())
                  .join("\n")
                if (!data) continue
                if (data === "[DONE]") {
                  const { reason, tokens } = reply.result(true)
                  signal.throwIfAborted()
                  if (!(await settle(reason, tokens))) throw new ModelFailure("accounting_failed")
                  send(data)
                  stream.close()
                  return
                }
                const chunk = JSON.parse(data)
                reply.read(chunk)
                send(JSON.stringify(completion(chunk, input.model)))
              }
            }
            throw Error()
          } catch (err) {
            let issue = failure(err, "stream_interrupted")
            if (!(await stop(issue.outcome))) issue = new ModelFailure("accounting_failed")
            if (stream.desiredSize === null || req.signal.aborted || issue.code === "cancelled") return
            // Once HTTP headers are sent, convey failure in-band. Never replay partial output or send a success marker.
            // OpenCode interprets a string code as an unknown, retryable transport fault.
            // This stream can no longer be completed safely. Keep the precise reason separately.
            // The SDK also matches "rate_limit" anywhere in the raw event, independently of status.
            const reason = issue.code === "rate_limit_exceeded" ? "throttled" : issue.code
            send(JSON.stringify({ error: { ...issue.body().error, message: report ? issue.message : issue.personalMessage(), code: 422, reason } }))
            stream.close()
          }
        },
      }),
      { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-store", "X-Accel-Buffering": "no" } },
    )
  } catch (err) {
    const issue = failure(err, received ? "invalid_response" : "connection_failed")
    if (!(await stop(issue.outcome))) return new ModelFailure("accounting_failed").response()
    return issue.response(!report)
  }
}
// Never return the upstream body, credentials, URLs, or error text to the client or the ledger.
const failures = {
  content_filter: [400, "内容过滤", "模型供应商因内容安全策略中止了本次回答，请调整问题后重试。"],
  context_length_exceeded: [400, "上下文过长", "上下文过长，请精简输入、减少附件或新建对话。"],
  invalid_request: [400, "请求参数错误", "供应商不接受当前请求，请检查模型支持的参数、工具和附件类型。"],
  upstream_auth: [403, "上游鉴权失败", "模型供应商拒绝访问，请联系管理员检查供应商密钥和模型权限。"],
  upstream_quota: [402, "上游额度不足", "模型供应商的可用额度不足，请联系管理员或切换模型。"],
  model_not_found: [404, "模型不可用", "模型或接口不存在，请联系管理员检查上游模型 ID 和 API 地址。"],
  rate_limit_exceeded: [429, "上游限流", "模型供应商当前限流，请稍后重试或切换模型。"],
  upstream_timeout: [504, "超时", "模型响应超时，请检查已返回的内容和工具执行情况，再决定是否重试。"],
  upstream_unavailable: [503, "上游服务异常", "模型服务暂时不可用，请稍后重试或切换模型。"],
  connection_failed: [502, "连接失败", "无法连接模型供应商，请检查服务地址和网络。"],
  stream_interrupted: [502, "响应中断", "模型响应中断，回答可能不完整。请先检查工具执行结果，再决定是否重试。"],
  invalid_response: [502, "响应异常", "模型响应格式异常，请联系管理员检查接口兼容性。"],
  missing_usage: [502, "缺少用量", "模型未返回有效的 Token 用量，请联系管理员检查供应商的用量统计支持。"],
  cancelled: [408, "已取消", "本次请求已取消。"],
  accounting_failed: [503, "响应异常", "用量更新失败，请联系管理员核对。"],
} as const satisfies Record<string, readonly [number, Outcome, string]>
type FailureCode = keyof typeof failures

// One-shot CLI runs include status lines and project output. Only promote known diagnostics to a dialog.
export function clientFailure(line: string) {
  const message = Bun.stripANSI(line).trim().replace(/^Error:\s*/, "")
  if (message.startsWith("Provider blocked the response"))
    return "模型供应商过滤了本次回答，内容可能不完整。请调整问题后重试并核对用量。"
  if (message.startsWith("Model unavailable:")) return "当前模型不可用，请刷新模型列表或检查工作区授权。"
  if (message.startsWith("Variant unavailable for ")) return "该模型不支持当前推理档位，请切换到默认档位。"
  return Object.values(failures).find((item) => message === item[2])?.[2]
}

export class ModelFailure extends Error {
  readonly outcome: Outcome
  constructor(readonly code: FailureCode, readonly retryAfter?: string) {
    super(failures[code][2])
    this.outcome = failures[code][1]
  }
  personalMessage() {
    switch (this.code) {
      case "upstream_auth": return "个人模型认证失败，请检查密钥和模型权限。"
      case "upstream_quota": return "个人供应商额度不足，请检查该账号的余额和用量。"
      case "model_not_found": return "个人模型或接口不存在，请核对服务地址与模型标识。"
      default: return this.message.replace("请联系管理员检查", "请检查")
    }
  }
  body() {
    return { error: { message: this.message, code: this.code, type: "upstream_error" } }
  }
  response(personal = false) {
    const headers = new Headers({ "cache-control": "no-store" })
    if (!["rate_limit_exceeded", "upstream_unavailable", "connection_failed"].includes(this.code))
      headers.set("x-should-retry", "false")
    if (this.retryAfter) headers.set("retry-after", this.retryAfter)
    const body = this.body()
    if (personal) body.error.message = this.personalMessage()
    return Response.json(body, { status: failures[this.code][0], headers })
  }
}

function providerFailure(error: { code?: unknown; type?: unknown } | null, status = 0, retry?: string | null) {
  const codes = [error?.code, error?.type]
  if (!status && /^\d{3}$/.test(String(error?.code))) status = Number(error?.code)
  if (codes.includes("content_filter") || codes.includes("sensitive") || codes.includes("content_policy_violation"))
    return new ModelFailure("content_filter")
  if (status === 413 || codes.includes("context_length_exceeded")) return new ModelFailure("context_length_exceeded")
  if (status === 402 || codes.includes("insufficient_quota") || codes.includes("insufficient_balance"))
    return new ModelFailure("upstream_quota")
  if (status === 401 || status === 403 || codes.includes("invalid_api_key")) return new ModelFailure("upstream_auth")
  if (status === 404 || codes.includes("model_not_found")) return new ModelFailure("model_not_found")
  if (status === 429 || codes.includes("rate_limit_exceeded"))
    return new ModelFailure("rate_limit_exceeded", retry && /^\d{1,3}$/.test(retry) && +retry <= 300 ? retry : undefined)
  if (status === 408 || status === 504 || codes.includes("timeout")) return new ModelFailure("upstream_timeout")
  if (status === 400 || status === 422 || codes.includes("invalid_request_error")) return new ModelFailure("invalid_request")
  return new ModelFailure("upstream_unavailable")
}

export async function httpFailure(response: Response) {
  // Only inspect a bounded structured error to distinguish context, policy and quota errors sharing a status.
  let raw = ""
  if (response.body) {
    for await (const chunk of response.body.pipeThrough(new TextDecoderStream())) {
      if (raw.length + chunk.length > 65536) {
        raw = ""
        break
      }
      raw += chunk
    }
  }
  let error
  try {
    error = raw && JSON.parse(raw)?.error
  } catch {
    // HTML from a proxy is not a user-facing diagnostic.
  }
  return providerFailure(error, response.status, response.headers.get("retry-after"))
}

// Keep successful termination reasons aligned with packages/ai/src/protocols/openai-chat.ts.
function terminal(reason: string): Outcome {
  if (reason === "content_filter" || reason === "sensitive") return "内容过滤"
  if (reason === "length" || reason === "model_context_window_exceeded") return "长度限制"
  if (reason === "insufficient_system_resource") throw new ModelFailure("upstream_unavailable")
  if (reason === "aborted" || reason === "network_error") throw new ModelFailure("stream_interrupted")
  if (["stop", "end", "function_call", "tool_calls"].includes(reason)) return "完成"
  throw new ModelFailure("invalid_response")
}

type ProviderError = Parameters<typeof providerFailure>[0]
type Usage = { total_tokens: number }
type Packet = {
  error?: ProviderError
  usage?: Usage
  choices: {
    error?: ProviderError
    finish_reason?: string | null
    usage?: Usage
    delta?: object
    message?: object
    tool_calls?: unknown
  }[]
}

// Use the same protocol and accounting checks for real requests and console capability tests.
export class ModelReply {
  private reason?: Outcome
  private tokens?: number

  constructor(private readonly requireUsage = true) {}

  read(packet: Packet) {
    if (packet?.error) throw providerFailure(packet.error)
    if (packet?.usage && this.reason && packet.choices == null) packet.choices = []
    if (!Array.isArray(packet?.choices) || packet.choices.length > 1) throw new ModelFailure("invalid_response")
    const choice = packet.choices[0]
    if (choice?.error) throw providerFailure(choice.error)
    if (packet.choices.length && (!choice || typeof choice !== "object")) throw new ModelFailure("invalid_response")
    // Only accounting data may follow the terminal choice. A second finish or more output is ambiguous.
    if (this.reason && choice && (choice.finish_reason != null || choice.message || choice.tool_calls || Object.keys(choice.delta ?? {}).length))
      throw new ModelFailure("invalid_response")
    if (choice?.finish_reason != null) this.reason = terminal(choice.finish_reason)
    packet.usage ??= choice?.usage
    if (packet.usage != null && (this.requireUsage || packet.usage.total_tokens != null)) {
      const count = packet.usage.total_tokens
      if (!Number.isSafeInteger(count) || count < 0)
        throw new ModelFailure(this.reason === "内容过滤" ? "content_filter" : "missing_usage")
      this.tokens = count
    }
  }

  result(stream: boolean) {
    if (!this.reason) throw new ModelFailure(stream ? "stream_interrupted" : "invalid_response")
    if (this.requireUsage && this.tokens === undefined) throw new ModelFailure(this.reason === "内容过滤" ? "content_filter" : "missing_usage")
    return { reason: this.reason, tokens: this.tokens ?? 0 }
  }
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
