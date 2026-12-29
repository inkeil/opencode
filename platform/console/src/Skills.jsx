import { useEffect, useRef, useState } from "react"
import { BookOpen, Plus, Upload } from "lucide-react"
import { useConsole } from "./context"
import { Badge, Button, Empty, Field, Modal, Notice, Panel, Search, Tabs, date } from "./ui"

const blank = { id: "", name: "", description: "", body: "" }
const filters = ["全部", "已发布", "未发布"]

// Import plain Markdown and suggest values from common single-line front matter.
// The gateway generates fresh metadata. Imported plugin hooks and attachments are never copied.
async function readMarkdown(file) {
  if (!/\.md$/i.test(file.name) || file.size > 65536) throw Error("请选择不超过 64 KiB 的 Markdown 文件。")
  const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()).replace(/\r\n?/g, "\n")
  if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) throw Error("文件包含非文本内容，请使用 UTF-8 编码的 Markdown。")
  const header = text.match(/^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/)
  if (!header && /^---[ \t]*\n/.test(text)) throw Error("文件头缺少结束标记，请检查 SKILL.md。")
  const body = text.slice(header?.[0].length ?? 0).trim()
  if (!body) throw Error("文件中没有可用的技能正文。")
  function field(key) {
    const line = header?.[1].split("\n").find((item) => item.startsWith(key + ":"))
    const value = line?.slice(key.length + 1).trim() || ""
    if (/^[>|]/.test(value)) return ""
    if (value.startsWith('"')) {
      try {
        return JSON.parse(value)
      } catch {
        return ""
      }
    }
    return value.replace(/^'(.*)'$/, "$1")
  }
  const name = field("name")
  const id = name.replace(/^prism-/, "")
  return {
    id: /^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$/.test(id) && id.length <= 48 ? id : "",
    name: field("title") || name || body.match(/^#\s+(.+)$/m)?.[1] || "",
    description: field("description"),
    body,
  }
}

function Editor({ initial, close, done }) {
  const { call, confirm } = useConsole()
  const [draft, setDraft] = useState(initial)
  const [pending, setPending] = useState("")
  const [error, setError] = useState("")
  const [imported, setImported] = useState("")
  const input = useRef()
  const editing = !!initial.revision
  const dirty = Object.keys(blank).some((key) => draft[key] !== initial[key])
  const bind = (key) => ({
    value: draft[key],
    onChange: (e) => setDraft({ ...draft, [key]: e.target.value }),
  })

  async function cancel() {
    if (pending) return
    if (
      dirty &&
      !(await confirm({ title: "放弃修改？", body: "未保存的技能内容将丢失。", confirm: "放弃修改", danger: true }))
    )
      return
    close()
  }

  async function choose(file) {
    if (!file || pending) return
    if (
      draft.body &&
      !(await confirm({
        title: "替换当前正文？",
        body: "导入会替换编辑框里的正文，并补充未填写的名称和说明。保存前仍可修改。",
        confirm: "导入并替换",
      }))
    )
      return
    setPending("正在读取文件…")
    setError("")
    try {
      const values = await readMarkdown(file)
      setDraft({
        ...draft,
        id: draft.id || values.id,
        name: draft.name || values.name,
        description: draft.description || values.description,
        body: values.body,
      })
      setImported(file.name)
    } catch (err) {
      setError(err instanceof TypeError ? "请使用 UTF-8 编码的 Markdown 文件。" : err.message)
    } finally {
      setPending("")
    }
  }

  async function save(event) {
    event.preventDefault()
    if (pending) return
    const published = event.nativeEvent.submitter?.value === "publish"
    if (initial.published && !published) return
    if (
      published &&
      !(await confirm({
        title: "发布「" + draft.name + "」？",
        body: "所有工作区的成员都能查看并按需安装。请确认说明和正文可信，且没有密钥或其他敏感信息。",
        confirm: "确认发布",
      }))
    )
      return
    setPending(published ? "正在发布…" : "正在保存…")
    setError("")
    try {
      const result = await call("保存技能", {
        id: draft.id,
        name: draft.name,
        description: draft.description,
        body: draft.body,
        revision: initial.revision,
        published,
      })
      done(result.skill)
    } catch (err) {
      setError(err.message)
    } finally {
      setPending("")
    }
  }

  return (
    <Modal
      wide
      title={editing ? "编辑技能 · v" + initial.version : "新建技能"}
      description="只分发单个 SKILL.md，含文件头最多 64 KiB。名称、说明或正文发生变化时自动递增版本。"
      onClose={cancel}
    >
      <form onSubmit={save}>
        <fieldset disabled={!!pending} className="grid min-w-0 gap-4">
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
            <input
              ref={input}
              type="file"
              hidden
              accept=".md"
              onChange={(event) => {
                const file = event.target.files[0]
                event.target.value = ""
                choose(file)
              }}
            />
            <Button variant="secondary" onClick={() => input.current.click()}>
              <Upload size={15} /> 导入 Markdown
            </Button>
            <span className="min-w-0 flex-1 wrap-anywhere">
              {imported
                ? "已导入 " + imported + "，请核对各项内容。文件头由网关重新生成。"
                : "支持 UTF-8 文本，脚本和附件不会随技能安装。"}
            </span>
          </div>
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Field label="技能名称">
              <input required maxLength={64} placeholder="例如 代码评审" {...bind("name")} />
            </Field>
            <Field
              label="技能标识"
              hint={editing ? "标识创建后不可修改。" : "以小写字母开头，可用小写字母、数字和短横线。"}
            >
              <input
                required
                spellCheck={false}
                maxLength={48}
                readOnly={editing}
                placeholder="code-review"
                pattern="[a-z][a-z0-9]*(?:-[a-z0-9]+)*"
                {...bind("id")}
              />
            </Field>
          </div>
          <Field label="使用说明" hint="简述适用场景和作用，方便成员选择，也帮助模型判断何时使用。">
            <input
              required
              maxLength={300}
              placeholder="例如 审查当前变更，检查回归风险和遗漏的测试。"
              {...bind("description")}
            />
          </Field>
          <Field label="技能正文">
            <textarea
              required
              className="font-mono"
              spellCheck={false}
              rows={9}
              maxLength={65536}
              placeholder="在此写入 Markdown 指令，无需填写文件头。"
              {...bind("body")}
            />
          </Field>
        </fieldset>
        {error && (
          <Notice className="mt-4" tone="red">
            {error}
          </Notice>
        )}
        <div className="modal-actions">
          {pending && (
            <span className="mr-auto text-xs text-slate-500" role="status">
              {pending}
            </span>
          )}
          <Button variant="ghost" disabled={!!pending} onClick={cancel}>
            取消
          </Button>
          {!initial.published && (
            <Button variant="secondary" type="submit" value="draft" disabled={!!pending || !dirty}>
              保存为未发布
            </Button>
          )}
          <Button type="submit" value="publish" disabled={!!pending || (initial.published && !dirty)}>
            {initial.published ? "发布更新" : "保存并发布"}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export default function Skills() {
  const { s, call, confirm, toast, act, busy } = useConsole()
  const [list, setList] = useState([])
  const [filter, setFilter] = useState(filters[0])
  const [query, setQuery] = useState("")
  const [editor, setEditor] = useState(null)
  const [loading, setLoading] = useState(true)
  const [reading, setReading] = useState("")
  const [error, setError] = useState("")
  const [reload, setReload] = useState(0)
  const locked = busy || loading || !!reading

  useEffect(() => {
    let active = true
    setLoading(true)
    setError("")
    call("技能管理")
      .then((result) => {
        if (active) setList(result.skills)
      })
      .catch((err) => {
        if (active) setError(err.message)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [s, reload])

  async function edit(id) {
    setReading(id)
    try {
      setEditor((await call("读取技能", { id })).skill)
    } catch (err) {
      toast(err.message, "error")
    } finally {
      setReading("")
    }
  }

  async function toggle(skill) {
    const verb = skill.published ? "下架" : "发布"
    if (
      !(await confirm({
        title: verb + "「" + skill.name + "」？",
        body: skill.published
          ? "下架后，所有工作区将无法下载安装此技能。已安装的本地副本会保留。"
          : "所有工作区的成员都能查看并按需安装此版本。请确认技能内容可信。",
        confirm: "确认" + verb,
        danger: skill.published,
      }))
    )
      return
    await act(verb + "技能", { id: skill.id, revision: skill.revision }, "技能已" + verb)
  }

  const visible = list.filter(
    (row) =>
      (filter === filters[0] || row.published === (filter === filters[1])) &&
      [row.name, row.id, row.description].some((part) => part.toLowerCase().includes(query.trim().toLowerCase())),
  )
  return (
    <Panel
      title="技能目录"
      description="在这里发布技能，所有工作区的成员都可在客户端按需安装或更新。"
      actions={
        <Button disabled={locked} onClick={() => setEditor(blank)}>
          <Plus size={16} /> 新建技能
        </Button>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 pb-4">
        <Tabs items={filters} value={filter} onChange={setFilter} />
        <Search
          className="w-full sm:w-72"
          placeholder="搜索名称、标识或说明"
          value={query}
          onChange={setQuery}
        />
      </div>
      {error ? (
        <div className="space-y-3 px-5 pb-5">
          <Notice tone="red">{error}</Notice>
          <Button variant="secondary" onClick={() => setReload(reload + 1)}>
            重新加载
          </Button>
        </div>
      ) : loading ? (
        <p className="p-6 text-center text-slate-500" role="status">
          正在读取技能…
        </p>
      ) : !visible.length ? (
        <Empty title="没有匹配的技能" description="请尝试其他关键词或切换发布状态。" />
      ) : (
        <ul className="divide-y divide-slate-100 border-t border-slate-100">
          {visible.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center gap-4 px-5 py-5">
              <span className="hidden size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent-text sm:grid">
                <BookOpen size={20} />
              </span>
              <div className="min-w-0 flex-1 basis-60 space-y-1.5 wrap-anywhere">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="font-semibold">{item.name}</h3>
                  <Badge tone={item.published ? "green" : "gray"}>{item.published ? "已发布" : "未发布"}</Badge>
                </div>
                <p className="text-[13px] leading-relaxed text-slate-600">{item.description}</p>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
                  <code>{item.id}</code>
                  <span>v{item.version}</span>
                  <span>更新于 {date(item.updated)}</span>
                </div>
              </div>
              <div className="flex gap-1.5">
                <Button size="sm" variant="secondary" disabled={locked} onClick={() => edit(item.id)}>
                  {reading === item.id ? "读取中…" : "编辑"}
                </Button>
                <Button
                  size="sm"
                  variant={item.published ? "ghost" : "primary"}
                  disabled={locked}
                  onClick={() => toggle(item)}
                >
                  {item.published ? "下架" : "发布"}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {editor && (
        <Editor
          initial={editor}
          close={() => setEditor(null)}
          done={(item) => {
            setEditor(null)
            setFilter(filters[0])
            setQuery("")
            setReload(reload + 1)
            toast("技能 v" + item.version + (item.published ? " 已发布" : " 已保存"))
          }}
        />
      )}
    </Panel>
  )
}
