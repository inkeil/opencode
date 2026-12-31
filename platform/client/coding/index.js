import { spawn } from "node:child_process"
import { existsSync, realpathSync } from "node:fs"
import { isAbsolute, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"

const binary = fileURLToPath(new URL("../../../runtime/ast-grep.exe", import.meta.url))
const text = (description) => ({ type: "string", description, minLength: 1, maxLength: 4096 })
const pattern = text("ast-grep 语法模式，例如 fn($$$ARGS) 或 $OBJ.fetch($URL)。$A 匹配单个节点，$$$ARGS 匹配任意数量的参数")
const guidance = [
  "代码结构查找和批量重构优先使用可用的 ast-grep 工具。已知语言和目标路径时，第一次工具调用就用对应的结构工具，跳过预先列目录、读全文或文本搜索。路径不明时可先用可用的文件查找工具定位。",
  "即使开启 Code Mode，ast_search、ast_scan、ast_rewrite 仍是独立工具，直接调用。不要把它们写进 execute 脚本，也不要用 shell 或正则模拟语法匹配。需要组合读取、筛选或验证时可再用 execute。",
  "找调用、声明等语法模式先用 ast_search，组合条件用 ast_scan。替换模式明确时直接用 ast_rewrite 预览，例如 fn($$$ARGS) → next($$$ARGS)。传项目相对路径，.ts 用 typescript，.tsx 用 tsx。",
  "按需读取命中位置的上下文，截断时缩小范围。预览不写文件，核实导入和同名符号后才可按任务和权限编辑。普通文本、日志、注释用 grep，若未提供 grep 则用可用的文本搜索方式。语言不支持、工具不可用或模式无法定位时可换其他工具。",
].join("\n")
const search = {
  ast_search: {
    description: "查找调用、声明和语法模式的首选工具。可直接传入已知文件路径，无需先读取文件。返回代码、相对路径和行列。普通文本搜索用 grep。",
    fields: { pattern },
  },
  ast_scan: {
    description: "按节点类型、包含关系等组合条件搜索代码。简单模式优先用 ast_search。rule 为 JSON 字符串，例如 {\"kind\":\"call_expression\"}。",
    fields: { rule: text("ast-grep rule 对象的 JSON，可组合 kind、pattern、inside、has、all、any、not") },
  },
  ast_rewrite: {
    description: "迁移 API 或批量重构时首选的只读预览。直接在指定路径匹配并返回每处的行列、原文和替换结果，无需先读取文件。实际修改须按现有权限使用编辑工具。",
    fields: { pattern, replacement: { ...text("替换模板，复用模式中的变量，例如 next($$$ARGS)"), minLength: 0 } },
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
          // Keep structural search alongside grep in the model's native tool list.
          options: { permission: "grep", codemode: false },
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
    await ctx.agent.transform((editor) => {
      for (const id of ["build", "plan", "general", "explore"]) {
        if (!editor.get(id)) continue
        editor.update(id, (agent) => {
          const current = agent.instructions
          const selected = typeof current === "string" ? current : current?.selected
          const instructions = [selected, guidance].filter(Boolean).join("\n\n")
          // Preserve plan's read-only instructions and its separate exit message.
          agent.instructions = current && typeof current === "object" ? { ...current, selected: instructions } : instructions
        })
      }
    })
    await ctx.skill.transform((editor) => {
      if (!editor.get("prism-ast-grep")) editor.add({
        id: "prism-ast-grep", name: "prism-ast-grep", path: "skill://prism-ast-grep", autoinvoke: true,
        description: "代码调用与声明查找、组合规则扫描、批量重构预览的 ast-grep 模式示例和验证步骤。",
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
