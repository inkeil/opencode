import { spawn } from "node:child_process"
import { existsSync, realpathSync } from "node:fs"
import { isAbsolute, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

const binary = fileURLToPath(new URL("../../../runtime/ast-grep.exe", import.meta.url))
const text = (description) => ({ type: "string", description, minLength: 1, maxLength: 4096 })
const pattern = text("ast-grep 语法模式，例如 console.log($$$ARGS) 或 $OBJ.fetch($URL)")
const search = {
  ast_search: {
    description: "用 ast-grep 搜索语法结构，返回匹配代码、项目内路径、行列。适合定位调用、声明和语法模式。",
    fields: { pattern },
  },
  ast_scan: {
    description: "用 ast-grep 检查一条结构规则。rule 为 JSON 字符串，仅填写规则本身，例如 {\"kind\":\"call_expression\"}。",
    fields: { rule: text("ast-grep rule 对象的 JSON，可组合 kind、pattern、inside、has、all、any、not") },
  },
  ast_rewrite: {
    description: "预览 ast-grep 结构化替换，返回原文和替换结果，不写文件。实际修改须按现有权限使用 edit 或 apply_patch。",
    fields: { pattern, replacement: { ...text("替换模板，可引用匹配变量"), minLength: 0 } },
  },
}

function command(name, input) {
  if (!/^[a-z0-9_+#-]{1,32}$/i.test(input.lang)) throw Error("请指定语言，例如 typescript、tsx、rust")
  const lang = input.lang
  if (name === "ast_scan") {
    const rule = JSON.parse(input.rule)
    if (!rule || typeof rule !== "object" || Array.isArray(rule)) throw Error("请填写单条 JSON 规则")
    const check = { id: "prism", language: lang, severity: "warning", rule }
    return ["scan", "--inline-rules=" + JSON.stringify(check)]
  }
  const args = ["run", "--lang=" + lang, "--pattern=" + input.pattern]
  if (name === "ast_rewrite") args.push("--rewrite=" + input.replacement)
  return args
}

function target(root, path) {
  if (isAbsolute(path) || /[:\0]/.test(path)) throw Error("请使用项目内相对路径")
  const file = realpathSync(resolve(root, path))
  const local = relative(root, file)
  if (isAbsolute(local) || local === ".." || local.startsWith(".." + sep)) throw Error("路径超出当前项目")
  return local || "."
}

// No shell, project-provided native parsers, follow-links or --update-all. Applying a preview goes
// through the regular edit/patch tools so that approvals, file snapshots and undo remain intact.
async function run(root, args, signal, limit) {
  const child = spawn(binary, args, { cwd: root, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] })
  const exited = new Promise((resolve) => {
    child.once("error", (error) => resolve({ error }))
    child.once("close", (status) => resolve({ status }))
  })
  const stop = () => child.kill()
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(30000)])
  deadline.addEventListener("abort", stop, { once: true })
  let error = ""
  child.stderr.setEncoding("utf8").on("data", (text) => { error = (error + text).slice(0, 1200) })
  const matches = []
  let pending = ""
  let size = 0
  let truncated = false
  try {
    deadline.throwIfAborted()
    for await (const chunk of child.stdout.setEncoding("utf8")) {
      pending += chunk
      if (pending.length > 2 * 1024 ** 2) throw Error("单次匹配过大，请缩小模式或路径")
      const lines = pending.split("\n")
      pending = lines.pop()
      for (const line of lines) {
        if (!line.trim()) continue
        const hit = JSON.parse(line)
        const match = {
          file: target(root, hit.file),
          line: hit.range.start.line + 1,
          column: hit.range.start.column + 1,
          text: hit.text,
          replacement: hit.replacement,
        }
        size += JSON.stringify(match).length
        if (matches.length >= limit || size > 32000) {
          truncated = true
          break
        }
        matches.push(match)
      }
      if (truncated) break
    }
    if (truncated) stop()
    const result = await exited
    deadline.throwIfAborted()
    if (result.error) throw result.error
    if (!truncated && result.status !== 0 && !(result.status === 1 && !error.trim()))
      throw Error(error.trim() || "ast-grep 搜索失败")
    if (!truncated && pending.trim()) throw Error("ast-grep 返回结果不完整")
    return { content: JSON.stringify({ matches, truncated, warning: error.trim() || undefined }) }
  } finally {
    deadline.removeEventListener("abort", stop)
    if (child.exitCode === null && !child.killed) stop()
  }
}

export default {
  id: "prism.coding",
  async setup(ctx) {
    if (!existsSync(binary)) return
    await ctx.tool.transform((editor) => {
      for (const [name, spec] of Object.entries(search)) {
        if (editor.get(name)) continue
        editor.add({
          name,
          description: spec.description,
          options: { permission: "grep" },
          input: {
            type: "object",
            additionalProperties: false,
            properties: {
              lang: text("语言，例如 typescript、tsx、javascript、python、rust、java"),
              path: text("当前项目内的相对路径，默认当前目录"),
              limit: { type: "integer", minimum: 1, maximum: 100, description: "最多返回条数，默认 30" },
              ...spec.fields,
            },
            required: ["lang", ...Object.keys(spec.fields)],
          },
          async execute(input, call) {
            const root = realpathSync(ctx.location.directory)
            const path = target(root, input.path ?? ".")
            await ctx.permission.assert({
              sessionID: call.sessionID, agent: call.agent,
              source: { type: "tool", messageID: call.messageID, id: call.id },
              action: "grep", resources: [input.pattern ?? input.rule], save: ["*"],
              metadata: { path, root: ".", tool: name, lang: input.lang },
            })
            const args = [...command(name, input), "--custom-languages=ignore", "--threads=2", "--json=stream", "--", path]
            return run(root, args, call.signal, input.limit ?? 30)
          },
        })
      }
    })
    await ctx.skill.transform((editor) => {
      if (!editor.get("prism-ast-grep")) editor.add({
        id: "prism-ast-grep", name: "prism-ast-grep", path: "skill://prism-ast-grep", autoinvoke: true,
        description: "按语法结构查找代码、扫描规则、预览批量重构时使用本机 ast-grep。",
        content: [
          "结构匹配用 ast_search，普通文本仍用 grep。先选择源文件语言和最小相对目录。TypeScript 和 TSX 分开查询。",
          '例如 lang=typescript、pattern=oldApi($$$ARGS)，$A 匹配一个节点，$$$ARGS 匹配多个参数。相同变量代表相同节点。',
          '复杂条件用 ast_scan，rule 传 JSON 字符串，例如 {"all":[{"kind":"call_expression"},{"pattern":"oldApi($$$ARGS)"}]}。',
          "用 ast_rewrite 加 replacement=newApi($$$ARGS) 查看原文和替换建议。truncated 为 true 时缩小范围再查。",
          "预览不写入。核实调用语义、导入与重名符号后，通过原生编辑工具按权限修改，再复查差异、运行相关测试。",
        ].join("\n"),
      })
    })
  },
}
