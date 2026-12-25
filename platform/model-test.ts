import { fail, log, rows, transaction } from "./store"
import { connection } from "./provider"
import { finished, usage } from "./gateway"
import { resolve } from "./profile"

const tests = { text: "文本问答", tools: "工具调用", stream: "流式输出", image: "图片识别", reasoning: "推理输出" }
type Kind = keyof typeof tests
type Route = Parameters<typeof resolve>[0] & { enabled: number; online: number }
const pending = new Set<string>()
const attempts = new Map<string, number>()
setInterval(() => attempts.clear(), 60000).unref()

// Only the platform administrator may trigger a single fixed request. Never forward
// a caller-supplied message, tool definition, connection override or request option.
export async function testModel(data: Record<string, unknown>, email: string, signal?: AbortSignal) {
  const name = data.name
  const kind = data.kind
  if (typeof name !== "string" || !/^[\w.-]{1,100}$/.test(name)) fail(400, "请选择已保存的模型")
  if (!isKind(kind)) fail(400, "请选择有效的能力测试")
  if (pending.has(email)) fail(429, "同一账号已有测试正在进行，请等待完成")
  const count = attempts.get(email) ?? 0
  if (count >= 12) fail(429, "测试过于频繁，请稍后再试")
  attempts.set(email, count + 1)
  pending.add(email)
  const timeout = AbortSignal.timeout(30000)
  const abort = signal ? AbortSignal.any([signal, timeout]) : timeout
  try {
    const route = await transaction(async () => {
      const [row] = await rows<Route>(
        `select m.provider,m.remote,m.enabled,p.enabled as online,p.slot,c.url,mp.profile as snapshot,mp.source
         from models m join providers p on p.name=m.provider
         left join provider_credentials c on c.name=p.name left join model_profiles mp on mp.model=m.name
         where m.name=?`,
        name,
      )
      if (!row) fail(404, "模型已删除，请刷新目录")
      if (!row.enabled || !row.online) fail(409, "请先启用供应商和模型")
      const { profile } = resolve(row)
      const source = await connection(row.provider)
      abort.throwIfAborted()
      await log(0, email, "发起模型测试", name + " · " + row.provider + " · " + tests[kind])
      return { source, remote: row.remote, profile }
    })
    const field = route.profile.maxTokensField === "auto" ? "max_tokens" : route.profile.maxTokensField
    const start = performance.now()
    const response = await fetch(route.source.url + "/chat/completions", {
      method: "POST",
      redirect: "error",
      signal: abort,
      headers: {
        "Content-Type": "application/json",
        ...(route.source.key ? { Authorization: "Bearer " + route.source.key } : {}),
      },
      body: JSON.stringify({
        model: route.remote,
        [field]: Math.min(route.profile.output, kind === "reasoning" ? 512 : 256),
        store: false,
        stream: kind === "stream",
        stream_options: kind === "stream" ? { include_usage: true } : undefined,
        ...sample(kind),
      }),
    })
    if (!response.ok || !response.body) {
      await response.body?.cancel()
      if ([401, 403].includes(response.status)) fail(502, "供应商拒绝访问，请检查凭据和模型权限")
      if (response.status === 429) fail(502, "供应商限流或额度不足，请稍后再试")
      fail(502, "供应商拒绝测试请求（HTTP " + response.status + "），请检查模型 ID 和接口兼容性")
    }
    const tokens = await verify(response.body, kind)
    return { tokens, latencyMs: Math.round(performance.now() - start) }
  } catch (error) {
    if (error instanceof Response) throw error
    if (timeout.aborted) fail(504, "测试超过 30 秒，请检查网络或模型响应速度")
    if (signal?.aborted) fail(408, "测试已取消")
    if (error instanceof SyntaxError) fail(502, "供应商响应格式无效，请检查 Chat Completions 接口")
    fail(502, "测试失败，请检查供应商连接和响应格式")
  } finally {
    pending.delete(email)
  }
}

function isKind(value: unknown): value is Kind {
  return typeof value === "string" && Object.hasOwn(tests, value)
}

function sample(kind: Kind) {
  if (kind === "tools")
    return {
      messages: [{ role: "user", content: "请调用 record_number 工具一次，参数 value 传入数字 7，无须解释。" }],
      tools: [
        {
          type: "function",
          function: {
            name: "record_number",
            description: "记录指定数字",
            parameters: { type: "object", properties: { value: { type: "integer" } }, required: ["value"] },
          },
        },
      ],
    }
  if (kind === "image") {
    // Fixed 128 × 128 blue PNG. No user image, URL or file is accepted.
    const png =
      "iVBORw0KGgoAAAANSUhEUgAAAIAAAACAAQMAAAD58POIAAAABlBMVEUAAP8AAAB7Yr8+AAAAGUlEQVR4nGNgGAWjYBSMglEwCkbBKKAvAAAIgAABVbZk+AAAAABJRU5ErkJggg=="
    return {
      messages: [
        {
          role: "user",
          content: [
            { type: "text", text: "图片的主色是什么？只回复英文颜色单词。" },
            { type: "image_url", image_url: { url: "data:image/png;base64," + png } },
          ],
        },
      ],
    }
  }
  const content = kind === "reasoning" ? "计算 67 × 38 − 19 × 34，只回复最终数字。" : "请用一句话打招呼。"
  return { messages: [{ role: "user", content }] }
}

// Require the same completion and accounting fields as the production gateway.
// Only the numeric usage and elapsed time are returned to the administrator.
async function verify(body: ReadableStream<Uint8Array>, kind: Kind) {
  const decoder = new TextDecoder()
  let size = 0
  let buffer = ""
  let text = false
  let complete = false
  let tokens: number | undefined
  for await (const chunk of body) {
    size += chunk.byteLength
    if (size > 262144) fail(502, "测试响应超过 256 KB，已停止接收")
    buffer += decoder.decode(chunk, { stream: true })
    if (kind !== "stream") continue
    const frames = buffer.split(/\r?\n\r?\n/)
    buffer = frames.pop()!
    for (const frame of frames) {
      const data = frame
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("\n")
      if (!data) continue
      if (data === "[DONE]") {
        if (!complete || !text) fail(502, "缺少增量文本或有效的结束原因")
        if (tokens === undefined) fail(502, "流式响应未返回 usage.total_tokens，请检查 include_usage 支持")
        return tokens
      }
      const packet = JSON.parse(data)
      if (packet?.error || !Array.isArray(packet?.choices)) fail(502, "流式响应缺少有效的 choices")
      if (finished(packet.choices)) complete = true
      if (packet.usage) tokens = usage(packet.usage)
      const delta = packet.choices[0]?.delta?.content
      if (typeof delta === "string" && delta.trim()) text = true
    }
  }
  if (kind === "stream") fail(502, "流式响应缺少 [DONE] 结束标记，请检查 SSE 格式")
  const result = JSON.parse(buffer + decoder.decode())
  const message = result?.choices?.[0]?.message
  if (!message || result.error || !finished(result.choices)) fail(502, "供应商未返回有效消息和结束原因")
  if (result.usage?.total_tokens == null) fail(502, "未返回 usage.total_tokens，无法结算用量")
  if (kind === "tools") {
    const call = message.tool_calls?.[0]
    const valid =
      result.choices[0].finish_reason === "tool_calls" &&
      Array.isArray(message.tool_calls) &&
      message.tool_calls.length === 1 &&
      typeof call?.id === "string" &&
      call.id.trim() &&
      call.type === "function" &&
      call.function?.name === "record_number" &&
      typeof call.function.arguments === "string" &&
      JSON.parse(call.function.arguments)?.value === 7
    if (!valid) fail(502, "模型未按要求返回工具调用及参数，请检查工具支持")
  } else {
    if (typeof message.content !== "string" || !message.content.trim()) fail(502, "模型未返回文本，请检查输出限制")
    if (kind === "image" && !/^(blue|蓝色?)[。.!！]?$/i.test(message.content.trim()))
      fail(502, "模型未按要求识别测试图的颜色，请检查图片输入支持")
    if (kind === "reasoning") {
      const present = (value: unknown) => typeof value === "string" && value.trim()
      const details = message.reasoning_details
      // Structured OpenRouter and Kimi fields accepted by packages/ai/src/protocols/openai-chat.ts.
      const structured =
        Array.isArray(details) &&
        details.some((part) => {
          if (part?.type === "reasoning.text") return present(part.text)
          if (part?.type === "reasoning.summary" || part?.type === "summary") return present(part.summary)
          if (part?.type === "reasoning.encrypted") return present(part.data)
          if (part?.type === "encrypted") return present(part.encrypted)
          return false
        })
      if (![message.reasoning_content, message.reasoning, message.reasoning_text].some(present) && !structured)
        fail(502, "未收到独立推理字段。请检查思考设置，部分供应商不会返回推理过程。")
    }
  }
  return usage(result.usage)
}
