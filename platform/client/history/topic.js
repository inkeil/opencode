const pairs = [
  ["登录", "登陆"],
  ["打包", "构建"],
  ["发布", "上线"],
  ["报错", "错误"],
  ["认证", "鉴权"],
  ["会议纪要", "会议记录"],
  ["幻灯片", "演示文稿"],
  ["审批", "审核"],
  ["差旅", "出差"],
]
const synonyms = new Map(
  pairs.flatMap(([a, b]) => [
    [a, b],
    [b, a],
  ]),
)
const stop = new Set(
  "请 帮 我 你 我们 查 找 搜 搜索 查找 一下 之前 上次 以前 聊 讨论 过 过的 关于 回顾 对话 会话 的 和 了 吗 呢 怎么 如何".split(
    " ",
  ),
)
const segmenter = globalThis.Intl?.Segmenter && new Intl.Segmenter("zh", { granularity: "word" })
// Some ICU dictionaries split 报错 or 鉴权. Keep known terms and identifiers like auth-v2 intact.
const boundary = new RegExp("(" + [...synonyms.keys()].join("|") + "|[^\\p{Script=Han}\\s]+|\\s+)", "u")

// Each alternative is a separate AND query. FTS treats "OR" as a literal word here.
export function queries(query) {
  if (!query || !/\p{Script=Han}/u.test(query) || /["'‘’“”「」『』《》*`]/u.test(query)) return []
  const words = query.split(boundary).flatMap((part) => {
    if (!/[\p{L}\p{N}]/u.test(part)) return []
    if (!segmenter || synonyms.has(part) || !/\p{Script=Han}/u.test(part)) return [part]
    return Array.from(segmenter.segment(part), (word) => word.segment)
  })
  const terms = [...new Set(words.filter((word) => !stop.has(word)))]
  if (!terms.length) return []
  const variants = new Set([query.trim().replace(/\s+/g, " ")])
  const add = (words) => variants.add([...new Set(words)].join(" "))
  add(terms)
  add(terms.map((word) => synonyms.get(word) ?? word))
  for (const [i, word] of terms.entries()) {
    if (synonyms.has(word)) add(terms.with(i, synonyms.get(word)))
    if (variants.size === 5) break
  }
  return [...variants].slice(1)
}

function date(value) {
  const [year, month, day] = value.match(/\d+/g).map(Number)
  const result = new Date(year, month - 1, day)
  if (result.getFullYear() === year && result.getMonth() === month - 1 && result.getDate() === day) return result
}

function bounds(first, last) {
  if (!first || !last || first > last) return
  const next = new Date(last.getFullYear(), last.getMonth(), last.getDate() + 1)
  return { since: first.toISOString(), until: new Date(next.getTime() - 1).toISOString() }
}

function count(value) {
  if (/^\d+$/.test(value)) return Number(value)
  const digit = (part) => "零一二三四五六七八九".indexOf(part)
  const [a, b] = value.replace("两", "二").split("十")
  return b === undefined ? digit(a) : (digit(a) || 1) * 10 + digit(b)
}

const calendar =
  /今天|昨天|(?<!大)前天|(?<!上)(?:本|这|上)周(?![一二三四五六日天末])|(?<!上)(?:本|这个?|上个?)月(?![初底末\d])/g
const recent =
  /(?:最近|过去)\s*(?:[1-9]\d{0,3}|[一二三四五六七八九]?十[一二三四五六七八九]?|[一二两三四五六七八九])\s*(?:个?周|天)(?![前后])/g
const explicit = /(?<![\w./-])(?:\d{4}([-/])\d{1,2}\1\d{1,2}|\d{4}年\d{1,2}月\d{1,2}日)(?![\w./-])/g

// A date inside the subject ("上次讨论 2026-08-01 发布计划") isn't a filter.
// Leave open-ended and ambiguous phrases to the native since/until arguments.
export function period(text, now = new Date()) {
  if (!text) return
  text = text.replace(/"[^"]*"|“[^”]*”|‘[^’]*’|`[^`]*`/g, " ")
  const dates = [...text.matchAll(explicit)]
  const hints = [...text.matchAll(calendar), ...text.matchAll(recent)]
  const first = dates[0] ?? hints[0]
  if (!first) return
  const before = text.slice(0, first.index)
  const after = text.slice(first.index + first[0].length)
  if (/^\s*(?:以前|之前|以后|之后|以来|起)/.test(after)) return
  if (
    /(?:讨论|聊过|提到|提及|关于|有关|计划|定于|截至|截止|版本|发布|安排)(?:了|的|在)?\s*$/.test(before) &&
    !/^\s*的?(?:聊天|会话|对话|讨论|记录|历史)/.test(after)
  )
    return
  if (dates.length) {
    if (hints.length || dates.length > 2) return
    const [a, b] = dates
    if (!b && /^\s*(?:到|至|~|～|—|-)\s*\d/.test(text.slice(a.index + a[0].length))) return
    if (b && !/^\s*(?:到|至|~|～|—|-)\s*$/.test(text.slice(a.index + a[0].length, b.index))) return
    return bounds(date(a[0]), date(b?.[0] ?? a[0]))
  }
  if (hints.length !== 1) return
  const hint = hints[0][0]
  const day = (offset) => new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset)
  if (/^(最近|过去)/.test(hint)) {
    const n = count(hint.slice(2).replace(/[\s个周天]/g, ""))
    return bounds(day(1 - n * (hint.endsWith("周") ? 7 : 1)), day(0))
  }
  if (hint.endsWith("月")) {
    const month = now.getMonth() - Number(hint.startsWith("上"))
    return bounds(new Date(now.getFullYear(), month, 1), new Date(now.getFullYear(), month + 1, 0))
  }
  if (hint.endsWith("周")) {
    const monday = 1 - (now.getDay() || 7) - (hint === "上周" ? 7 : 0)
    return bounds(day(monday), day(monday + 6))
  }
  const target = day({ 今天: 0, 昨天: -1, 前天: -2 }[hint])
  return bounds(target, target)
}
