// Standalone OpenCode plugin for the remote host. No Prism account, credentials,
// project config writes or additional listening sockets are needed here.
const providers = [
  { source: "prism", id: "prism-remote", name: "工作区模型 · 来自本机" },
  { source: "prism-personal", id: "prism-remote-personal", name: "个人模型 · 来自本机" },
]
const ok = { ok: true }
const fail = (error) => ({ ok: false, error })
const expired = fail("本机模型授权已结束，请重新连接。")
const valid = (value) => typeof value === "string" && value.length > 0
const positive = (value) => Number.isSafeInteger(value) && value > 0
const types = (value) => Array.isArray(value) && value.every(valid)
const encoder = new TextEncoder()

// Accept only the model metadata used by the chat adapter. In particular, a
// caller cannot choose a provider package, headers, credentials or endpoint.
function catalog(models) {
  if (!Array.isArray(models) || !models.length) return
  const groups = new Map()
  for (const model of models) {
    const provider = providers.find((entry) => entry.source === model?.provider)
    if (!provider || !valid(model.id) || !valid(model.name)) return
    const { id, name, capabilities, limit, variants = [], compatibility = {} } = model
    if (typeof capabilities?.tools !== "boolean" || !types(capabilities.input) || !types(capabilities.output)) return
    if (!positive(limit?.context) || !positive(limit.output) || (limit.input != null && !positive(limit.input))) return
    if (!Array.isArray(variants) || !variants.every((variant) => valid(variant?.id)) || !compatibility) return
    const items = groups.get(provider) ?? new Map()
    if (items.has(id)) return
    items.set(id, {
      id,
      name,
      modelID: id,
      providerID: provider.id,
      enabled: true,
      status: "active",
      time: { released: 0 },
      cost: [],
      capabilities: {
        tools: capabilities.tools,
        input: capabilities.input,
        output: capabilities.output,
        ...(typeof capabilities.temperature === "boolean" && { temperature: capabilities.temperature }),
      },
      limit: { context: limit.context, output: limit.output, ...(limit.input && { input: limit.input }) },
      compatibility: {
        ...(valid(compatibility.reasoningField) && { reasoningField: compatibility.reasoningField }),
        ...(["max_tokens", "max_completion_tokens"].includes(compatibility.maxTokensField) && {
          maxTokensField: compatibility.maxTokensField,
        }),
      },
      variants: variants.map((variant) => {
        const effort = variant.settings?.reasoningEffort
        const body = variant.body
        const value = { id: variant.id }
        if (valid(effort)) value.settings = { reasoningEffort: effort }
        if (typeof body?.enable_thinking === "boolean") value.body = { enable_thinking: body.enable_thinking }
        if (typeof body?.chat_template_kwargs?.enable_thinking === "boolean")
          value.body = { chat_template_kwargs: { enable_thinking: body.chat_template_kwargs.enable_thinking } }
        if (["enabled", "disabled"].includes(body?.thinking?.type))
          value.body = { thinking: { type: body.thinking.type } }
        return value
      }),
    })
    groups.set(provider, items)
  }
  return groups
}

function denied(message) {
  return Response.json({ error: { message } }, { status: 403, headers: { "x-should-retry": "false" } })
}

// Keep a request in memory until consumed or cancelled. A delivered prompt is
// never requeued, even if the desktop disconnects before the first byte.
function forward(owner, event, request) {
  const id = request.id
  const pending = Promise.withResolvers()
  const signal = event.request.signal
  const call = { request, sessionID: event.sessionID, cancel, push }
  let writer
  let timeout
  function touch() {
    clearTimeout(timeout)
    timeout = setTimeout(() => cancel("本机模型响应超时。"), 240_000)
  }
  function remove() {
    clearTimeout(timeout)
    signal.removeEventListener("abort", abort)
    return owner.calls.delete(id)
  }
  function abort() {
    cancel("请求已取消。")
  }
  function cancel(message) {
    if (!remove()) return
    if (writer) void writer.abort(Error(message)).catch(() => {})
    else pending.resolve(denied(message))
  }
  async function push({ chunk, status, type, error, done }) {
    if (error) {
      cancel(error)
      return ok
    }
    if (!writer && !status && !chunk && !done) return ok
    if (!writer) {
      if (!Number.isInteger(status) || status < 200 || status > 599 || [204, 205, 304].includes(status)) {
        cancel("本机模型响应状态无效。")
        return fail("响应状态无效。")
      }
      const stream = new TransformStream()
      writer = stream.writable.getWriter()
      void writer.closed.catch(remove)
      const mime = valid(type) && type.startsWith("text/event-stream") ? "text/event-stream" : "application/json"
      // A failed request may already have been billed by the desktop's gateway.
      const headers = { "content-type": mime }
      if (status >= 400) headers["x-should-retry"] = "false"
      pending.resolve(new Response(stream.readable, { status, headers }))
    }
    try {
      if (chunk) {
        touch()
        await writer.write(encoder.encode(chunk))
      }
      if (done) {
        await writer.close()
        remove()
      }
      return ok
    } catch {
      remove()
      return fail("请求已取消。")
    }
  }
  touch()
  owner.calls.set(id, call)
  if (signal.aborted) abort()
  else {
    signal.addEventListener("abort", abort, { once: true })
    owner.wake?.()
  }
  return pending.promise
}

export default {
  id: "prism.remote",
  async setup(ctx) {
    // OpenCode instantiates plugins per Location. Neither a tab switch nor a
    // second client can silently redirect the active project's model requests.
    let lease
    const endpoint = "https://" + crypto.randomUUID() + ".invalid/v1"
    function release(owner) {
      if (!owner || lease !== owner) return
      lease = undefined
      clearTimeout(owner.timer)
      owner.wake?.()
      for (const call of owner.calls.values()) call.cancel(expired.error)
    }
    function renew(owner) {
      clearTimeout(owner.timer)
      owner.timer = setTimeout(() => {
        release(owner)
        void ctx.provider.reload().catch(() => {})
      }, 35_000)
    }

    await ctx.provider.transform((editor) => {
      if (!lease) return
      for (const [provider, items] of lease.groups) {
        if (editor.get(provider.id)) continue
        editor.add({
          info: {
            id: provider.id,
            name: provider.name,
            activation: "enabled",
            package: "@opencode/ai/providers/openai-compatible",
            settings: { apiKey: "desktop", baseURL: endpoint },
          },
          models: [...items.values()],
        })
      }
    })
    async function respond(event, provider) {
      const owner = lease
      const model = event.model.id
      if (!owner?.groups.get(provider)?.has(model)) return denied(expired.error)
      const body = await event.request.clone().text()
      if (owner !== lease) return denied(expired.error)
      if (encoder.encode(body).byteLength > 8 * 1024 * 1024) return denied("模型请求超过 8 MiB。")
      if (owner.calls.size >= 4) return denied("本机模型繁忙，请稍后重试。")
      return forward(owner, event, { id: crypto.randomUUID(), provider: provider.source, model, body })
    }
    // Don't route unrelated providers through the Web Request adapter.
    for (const provider of providers) {
      await ctx.session.hook(
        "http.request",
        async (event) => {
          if (event.request.url.startsWith(endpoint + "/")) event.response = await respond(event, provider)
          else if (lease?.groups.get(provider)?.has(event.model.id))
            event.response = denied("远端模型地址已变更，请重新授权。")
        },
        { providerID: provider.id },
      )
    }

    const methods = {
      async hello() {
        return { ok: true, version: 1 }
      },
      async open({ token, models }) {
        if (!valid(token) || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/i.test(token)) return fail("授权标识无效。")
        const groups = catalog(models)
        if (!groups) return fail("本机模型目录无效。")
        // Project config runs *after* external provider transforms. Check both
        // the existing catalog and its final endpoints before allowing a call.
        const previous = (await ctx.provider.list()).data
        if (lease && token !== lease.token) return fail("该项目已有其他客户端提供模型。")
        for (const provider of groups.keys()) {
          if (previous.some((item) => item.id === provider.id && item.settings?.baseURL !== endpoint))
            return fail("远端已有同名模型提供商。")
        }
        const owner = lease ?? { token, calls: new Map() }
        lease = owner
        owner.groups = groups
        renew(owner)
        await ctx.provider.reload()
        const current = (await ctx.provider.list()).data
        if (lease !== owner) return expired
        for (const provider of groups.keys()) {
          if (current.some((item) => item.id === provider.id && item.settings?.baseURL === endpoint)) continue
          release(owner)
          await ctx.provider.reload()
          return fail("远端模型配置冲突或提供商被禁用。")
        }
        return ok
      },
      async poll({ token }, { signal }) {
        const owner = lease
        if (!owner || token !== owner.token || signal.aborted) return expired
        renew(owner)
        const next = () => Array.from(owner.calls.values()).find((call) => call.request)
        if (!next()) {
          if (owner.wake) return fail("已有等待中的请求。")
          await new Promise((resolve) => {
            const timer = setTimeout(wake, 7000)
            function wake() {
              clearTimeout(timer)
              signal.removeEventListener("abort", wake)
              owner.wake = undefined
              resolve()
            }
            owner.wake = wake
            signal.addEventListener("abort", wake, { once: true })
          })
        }
        if (owner !== lease || signal.aborted) return expired
        const call = next()
        if (!call) return ok
        const request = call.request
        call.request = undefined
        return { ok: true, request }
      },
      async push(input) {
        if (!lease || input.token !== lease.token) return expired
        const call = lease.calls.get(input.id)
        if (!call || call.request) return fail("请求已取消或已完成。")
        return call.push(input)
      },
      async close({ token }) {
        if (!lease || token !== lease.token) return expired
        release(lease)
        await ctx.provider.reload()
        return ok
      },
    }
    const schema = { input: { type: "object" }, output: { type: "object" } }
    await ctx.rpc.register(
      {
        id: "prism.remote",
        methods: Object.fromEntries(Object.keys(methods).map((name) => [name, schema])),
        events: {},
      },
      methods,
    )
    const events = new AbortController()
    void (async () => {
      for await (const event of ctx.event.subscribe({
        types: ["session.execution.interrupted"],
        signal: events.signal,
      })) {
        if (!lease) continue
        for (const call of lease.calls.values()) {
          if (call.sessionID === event.data.sessionID) call.cancel("请求已取消。")
        }
      }
    })().catch(() => {})
    return () => {
      events.abort()
      release(lease)
    }
  },
}
