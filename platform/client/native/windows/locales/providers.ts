// Only order entries that the server already offers. Never infer the endpoint
// of a workspace alias, grant access, or change the selected model.
import { join } from "node:path"

// IDs match packages/core/src/models-dev/snapshot.txt. The optional last
// column lets a search also find the corresponding international service.
const sites: [string, string, string[], string?][] = [
  ["prism", "工作区模型", ["工作区", "网关"]],
  ["prism-personal", "个人模型", ["个人模型", "自定义"]],
  ["prism-remote", "工作区模型 · 来自本机", ["工作区", "网关", "来自本机"]],
  ["prism-remote-personal", "个人模型 · 来自本机", ["个人模型", "自定义", "来自本机"]],
  ["deepseek", "深度求索", ["深度求索", "深度搜索"]],
  ["alibaba-cn", "通义千问 · 中国站", ["阿里云", "百炼", "通义千问", "Qwen", "DashScope"], "alibaba"],
  ["zhipuai", "智谱开放平台", ["智谱", "清言", "GLM", "BigModel"], "zai"],
  ["moonshotai-cn", "月之暗面 · 中国站", ["月之暗面", "Kimi"], "moonshotai"],
  ["minimax-cn", "稀宇科技 · 中国站", ["稀宇科技", "海螺"], "minimax"],
  ["volcengine", "火山方舟", ["火山引擎", "火山方舟", "字节跳动", "豆包", "Doubao"]],
  ["siliconflow-cn", "硅基流动 · 中国站", ["硅基流动"], "siliconflow"],
  ["stepfun", "阶跃星辰 · 中国站", ["阶跃星辰", "阶跃"], "stepfun-ai"],
  ["tencent-tokenhub", "腾讯云 TokenHub", ["腾讯云", "混元", "Hunyuan"]],
  ["modelscope", "魔搭社区", ["魔搭社区"]],
  ["alibaba-coding-plan-cn", "百炼编程套餐 · 中国站", ["阿里云", "百炼", "通义千问", "Qwen", "编程套餐"], "alibaba-coding-plan"],
  ["zhipuai-coding-plan", "智谱编程套餐", ["智谱", "GLM", "编程套餐"], "zai-coding-plan"],
  ["kimi-code-plan-cn", "月之暗面编程套餐 · 中国站", ["月之暗面", "Kimi", "编程套餐"], "kimi-code-plan-global"],
  ["minimax-cn-coding-plan", "稀宇科技套餐 · 中国站", ["稀宇科技", "编程套餐"], "minimax-coding-plan"],
  ["volcengine-coding-plan", "火山方舟编程套餐", ["火山引擎", "火山方舟", "豆包", "编程套餐"]],
]

const upstream = ["opencode-go", "opencode", "google-ai-plan", "openai", "anthropic", "claude-agent", "github-copilot", "google", "openrouter", "vercel"]
const preferred = sites.map(([id]) => id)
const list = (ids: readonly string[]) => `const POPULAR: [&str; ${ids.length}] = [${ids.map((id) => JSON.stringify(id)).join(", ")}];`
const terms = sites.map(([id, , words, other]) => {
  const keys = other ? `"${id}" | "${other}"` : `"${id}"`
  return `        ${keys} => return &${JSON.stringify(words)},`
})
const notes = sites.flatMap(([id, label, , other]) => [
  `            "${id}" => return Some("${label}"),`,
  ...(other ? [`            "${other}" => return Some("国际站"),`] : []),
])
const keywords = [...new Set(sites.flatMap(([id, , words]) => [id, ...words]))].join(" ")

// Use Rune's existing model family detection. Aliases such as ds-flash do
// not identify a provider in the gateway's public catalog.
const workspace = `fn prism_model_rank(m: &Model) -> u8 {
    if !matches!(m.provider(), "prism" | "prism-personal" | "prism-remote" | "prism-remote-personal") { return 0; }
    let preferred = |id: &str| {
        matches!(opencode_ui::provider_mark::downstream_maker(id),
            Some("deepseek" | "moonshotai" | "zhipuai" | "minimax" | "alibaba"))
            || ["ds-", "ds_", "doubao", "hunyuan", "stepfun", "mimo", "ernie", "longcat"].iter()
                .any(|s| id.get(..s.len()).is_some_and(|head| head.eq_ignore_ascii_case(s)))
            || ["深度求索", "通义", "千问", "智谱", "月之暗面", "豆包", "混元", "阶跃", "文心"].iter()
                .any(|s| id.contains(*s))
    };
    u8::from(!preferred(m.id()) && !preferred(&m.name))
}`

export async function providers(desktop: string, check = false) {
  const connect = "features/connect/src/view.rs"
  const settings = "features/settings/src/pages"
  const picker = "crates/opencode-pickers/src/host/models.rs"
  const cache = settings + "/models/cache.rs"
  const page = settings + "/providers/view.rs"
  const changes: [string, string, string][] = []
  for (const file of [connect, settings + "/models.rs", picker]) {
    changes.push([file, list(upstream), list([...preferred, ...upstream])])
  }
  for (const [file, name] of [[connect, "provider_note"], [page, "note"]] as const) {
    const header = `fn ${name}(id: &str) -> Option<&'static str> {`
    changes.push([file, header, `${header}
    if opencode_i18n::locale().id() == "zh" {
        match id {
${notes.join("\n")}
            _ => {}
        }
    }`])
  }
  const search = "fn search_terms(id: &str) -> &'static [&'static str] {"
  const connected = "let displayed: Vec<&ProviderRow> = match managed {"
  const compare = "pa.cmp(&pb).then_with(|| if pa == POPULAR.len()"
  changes.push(
    [connect, search, `${search}
    match id {
${terms.join("\n")}
        _ => {}
    }`],
    ["features/settings/src/search/mod.rs", 'Page::Providers => "connect api key credentials",',
      `Page::Providers => "connect api key credentials ${keywords}",`],
    [page, connected, `connected.sort_by_key(|pi| popular_ids().iter().take(${preferred.length}).position(|p| *p == pi.id).unwrap_or(${preferred.length}));
    ${connected}`],
    [picker, "fn cmp_fold(", `${workspace}\n\nfn cmp_fold(`],
    [picker, compare, `pa.cmp(&pb).then_with(|| prism_model_rank(a).cmp(&prism_model_rank(b))).then_with(|| if pa == POPULAR.len()`],
    [cache, "use super::POPULAR;", `use super::POPULAR;\n\n${workspace}`],
    [cache, "(m.is_speed(), m.provider(), m.group.as_str()", "(m.is_speed(), m.provider(), m.id(), m.group.as_str()"],
    [cache, "ra.cmp(rb)", "ra.cmp(rb)\n            .then_with(|| prism_model_rank(&models[*ia]).cmp(&prism_model_rank(&models[*ib])))"],
  )
  const files = new Map<string, string>()
  for (const [file, before, after] of changes) {
    const path = join(desktop, file)
    const source = files.get(path) ?? (await Bun.file(path).text())
    const next = source.includes("\r\n") ? after.replaceAll("\n", "\r\n") : after
    if (source.includes(next)) continue
    if (source.split(before).length !== 2) throw Error("上游供应商列表已变化，请检查 " + file)
    files.set(path, source.replace(before, next))
  }
  if (!check) for (const [path, contents] of files) await Bun.write(path, contents)
}
