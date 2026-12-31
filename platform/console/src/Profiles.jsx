import { useEffect, useState } from "react"
import { LoaderCircle, RotateCcw, SlidersHorizontal } from "lucide-react"
import { useConsole } from "./context"
import { Badge, Button, Field, Modal, Notice, num } from "./ui"
import { codeModeEnabled } from "../../client/model-order"

const inputs = { text: "文本", image: "图片", video: "视频", audio: "音频", pdf: "PDF" }

export function useProfiles(provider, remotes) {
  const { call } = useConsole()
  const [response, setResponse] = useState()
  const [attempt, setAttempt] = useState(0)
  // Keep edits to the alias, price or manual settings out of the lookup key.
  const key = provider && remotes.length && remotes[0] ? JSON.stringify({ provider, remotes }) : ""
  useEffect(() => {
    if (!key) return
    const controller = new AbortController()
    const timer = setTimeout(async () => {
      try {
        const { results } = await call(
          "匹配模型",
          JSON.parse(key),
          AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]),
        )
        if (!controller.signal.aborted) setResponse({ key, results })
      } catch (error) {
        if (!controller.signal.aborted) setResponse({ key, error: error.message })
      }
    }, 220)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [key, attempt])
  const current = key === response?.key ? response : null
  return {
    matches: current?.results,
    error: current?.error,
    loading: !!key && !current,
    retry() {
      setResponse(null)
      setAttempt(attempt + 1)
    },
  }
}

export function MatchStatus({ lookup }) {
  if (lookup.loading)
    return (
      <span role="status" className="inline-flex items-center gap-2 text-[13px] text-slate-600">
        <LoaderCircle size={15} className="animate-spin" />
        正在匹配内置模型库…
      </span>
    )
  if (lookup.error)
    return (
      <Notice tone="red">
        自动匹配失败。{lookup.error}
        <Button variant="link" size="sm" onClick={lookup.retry}>
          重试
        </Button>
      </Notice>
    )
  return null
}

export function initialDraft(row) {
  const draft =
    row?.profileMode === "manual"
      ? { manual: true, profile: row.profile }
      : row?.profilePinned
        ? { source: row.profileSource, snapshot: row.profile }
        : {}
  return { ...draft, codeMode: row?.codeMode || "auto" }
}

function modeFor(draft, profile) {
  const mode = draft?.codeMode || "auto"
  return mode === "on" && !profile?.tools ? "auto" : mode
}

export function profileData(draft = {}, match) {
  const codeMode = modeFor(draft, resolve(draft, match)?.profile)
  if (!draft.manual) return { profileMode: "auto", profileSource: draft.source || "", codeMode }
  const p = draft.profile
  return {
    profileMode: "manual",
    codeMode,
    profile: {
      ...p,
      context: Number(p.context),
      output: Number(p.output),
      inputLimit: p.inputLimit ? Number(p.inputLimit) : undefined,
      toggleField: p.toggleField || "reasoning_effort",
      ...(!p.reasoning ? { toggle: false, efforts: [], reasoningField: "none" } : {}),
    },
  }
}

export function resolve(draft, match) {
  if (draft?.manual) return { profile: draft.profile }
  if (!draft?.source || draft.source === match?.source) return match
  return match?.candidates.find((item) => item.source === draft.source)
}

function features(p) {
  return [
    p.tools && "工具",
    p.reasoning && "推理",
    ...p.input.filter((x) => x !== "text").map((x) => inputs[x]),
  ].filter(Boolean)
}

export function ProfileSummary({ profile, manual, source, pinned, remote, codeMode = "auto" }) {
  if (!profile) return null
  const details = features(profile)
  const active = codeModeEnabled(remote, profile.tools, codeMode)
  return (
    <div className="mt-1 text-xs leading-5 text-slate-500">
      <span
        title={source || undefined}
        className={manual ? "text-sky-700" : source ? "text-emerald-700" : "text-amber-700"}
      >
        {manual ? "手动" : pinned ? "指定来源" : source ? "自动" : "默认"}
      </span>{" "}
      · 上下文 {num(profile.context)} · 输出 {num(profile.output)}
      {details.length > 0 && <span> · {details.join(" / ")}</span>}
      <span>
        {" "}
        · Code Mode {codeMode === "auto" ? "自动" : ""}
        {active ? "开启" : "关闭"}
      </span>
    </div>
  )
}

export function ProfileSettings({ draft, onChange: update, match, lookup, remote = match?.remote }) {
  const resolved = resolve(draft, match)
  const p = resolved?.profile
  const choices = match?.candidates || []
  const manual = draft.manual
  const codeMode = modeFor(draft, p)
  function onChange(next) {
    update({ codeMode, ...next })
  }
  function change(changes) {
    onChange({ ...draft, profile: { ...p, ...changes } })
  }
  return (
    <div className="min-w-0 space-y-3 rounded-xl border border-slate-200 bg-slate-50/60 p-3.5 text-[13px] sm:p-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-semibold text-slate-800">模型能力</span>
        {p && (
          <Badge tone={manual ? "blue" : resolved.source ? "green" : "amber"}>
            {manual ? "手动设置" : draft.source ? "指定来源" : resolved.source ? "自动匹配" : "未匹配 · 使用默认值"}
          </Badge>
        )}
        {manual ? (
          <Button className="ml-auto" size="sm" variant="link" onClick={() => onChange({ previous: p })}>
            <RotateCcw size={14} />
            恢复自动匹配
          </Button>
        ) : (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            {draft.previous && (
              <Button size="sm" variant="link" onClick={() => onChange({ manual: true, profile: draft.previous })}>
                取回手动值
              </Button>
            )}
            {p && (
              <Button size="sm" variant="secondary" onClick={() => onChange({ manual: true, profile: p })}>
                <SlidersHorizontal size={14} />
                手动调整
              </Button>
            )}
          </div>
        )}
      </div>
      {!manual && lookup && <MatchStatus lookup={lookup} />}
      {!manual && !match && !lookup?.loading && !lookup?.error && (
        <p className="text-slate-500">选择供应商并填写上游模型 ID 后，自动匹配内置模型库。</p>
      )}
      {!manual && match && (
        <>
          {resolved?.deprecated && (
            <Notice tone="amber">内置模型库已将此型号标为旧版。请求仍使用你填写的上游模型 ID。</Notice>
          )}
          {!resolved && (
            <Notice tone="amber">
              原能力来源已不可用，请重新选择。
              {draft.snapshot && (
                <Button size="sm" variant="link" onClick={() => onChange({ manual: true, profile: draft.snapshot })}>
                  保留原值并改为手动
                </Button>
              )}
            </Notice>
          )}
          {choices.some((choice) => choice.source !== match.source) || draft.source ? (
            <Field label="能力来源" hint="同名模型可指定内置模型库中的参考来源。请求仍发往所选供应商。">
              <select
                aria-label="能力来源"
                value={draft.source || ""}
                onChange={(e) => onChange({ source: e.target.value, previous: draft.previous })}
              >
                {!resolved && (
                  <option disabled value={draft.source}>
                    {draft.source}
                  </option>
                )}
                <option value="">{match.source ? "自动 · " + match.source : "自动 · 默认值"}</option>
                {choices.map((choice) => (
                  <option key={choice.source} value={choice.source}>
                    指定 · {choice.source}
                    {choice.deprecated ? "（旧版）" : ""}
                  </option>
                ))}
              </select>
            </Field>
          ) : resolved?.source ? (
            <p className="text-slate-600 wrap-anywhere">
              内置模型库 · <code>{resolved.source}</code>
            </p>
          ) : (
            <p className="text-amber-800">没有找到对应型号。请按实际部署规格核对下方默认值。</p>
          )}
        </>
      )}
      {manual && <ManualFields profile={p} change={change} />}
      {p && (
        <Field
          label="Code Mode（代码模式）"
          hint={
            !p.tools
              ? "需要模型支持工具调用。当前模型已关闭工具调用。"
              : "自动按上游模型 ID 判断。开启后通过 execute 组合调用文件、终端等工具。确认模型支持后再手动开启。"
          }
        >
          <select
            aria-label="Code Mode"
            value={codeMode}
            onChange={(e) => onChange({ ...draft, codeMode: e.target.value })}
          >
            <option value="auto">自动（当前{codeModeEnabled(remote, p.tools) ? "开启" : "关闭"}）</option>
            <option value="on" disabled={!p.tools}>
              开启
            </option>
            <option value="off">关闭</option>
          </select>
        </Field>
      )}
      {!manual && p && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="space-y-0.5">
            <p className="text-xs text-slate-500">上下文上限</p>
            <p className="font-semibold tabular-nums">{num(p.context)}</p>
          </div>
          <div className="space-y-0.5">
            <p className="text-xs text-slate-500">最大输出</p>
            <p className="font-semibold tabular-nums">{num(p.output)}</p>
          </div>
          <div className="space-y-0.5 max-sm:col-span-2">
            <p className="text-xs text-slate-500">支持的输入</p>
            <p>{p.input.map((x) => inputs[x]).join("、")}</p>
          </div>
          <div className="col-span-full flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-200 pt-2 text-xs text-slate-600">
            <span>工具调用 · {p.tools ? "支持" : "关闭"}</span>
            <span>推理 · {p.reasoning ? "支持" : "关闭"}</span>
            {p.inputLimit && <span>最大输入 · {num(p.inputLimit)}</span>}
            {p.toggle && <span>可开关推理</span>}
            {p.efforts.length > 0 && <span>强度 · {p.efforts.map((x) => levels[x]).join(" / ")}</span>}
            <span>温度 · {p.temperature ? "可调" : "固定"}</span>
          </div>
        </div>
      )}
      {!manual && p && (
        <details className="text-xs text-slate-500">
          <summary>接口参数</summary>
          <div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 wrap-anywhere">
            {p.reasoning && <span>推理内容字段 · {p.reasoningField === "none" ? "不指定" : p.reasoningField}</span>}
            {p.toggle && <span>深度思考开关字段 · {p.toggleField || "reasoning_effort"}</span>}
            <span>输出上限字段 · {p.maxTokensField === "auto" ? "自动" : p.maxTokensField}</span>
          </div>
        </details>
      )}
    </div>
  )
}
const levels = {
  none: "关闭",
  minimal: "极低",
  low: "低",
  medium: "中",
  high: "高",
  xhigh: "极高",
  max: "最高",
}

function ManualFields({ profile: p, change }) {
  const max = +p.context || 100000000
  function flag(k, label) {
    return (
      <label className="inline-flex items-center gap-2 py-1">
        <input type="checkbox" checked={p[k]} onChange={(e) => change({ [k]: e.target.checked })} />
        {label}
      </label>
    )
  }
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Field label="上下文上限">
          <input
            type="number"
            aria-label="上下文上限"
            min="1"
            max="100000000"
            step="1"
            required
            value={p.context}
            onChange={(e) => change({ context: e.target.value })}
          />
        </Field>
        <Field label="最大输出">
          <input
            type="number"
            aria-label="最大输出"
            min="1"
            max={max}
            step="1"
            required
            value={p.output}
            onChange={(e) => change({ output: e.target.value })}
          />
        </Field>
        <Field label="最大输入（选填）" className="max-sm:col-span-2">
          <input
            type="number"
            aria-label="最大输入"
            placeholder="不单独限制"
            min="1"
            max={max}
            step="1"
            value={p.inputLimit ?? ""}
            onChange={(e) => change({ inputLimit: e.target.value })}
          />
        </Field>
      </div>
      {(+p.output > max || +p.inputLimit > max) && <Notice tone="red">最大输入和最大输出均不能超过上下文上限。</Notice>}
      <fieldset>
        <legend className="mb-1 font-medium text-slate-700">支持的输入</legend>
        <div className="flex flex-wrap gap-x-4 gap-y-1">
          {Object.entries(inputs).map(([key, label]) => (
            <label key={key} className="flex items-center gap-2 py-1">
              <input
                type="checkbox"
                disabled={key === "text"}
                checked={p.input.includes(key)}
                onChange={(e) =>
                  change({ input: e.target.checked ? [...p.input, key] : p.input.filter((x) => x !== key) })
                }
              />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-x-4 gap-y-1 border-t border-slate-200 pt-2">
        {flag("tools", "工具调用")}
        {flag("temperature", "可调温度")}
        {flag("reasoning", "支持推理")}
      </div>
      {p.reasoning && (
        <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-3">
          {flag("toggle", "允许用户开关推理")}
          <fieldset>
            <legend className="font-medium text-slate-700">可选推理强度</legend>
            <div className="flex flex-wrap gap-x-3 gap-y-1">
              {Object.entries(levels).map(([key, label]) => (
                <label key={key} className="inline-flex items-center gap-1.5 py-1" title={key}>
                  <input
                    type="checkbox"
                    checked={p.efforts.includes(key)}
                    onChange={(e) =>
                      change({ efforts: e.target.checked ? [...p.efforts, key] : p.efforts.filter((x) => x !== key) })
                    }
                  />
                  {label}
                </label>
              ))}
            </div>
            <p className="mt-1 text-xs text-slate-500">只选择上游明确支持的档位。留空表示不提供强度选择。</p>
          </fieldset>
        </div>
      )}
      <details className="border-t border-slate-200 pt-2.5">
        <summary className="font-medium text-slate-700">接口参数</summary>
        <div className="mt-2.5 grid gap-3 sm:grid-cols-2">
          {p.reasoning && (
            <Field label="推理内容字段">
              <select value={p.reasoningField} onChange={(e) => change({ reasoningField: e.target.value })}>
                <option value="none">不指定</option>
                <option>reasoning_content</option>
                <option>reasoning</option>
                <option>reasoning_text</option>
              </select>
            </Field>
          )}
          <Field label="输出上限字段">
            <select value={p.maxTokensField} onChange={(e) => change({ maxTokensField: e.target.value })}>
              <option value="auto">自动</option>
              <option>max_tokens</option>
              <option>max_completion_tokens</option>
            </select>
          </Field>
          {p.reasoning && p.toggle && (
            <Field label="上游深度思考开关字段">
              <select
                value={p.toggleField || "reasoning_effort"}
                onChange={(e) => change({ toggleField: e.target.value })}
              >
                <option>reasoning_effort</option>
                <option>thinking</option>
                <option>enable_thinking</option>
                <option>chat_template_kwargs</option>
              </select>
            </Field>
          )}
        </div>
      </details>
    </div>
  )
}

export function BatchPreview({ draft, remote, match }) {
  const selected = resolve(draft, match)
  if (!selected) return match && <div className="text-xs text-red-700">来源已失效，请调整能力</div>
  return (
    <>
      {selected.source && <div className="mt-1 text-xs text-slate-500 wrap-anywhere">{selected.source}</div>}
      <ProfileSummary
        profile={selected.profile}
        codeMode={modeFor(draft, selected.profile)}
        remote={remote}
        source={selected.source}
        manual={draft?.manual}
        pinned={!!draft?.source}
      />
    </>
  )
}

export function BatchSettings({ item, match, onClose, onApply }) {
  const { confirm } = useConsole()
  const [draft, setDraft] = useState(item.draft || {})
  const [changed, setChanged] = useState(false)
  async function close() {
    if (
      changed &&
      !(await confirm({
        title: "放弃修改",
        body: "本次能力调整将不会应用到待导入列表。",
        confirm: "放弃",
        danger: true,
      }))
    )
      return
    onClose()
  }
  return (
    <Modal title="调整模型能力" description={item.remote} onClose={close} wide>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          onApply(draft)
        }}
      >
        <ProfileSettings
          draft={draft}
          match={match}
          onChange={(v) => {
            setDraft(v)
            setChanged(true)
          }}
        />
        <div className="modal-actions sticky -bottom-5 -mb-5 bg-white pb-5 sm:-bottom-6 sm:-mb-6 sm:pb-6">
          <Button variant="secondary" onClick={close}>
            取消
          </Button>
          <Button type="submit" disabled={!resolve(draft, match)}>
            应用到此模型
          </Button>
        </div>
      </form>
    </Modal>
  )
}
