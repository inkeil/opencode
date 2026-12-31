// Public OpenAI-compatible bases from the same models.dev snapshot as the bundled CLI.
// These are display preferences, not claims about the location of any routed request.
export const presets = [
  { id: "deepseek", name: "DeepSeek · 深度求索", url: "https://api.deepseek.com/v1" },
  { id: "alibaba-cn", name: "通义千问 · 阿里云百炼（北京）", url: "https://dashscope.aliyuncs.com/compatible-mode/v1" },
  { id: "zhipuai", name: "智谱 · GLM", url: "https://open.bigmodel.cn/api/paas/v4" },
  { id: "moonshotai-cn", name: "月之暗面 · Kimi（中国站）", url: "https://api.moonshot.cn/v1" },
  { id: "minimax-cn", name: "MiniMax（中国站）", url: "https://api.minimax.cn/v1" },
  { id: "volcengine", name: "豆包 · 火山方舟（北京）", url: "https://ark.cn-beijing.volces.com/api/v3" },
  { id: "siliconflow-cn", name: "硅基流动（中国站）", url: "https://api.siliconflow.cn/v1" },
  { id: "stepfun", name: "阶跃星辰", url: "https://api.stepfun.com/v1" },
  { id: "tencent-tokenhub", name: "腾讯云 TokenHub", url: "https://tokenhub.tencentmaas.com/v1" },
  { id: "modelscope", name: "魔搭社区", url: "https://api-inference.modelscope.cn/v1" },
  { id: "custom", name: "自定义 · OpenAI 兼容服务", url: "" },
]

const hosts = new Set(presets.filter((item) => item.url).map((item) => new URL(item.url).hostname))
const family = /(?:^|[\s./_-])(?:deepseek|ds[-_]|qwen|qwq|glm|kimi|moonshot|minimax|doubao|hunyuan|step[-\d]|baichuan|ernie|yi[-\d]|internlm)|深度求索|通义|千问|智谱|月之暗面|豆包|混元|阶跃星辰|文心|百川/i

export function priority(model: string, url?: string | null) {
  const endpoint = url && URL.parse(url)
  if (endpoint && hosts.has(endpoint.hostname)) return 0
  return family.test(model) ? 0 : 1
}

export type CodeMode = "auto" | "on" | "off"

// Mirror the release rules for custom providers in packages/core/src/flag/resolve.ts.
// Only the gateway knows the real upstream ID. Never infer support from a display alias.
const codeModeModels = [
  [
    /(?:^|-)(?:claude(?=-|\d|$)|(?:opus|sonnet|haiku)(?=-|$)|fable-?\d)/,
    /(?:^|-)(?:claude|opus|sonnet|haiku)-?(?:[1-3](?!\d)|instant)/,
  ],
  [/(?:^|-)gpt(?=-|\d|$)/, /(?:^|-)(?:(?:chat)?gpt-?[1-4](?!\d)|(?:oss|4o)(?=-|$))/],
  [/(?:^|-)(?:kimi(?=-|k\d|$)|k[3-9](?=-|p\d|$))/, /(?:^|-)(?:kimi-?)?k[12]/],
  [/(?:^|-)minimax(?=-|m\d|$)/, /(?:^|-)(?:minimax-?)?m-?[12]/],
  [/(?:^|-)glm(?=-|\d|$)/, /(?:^|-)glm-?[1-4](?!\d)/],
  [/(?:^|-)deepseek(?=-|[vr]\d|$)/, /(?:^|-)(?:deepseek-?(?:v?[1-3](?!\d)|(?:chat|reasoner)(?=-|$))|r1)/],
]

export function codeModeEnabled(remote: string, tools: boolean, mode: CodeMode = "auto") {
  if (!tools || mode === "off") return false
  if (mode === "on") return true
  const id = remote.toLowerCase().replace(/[^a-z0-9]+/g, "-")
  const match = codeModeModels.find(([pattern]) => pattern.test(id))
  return !!match && !match[1].test(id)
}
