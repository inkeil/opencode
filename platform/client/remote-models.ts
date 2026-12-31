// Desktop side of the project-scoped provider. Only the catalog projection and
// chat bodies travel over OpenCode RPC. URLs, credentials and HTTP headers stay here.
type Model = { name: string; capabilities: object; limit: object; variants?: unknown[]; compatibility?: object }
type Catalog = { providers: Record<string, { models: Record<string, Model> }> }
type Forward = (personal: boolean, body: string, signal: AbortSignal) => Promise<Response>
type Job = ReturnType<typeof stream>
type Grant = { selection: Set<string>; jobs: Map<string, Job>; expires: number }

function stream(send: (signal: AbortSignal) => Promise<Response>) {
  const abort = new AbortController()
  let buffer = ""
  let status = 0
  let type = ""
  let done = false
  let reading = false
  let wake = Promise.withResolvers<void>()
  const pump = async () => {
    const response = await send(abort.signal)
    status = response.status
    type = response.headers.get("content-type")?.split(";")[0] ?? ""
    if (!response.body || !["application/json", "text/event-stream"].includes(type)) {
      await response.body?.cancel()
      throw Error()
    }
    for await (const text of response.body.pipeThrough(new TextDecoderStream())) {
      if (abort.signal.aborted || buffer.length + text.length > 8 * 1024 * 1024) throw Error()
      buffer += text
      wake.resolve()
    }
  }
  void pump()
    .catch(() => {
      abort.abort()
    })
    .finally(() => {
      done = true
      wake.resolve()
    })
  return {
    cancel() {
      abort.abort()
    },
    async read() {
      if (reading) throw Error()
      reading = true
      try {
        if (!buffer && !done) {
          const timer = setTimeout(() => wake.resolve(), 3000)
          await wake.promise
          clearTimeout(timer)
        }
        // Batch adjacent SSE deltas. One slow network round trip must not be
        // required per generated token. Keep UTF-16 surrogate pairs together.
        if (!done && buffer.length < 4096) await Bun.sleep(25)
        if (abort.signal.aborted) return { done: true, chunk: "", error: "本机模型响应中断，请检查模型服务。" }
        const end = Math.min(buffer.length, 65536)
        const cut = /[\uD800-\uDBFF]/.test(buffer.charAt(end - 1)) ? end - 1 : end
        const chunk = buffer.slice(0, cut)
        buffer = buffer.slice(cut)
        wake = Promise.withResolvers<void>()
        return { ...(status && { status, type }), chunk, done: done && !buffer }
      } finally {
        reading = false
      }
    },
  }
}

export function remoteModels(current: () => string, forward: Forward) {
  const grants = new Map<string, Grant>()
  function revoke(token: string) {
    const grant = grants.get(token)
    grants.delete(token)
    for (const job of grant?.jobs.values() ?? []) job.cancel()
  }
  const cleanup = setInterval(() => {
    for (const [token, grant] of grants) if (grant.expires < Date.now()) revoke(token)
  }, 5000).unref()

  function models() {
    const config: Catalog = JSON.parse(current())
    return Object.entries(config.providers).flatMap(([provider, entry]) =>
      Object.entries(entry.models).map(([id, model]) => ({ ...model, provider, id })),
    )
  }
  return {
    close() {
      clearInterval(cleanup)
      for (const token of grants.keys()) revoke(token)
    },
    async handle(input: Record<string, unknown>) {
      if (input.action === "list") return { models: models() }
      if (input.action === "plugin") return { source: await Bun.file(import.meta.dir + "/remote/index.js").text() }
      if (input.action === "enable") {
        const selection = new Set(Array.isArray(input.selection) ? input.selection.map(String) : [])
        const allowed = models().filter((m) => selection.has(m.provider + "/" + m.id))
        if (!allowed.length || allowed.length !== selection.size) return { error: "模型目录已变化，请重新选择。" }
        const token = crypto.randomUUID()
        grants.set(token, { selection, jobs: new Map(), expires: Date.now() + 45000 })
        return { token, models: allowed }
      }
      const token = String(input.token)
      const grant = grants.get(token)
      if (input.action === "disable") {
        revoke(token)
        return {}
      }
      if (!grant || grant.expires <= Date.now()) return { error: "本机授权已过期，请重新开启。" }
      if (input.action === "keep") {
        grant.expires = Date.now() + 45000
        return {}
      }
      const id = String(input.id)
      if (input.action === "cancel") {
        grant.jobs.get(id)?.cancel()
        grant.jobs.delete(id)
        return {}
      }
      if (input.action !== "next") return { error: "未知请求" }
      if (input.request) {
        const { provider, model, body } = input.request as Record<string, unknown>
        if (grant.jobs.has(id) || grant.jobs.size >= 4) return { error: "本机模型繁忙，请稍后重试。" }
        if (
          typeof body !== "string" ||
          Buffer.byteLength(body) > 8388608 ||
          (provider !== "prism" && provider !== "prism-personal") ||
          typeof model !== "string" ||
          !grant.selection.has(provider + "/" + model) ||
          !models().some((m) => m.provider === provider && m.id === model)
        )
          return { error: "该模型未授权或已停用。" }
        const data = JSON.parse(body)
        if (data?.model !== model || !Array.isArray(data.messages) || !data.messages.length)
          return { error: "模型请求无效。" }
        grant.jobs.set(
          id,
          stream((signal) => forward(provider === "prism-personal", body, signal)),
        )
      }
      const job = grant.jobs.get(id)
      if (!job) return { error: "该请求已结束。" }
      const part = await job.read()
      if (part.done) grant.jobs.delete(id)
      return part
    },
  }
}
