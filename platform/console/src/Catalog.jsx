import { useEffect, useRef, useState } from "react"
import { ArrowRight, Cable, Download, LoaderCircle, Plus, RefreshCw, Server } from "lucide-react"
import { useConsole } from "./context"
import { ModelTest } from "./ModelTest"
import {
  useProfiles,
  initialDraft,
  profileData,
  resolve,
  ProfileSettings,
  ProfileSummary,
  MatchStatus,
  BatchPreview,
  BatchSettings,
} from "./Profiles"
import { Button, Panel, Badge, Modal, Field, Search, Empty, Tabs, Notice, num } from "./ui"

const enabled = (row) => (row && !row.enabled ? "停用" : "启用")
const authLabel = (row) => (row.auth === "none" ? "无鉴权" : "API 密钥（Bearer）")
const storage = (row) => (row.managed ? "平台托管" : "环境变量 · " + row.slot)
const normalized = (url) => url.trim().replace(/\/+$/, "")
const matches = (text, query) => text.toLowerCase().includes(query.trim().toLowerCase())

function aliasFor(id, used) {
  const base =
    id
      .replace(/[^\w.-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 100) || "model"
  let name = base
  for (let i = 2; used.has(name); i++) {
    const suffix = "-" + i
    name = base.slice(0, 100 - suffix.length) + suffix
  }
  return name
}

function StateSelect({ row }) {
  return (
    <Field label="状态">
      <select name="enabled" defaultValue={enabled(row)}>
        <option>启用</option>
        <option>停用</option>
      </select>
    </Field>
  )
}

function AliasInput(props) {
  return (
    <input
      maxLength={100}
      required
      spellCheck={false}
      pattern="[A-Za-z0-9_.\-]+"
      title="仅限英文、数字、点、下划线和短横线"
      {...props}
    />
  )
}

function PriceInput(props) {
  return <input type="number" min="1" max="100000000" required step="1" {...props} />
}

function ModelEditor({ row, provider, remote = "", onClose, onSaved }) {
  const { s, act, confirm, busy } = useConsole()
  const used = new Set(s.catalog.map((x) => x.name))
  const [alias, setAlias] = useState(row?.name || (remote ? aliasFor(remote, used) : ""))
  const [custom, setCustom] = useState(false)
  const [selected, select] = useState(row?.provider || provider || "")
  const [upstream, setUpstream] = useState(row?.remote || remote)
  const [draft, setDraft] = useState(() => initialDraft(row))
  const lookup = useProfiles(selected, draft.manual ? [] : [upstream.trim()])
  const match = lookup.matches?.[0]
  const ready = !!selected && !!upstream.trim() && !!resolve(draft, match)
  const duplicate = !row && used.has(alias)
  const changed = useRef(false)
  async function close() {
    if (busy) return
    if (
      changed.current &&
      !(await confirm({ title: "放弃修改", body: "模型表单中的修改将被清空。", confirm: "放弃", danger: true }))
    )
      return
    onClose()
  }
  async function save(event) {
    event.preventDefault()
    if (busy || duplicate || !ready) return
    const data = Object.fromEntries(new FormData(event.currentTarget))
    if (
      row &&
      !(await confirm({
        title: "保存模型",
        body:
          "对「" + row.name + "」的路由、能力、单价或状态所做的调整将影响已授权的 " + row.grantCount + " 个工作区。",
        confirm: "保存",
      }))
    )
      return
    const result = await act(
      "保存模型",
      { ...data, ...profileData(draft, match), editing: row ? "1" : "0", price: String(Number(data.price)) },
      row ? "已保存模型修改" : "模型已添加，请在「模型访问」中授权",
    )
    if (result) onSaved()
  }

  return (
    <Modal
      title={row ? "编辑模型" : remote ? "添加模型" : "手动录入模型"}
      wide
      onClose={close}
      description={
        row ? "保留原有别名和工作区授权，可更换供应商和上游模型。" : "模型保存后，需在「模型访问」中为工作区授权。"
      }
    >
      <form
        onSubmit={save}
        onChange={() => {
          changed.current = true
        }}
      >
        <fieldset disabled={busy} className="space-y-4">
          <div className="grid items-start gap-3 sm:grid-cols-2">
            <Field label="供应商">
              <select
                required
                name="provider"
                value={selected}
                onChange={(e) => {
                  select(e.target.value)
                  setDraft(draft.manual ? { ...draft, codeMode: "auto" } : {})
                }}
              >
                <option value="">请选择供应商</option>
                {s.providers.map((p) => (
                  <option key={p.name} value={p.name}>
                    {p.name} · {enabled(p)}
                    {p.configured ? "" : " · 未配置"}
                  </option>
                ))}
              </select>
            </Field>
            <Field label="上游模型 ID" hint="须与供应商接口中的 ID 完全一致。">
              <input
                name="remote"
                value={upstream}
                required
                maxLength={100}
                pattern=".*\S.*"
                spellCheck={false}
                placeholder="例如 org/model-v1"
                onChange={(e) => {
                  const id = e.target.value.trim()
                  setUpstream(e.target.value)
                  if (id !== upstream.trim()) setDraft(draft.manual ? { ...draft, codeMode: "auto" } : {})
                  if (!row && !custom) setAlias(id ? aliasFor(id, used) : "")
                }}
              />
            </Field>
            <Field label="模型别名" hint="客户端调用时使用。仅限英文、数字、点、下划线和短横线。">
              <AliasInput
                name="name"
                readOnly={!!row}
                value={alias}
                aria-invalid={duplicate}
                onChange={(e) => {
                  setAlias(e.target.value)
                  setCustom(!!e.target.value)
                }}
              />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="点数 / 次" hint="用于估算成本和计算预算，商业模式还会按此单价计费。">
                <PriceInput name="price" defaultValue={row?.price ?? 1} />
              </Field>
              <StateSelect row={row} />
            </div>
          </div>
          {duplicate && <Notice tone="red">别名已存在，请修改别名或从目录编辑已有模型。</Notice>}
          <ProfileSettings
            draft={draft}
            remote={upstream.trim()}
            onChange={(next) => {
              changed.current = true
              setDraft(next)
            }}
            match={match}
            lookup={lookup}
          />
        </fieldset>
        <div className="modal-actions sticky -bottom-5 -mb-5 bg-white pb-5 sm:-bottom-6 sm:-mb-6 sm:pb-6">
          <Button variant="secondary" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button type="submit" disabled={busy || duplicate || !ready}>
            {row ? "保存修改" : "保存模型"}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

export default function Catalog() {
  const { s, space, go } = useConsole()
  const [dialog, open] = useState(null)
  const [provider, select] = useState("")
  const [selection, resetFilters] = useState(0)
  const target = useRef(null)
  if (!s.user.root) return <Empty title="需要平台管理员权限" />
  function related(name) {
    select(name)
    resetFilters((n) => n + 1)
    target.current.scrollIntoView({ block: "start", behavior: "smooth" })
  }
  function close() {
    open(null)
  }
  function saved(row) {
    open(row?.configured ? { kind: "import", row } : null)
  }
  const access = (
    <Button variant="secondary" onClick={() => go(space ? "模型访问" : "工作区与账号")}>
      {space ? "前往模型授权" : "创建工作区"}
      <ArrowRight size={15} />
    </Button>
  )
  return (
    <div className="space-y-5">
      <Directory
        providers
        open={open}
        related={related}
        onRemoved={(name) => {
          if (provider === name) select("")
        }}
      />
      <div ref={target} className="scroll-mt-5">
        <Directory key={selection} open={open} filter={provider} onFilter={select} access={access} />
      </div>
      {dialog?.kind === "model" && (
        <ModelEditor row={dialog.row} provider={dialog.provider} onClose={close} onSaved={close} />
      )}
      {dialog?.kind === "test" && <ModelTest row={dialog.row} onClose={close} />}
      {dialog?.kind === "provider" && <ProviderEditor row={dialog.row} onClose={close} onSaved={saved} />}
      {dialog?.kind === "import" && <ImportModels row={dialog.row} onClose={close} />}
    </div>
  )
}

function Directory({ providers, open, related, onRemoved, access, filter, onFilter }) {
  const { s, space, act, confirm, busy } = useConsole()
  const [query, search] = useState("")
  const [mode, setMode] = useState("")
  const type = providers ? "供应商" : "模型"
  const rows = providers ? s.providers : s.catalog
  const byName = new Map(s.providers.map((p) => [p.name, p]))
  const granted = new Set(s.models.filter((m) => m.granted).map((m) => m.name))
  const list = rows.filter((x) => {
    if (filter && x.provider !== filter) return false
    const text = providers ? [x.name, x.url, x.slot] : [x.name, x.remote, x.provider]
    if (!matches(text.join(" "), query)) return false
    if (mode === "未配置") return !x.configured
    if (mode === "未授权") return !x.grantCount
    return !mode || mode === enabled(x)
  })
  function reset() {
    search("")
    setMode("")
    onFilter?.("")
  }
  function edit(row) {
    open({ kind: providers ? "provider" : "model", row, provider: filter })
  }
  async function change(row, remove) {
    const count = providers ? row.modelCount : row.grantCount
    if (providers && remove && count) {
      if (
        await confirm({
          title: "请先处理关联模型",
          body: "「" + row.name + "」仍关联 " + count + " 个模型。请先在模型目录中更换这些模型的供应商，或将模型删除。",
          confirm: "查看关联模型",
        })
      )
        related(row.name)
      return
    }
    const verb = remove ? "删除" : row.enabled ? "停用" : "启用"
    const impact = providers
      ? remove
        ? "连接配置删除后无法恢复。服务器上的环境变量将保留。"
        : "此操作会影响 " +
          count +
          " 个关联模型。" +
          (row.enabled ? "停用后无法通过此供应商发起新调用。" : "已启用且已授权的模型将恢复使用此连接。")
      : remove
        ? "删除会一并撤销 " + count + " 个工作区的授权，无法撤销。有请求正在处理时暂不能删除。"
        : "此模型已授权 " +
          count +
          " 个工作区。" +
          (row.enabled ? "停用后无法发起新调用，已有授权将保留。" : "已授权工作区可在供应商启用后调用。")
    if (
      !(await confirm({
        title: verb + type,
        body: "确定" + verb + "「" + row.name + "」吗？" + impact,
        confirm: verb,
        danger: remove || !!row.enabled,
      }))
    )
      return
    const params = remove ? { name: row.name } : { name: row.name, enabled: verb }
    if (remove && !providers) params.grantCount = String(count)
    const result = await act(remove ? "删除" + type : type + "状态", params, type + "已" + verb)
    if (result && remove && providers) onRemoved(row.name)
  }
  return (
    <Panel
      title={providers ? "供应商连接" : "模型目录"}
      description={
        providers
          ? "接入 OpenAI 兼容服务，测试连接后可按需导入模型。"
          : "客户端使用模型别名调用。模型能力、路由和单价变更会影响所有已授权的工作区。"
      }
      actions={
        <>
          {access}
          <Button disabled={busy || (!providers && !s.providers.length)} onClick={() => edit()}>
            <Plus size={16} />
            {providers ? "新增供应商" : "手动录入模型"}
          </Button>
        </>
      }
    >
      {!!rows.length && (
        <div className="flex flex-wrap items-center gap-2 px-5 pb-4">
          <Search
            value={query}
            onChange={search}
            className="w-full sm:max-w-xs"
            placeholder={providers ? "搜索供应商名称、基础地址或代号" : "搜索模型别名或上游 ID"}
          />
          {!providers && (
            <select
              className="w-auto max-w-full sm:max-w-48"
              aria-label="筛选供应商"
              value={filter}
              onChange={(e) => onFilter(e.target.value)}
            >
              <option value="">全部供应商</option>
              {s.providers.map((p) => (
                <option key={p.name}>{p.name}</option>
              ))}
            </select>
          )}
          <select className="w-auto" aria-label={type + "状态"} value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="">全部状态</option>
            <option>启用</option>
            <option>停用</option>
            <option>{providers ? "未配置" : "未授权"}</option>
          </select>
          <span className="ml-auto text-xs text-slate-500" role="status">
            {num(list.length)} / {num(rows.length)} {providers ? "家" : "个模型"}
          </span>
        </div>
      )}
      {list.length ? (
        <div className="overflow-x-auto">
          <table className="max-sm:block max-sm:min-w-0!">
            <thead className="max-sm:sr-only">
              <tr>
                {providers ? (
                  <>
                    <th>供应商</th>
                    <th>API 基础地址</th>
                    <th>关联模型</th>
                  </>
                ) : (
                  <>
                    <th>模型别名 / 上游 ID</th>
                    <th>供应商</th>
                    <th>点数 / 次</th>
                    <th>授权工作区</th>
                  </>
                )}
                <th>状态</th>
                <th className="text-right">操作</th>
              </tr>
            </thead>
            <tbody className="max-sm:block">
              {list.map((row) => {
                const p = providers ? row : byName.get(row.provider)
                return (
                  <tr
                    key={row.name}
                    className="max-sm:grid max-sm:grid-cols-2 max-sm:gap-2.5 max-sm:border-t max-sm:border-slate-100 max-sm:p-4 max-sm:[&>td]:border-none max-sm:[&>td]:p-0! max-sm:[&>td]:first:col-span-2 max-sm:[&>td]:last:col-span-2"
                  >
                    {providers ? (
                      <>
                        <td>
                          <div className="flex items-center gap-3">
                            <span className="hidden rounded-lg bg-accent-soft p-2 text-accent-text xl:block">
                              <Server size={17} />
                            </span>
                            <div>
                              <div className="font-semibold text-slate-800 max-sm:text-sm">{row.name}</div>
                              <div className="mt-1 text-xs text-slate-500">{storage(row)}</div>
                            </div>
                          </div>
                        </td>
                        <td className="max-w-sm max-sm:col-span-2 max-sm:max-w-none">
                          <span className="text-slate-500 sm:hidden">基础地址　</span>
                          <code>{row.url || "地址未配置"}</code>
                          <div className="mt-1 text-xs text-slate-500">
                            <span className="sm:hidden">鉴权方式　</span>
                            {authLabel(row)}
                          </div>
                        </td>
                        <td>
                          <span className="text-slate-500 sm:hidden">关联模型　</span>
                          {row.modelCount ? (
                            <Button
                              size="sm"
                              variant="link"
                              aria-label={"查看关联模型 " + row.name}
                              onClick={() => related(row.name)}
                            >
                              {num(row.modelCount)} 个<ArrowRight size={13} />
                            </Button>
                          ) : (
                            "0 个"
                          )}
                        </td>
                      </>
                    ) : (
                      <>
                        <td className="max-w-sm max-sm:max-w-none">
                          <code className="font-semibold text-slate-800 max-sm:text-sm">{row.name}</code>
                          <div className="mt-1 text-xs text-slate-500">
                            <span className="sm:hidden">上游 ID　</span>
                            {row.remote}
                          </div>
                          <ProfileSummary
                            profile={row.profile}
                            codeMode={row.codeMode}
                            remote={row.remote}
                            manual={row.profileMode === "manual"}
                            source={row.profileSource}
                            pinned={row.profilePinned}
                          />
                        </td>
                        <td>
                          <span className="text-slate-500 sm:hidden">供应商　</span>
                          {row.provider}
                        </td>
                        <td>
                          <span className="text-slate-500 sm:hidden">单价　</span>
                          {num(row.price)}
                          <span className="sm:hidden"> 点 / 次</span>
                        </td>
                        <td>
                          <span className="text-slate-500 sm:hidden">授权工作区　</span>
                          {num(row.grantCount)} 个
                          <div className="mt-1 text-xs text-slate-500">
                            {space ? (granted.has(row.name) ? "当前已授权" : "当前未授权") : "请先创建工作区"}
                          </div>
                        </td>
                      </>
                    )}
                    <td>
                      <span className="text-slate-500 sm:hidden">状态　</span>
                      <Badge tone={row.enabled ? "green" : "gray"}>{enabled(row)}</Badge>
                      {(!p?.configured || (!providers && !p.enabled)) && (
                        <div className="mt-1 text-xs text-amber-700">{p?.configured ? "供应商停用" : "未配置"}</div>
                      )}
                    </td>
                    <td>
                      <div className="flex flex-wrap justify-end gap-0.5 max-sm:justify-between max-sm:[&>button]:min-h-9">
                        {providers && (
                          <Button
                            size="sm"
                            variant="link"
                            disabled={busy || !row.configured}
                            onClick={() => open({ kind: "import", row })}
                          >
                            <Download size={14} />
                            导入模型
                          </Button>
                        )}
                        {!providers && (
                          <Button
                            size="sm"
                            variant="link"
                            disabled={busy || !row.enabled || !p?.enabled || !p.configured}
                            onClick={() => open({ kind: "test", row })}
                          >
                            能力测试
                          </Button>
                        )}
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => edit(row)}>
                          编辑
                        </Button>
                        <Button size="sm" variant="ghost" disabled={busy} onClick={() => change(row, false)}>
                          {row.enabled ? "停用" : "启用"}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          className="text-red-600 hover:bg-red-50"
                          disabled={busy}
                          onClick={() => change(row, true)}
                        >
                          删除
                        </Button>
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      ) : rows.length ? (
        <Empty
          title={"没有匹配的" + type}
          action={
            <Button variant="secondary" onClick={reset}>
              清除筛选
            </Button>
          }
        />
      ) : (
        <Empty
          title={"还没有" + type}
          description={
            providers
              ? "添加第一个供应商，配置 API 基础地址和鉴权方式。"
              : s.providers.length
                ? "在供应商列表中选择「导入模型」，或手动录入上游模型 ID。"
                : "请先新增供应商。"
          }
        />
      )}
    </Panel>
  )
}

function useDiscovery() {
  const { call } = useConsole()
  const request = useRef()
  const [result, setResult] = useState(null)
  useEffect(() => () => request.current?.abort(), [])
  function reset() {
    request.current?.abort()
    setResult(null)
  }
  async function discover(params) {
    reset()
    const controller = new AbortController()
    request.current = controller
    setResult({ loading: true })
    try {
      const data = await call("拉取模型", params, controller.signal)
      if (!controller.signal.aborted) setResult(data)
    } catch (error) {
      if (!controller.signal.aborted) setResult({ error: error.message })
    }
  }
  return { result, discover, reset }
}

function ProbeStatus({ result }) {
  if (!result) return null
  if (result.loading)
    return (
      <div role="status" className="flex items-center gap-2 text-sm text-slate-600">
        <LoaderCircle size={16} className="animate-spin" />
        正在测试连接并获取模型…
      </div>
    )
  if (result.error) return <Notice tone="red">获取模型列表失败。{result.error} 保存连接后也可手动录入模型。</Notice>
  return (
    <Notice tone="green">
      连接成功 · {num(result.latencyMs)} ms · {num(result.models.length)} 个模型
    </Notice>
  )
}

const probeHint = "仅请求 GET /models，不发送付费对话。最多显示 2,000 个模型，连接成功不代表每个模型均可调用。"

function ProviderEditor({ row, onClose, onSaved }) {
  const { s, act, confirm, busy } = useConsole()
  const [mode, setMode] = useState(row && !row.managed ? "环境变量" : "平台托管")
  const [name, setName] = useState(row?.name || "")
  const [url, setURL] = useState(row?.url || "")
  const [auth, setAuth] = useState(row?.auth || "bearer")
  const [key, setKey] = useState("")
  const [slot, setSlot] = useState(row?.slot || "")
  const [query, search] = useState("")
  const dirty = useRef(false)
  const address = useRef(null)
  const secret = useRef(null)
  const { result, discover, reset } = useDiscovery()
  const environment = mode === "环境变量"
  const same = row?.configured && normalized(url) === normalized(row.url) && auth === row.auth
  const duplicate = !row && s.providers.some((p) => p.name === name.trim())
  const anonymous = auth === "none"
  const parameters = { url: url.trim(), auth, ...(!anonymous && { key }) }
  const original = environment ? row?.configured && slot === row.slot : same && !key
  const hint = !same
    ? row
      ? "更换地址或改用密钥鉴权时，请重新输入密钥。"
      : "密钥由平台托管，保存后不再显示。"
    : row.managed
      ? "留空保留原密钥。更换地址时须重新输入。"
      : "留空沿用环境变量。输入密钥后将切换为平台托管。"

  function clear() {
    reset()
    search("")
  }
  function test() {
    if (!environment && (!address.current.reportValidity() || (secret.current && !secret.current.reportValidity())))
      return
    discover(original ? { name: row.name, auth: row.auth } : { name: "", ...parameters })
  }
  async function close() {
    if (busy) return
    if (
      dirty.current &&
      !(await confirm({ title: "放弃修改", body: "未保存的供应商配置将被清空。", confirm: "放弃", danger: true }))
    )
      return
    onClose()
  }
  async function save(event) {
    event.preventDefault()
    if (busy || duplicate) return
    const enabled = event.currentTarget.elements.enabled.value
    const changeAuth = row && !environment && anonymous && row.auth !== "none"
    const warning = changeAuth
      ? "保存后将停止向此供应商发送密钥。恢复密钥鉴权时须重新填写。"
      : row && !row.managed && !environment && !original
        ? "连接将改由平台托管，后续不会读取服务器环境变量。"
        : ""
    if (
      row &&
      !(await confirm({
        title: "保存供应商",
        body: "「" + row.name + "」的新配置将应用到 " + row.modelCount + " 个关联模型。" + warning,
        confirm: "保存",
      }))
    )
      return
    const saved = await act(
      "保存供应商",
      {
        name: name.trim(),
        enabled,
        editing: row ? "1" : "0",
        ...(environment ? { slot } : parameters),
      },
      "供应商已保存，可导入或手动录入模型",
    )
    if (saved) onSaved(saved.updated?.providers?.find((p) => p.name === name.trim()))
  }

  return (
    <Modal title={row ? "编辑供应商" : "新增供应商"} onClose={close} wide>
      <form
        autoComplete="off"
        onSubmit={save}
        onChange={() => {
          dirty.current = true
        }}
      >
        <fieldset disabled={busy} className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-3">
            <Field label="供应商名称" className="sm:col-span-2">
              <input
                name="name"
                value={name}
                readOnly={!!row}
                required
                pattern=".*\S.*"
                maxLength={100}
                placeholder="例如 研发模型服务"
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <StateSelect row={row} />
          </div>
          {duplicate && <Notice tone="red">名称已存在，请从供应商列表中选择编辑。</Notice>}
          {!row?.managed && (
            <Tabs
              items={["平台托管", "环境变量"]}
              value={mode}
              onChange={(next) => {
                if (mode === next) return
                setMode(next)
                setKey("")
                clear()
              }}
            />
          )}
          {environment ? (
            <Field
              label="环境变量代号"
              hint="由服务器提供 Bearer 密钥。请预先设置 UPSTREAM_DEV_URL 和 UPSTREAM_DEV_KEY，将 DEV 换成实际代号。修改代号后请先保存，再测试连接。"
            >
              <input
                name="slot"
                placeholder="DEV"
                required
                maxLength={40}
                pattern="[A-Z0-9_]{1,40}"
                title="1 至 40 位大写字母、数字或下划线"
                value={slot}
                onChange={(e) => {
                  clear()
                  setSlot(e.target.value)
                }}
              />
            </Field>
          ) : (
            <>
              <Field
                label="API 基础地址"
                hint="填写 OpenAI 兼容地址，保留 /v1 等路径，去掉末尾的 /models 或 /chat/completions。公网须用 HTTPS。HTTP 仅限本机或部署管理员已批准的内网 IPv4 地址，端口和路径须一致。"
              >
                <input
                  ref={address}
                  type="url"
                  name="url"
                  value={url}
                  required
                  maxLength={2048}
                  placeholder="https://api.example.com/v1"
                  spellCheck={false}
                  onChange={(e) => {
                    clear()
                    setKey("")
                    setURL(e.target.value)
                  }}
                />
              </Field>
              <div className="grid items-start gap-4 sm:grid-cols-3">
                <Field label="鉴权方式">
                  <select
                    name="auth"
                    value={auth}
                    onChange={(e) => {
                      clear()
                      setKey("")
                      setAuth(e.target.value)
                    }}
                  >
                    <option value="bearer">API 密钥（Bearer）</option>
                    <option value="none">无鉴权</option>
                  </select>
                </Field>
                {anonymous ? (
                  <Notice tone="amber" className="sm:col-span-2">
                    请求不会发送 Authorization 头。仅在上游允许匿名访问时使用。
                  </Notice>
                ) : (
                  <Field label="API 密钥" className="sm:col-span-2" hint={hint + " 填写 empty 会发送 Bearer empty。"}>
                    <input
                      ref={secret}
                      type="password"
                      name="key"
                      required={!same}
                      maxLength={4096}
                      autoComplete="new-password"
                      placeholder={same ? "留空保留原密钥" : "只需填写密钥，不含 Bearer 前缀"}
                      value={key}
                      spellCheck={false}
                      onChange={(e) => {
                        clear()
                        setKey(e.target.value)
                      }}
                    />
                  </Field>
                )}
              </div>
            </>
          )}
          {(!environment || original) && (
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="secondary" onClick={test} disabled={result?.loading}>
                <Cable size={16} />
                测试连接
              </Button>
              <p className="min-w-48 flex-1 text-xs leading-relaxed text-slate-500">{probeHint}</p>
            </div>
          )}
          <ProbeStatus result={result} />
          {!!result?.models?.length && (
            <div className="space-y-2">
              <Search value={query} onChange={search} placeholder="按模型 ID 筛选预览，保存后可导入" />
              <div className="max-h-36 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs">
                {result.models
                  .filter((id) => matches(id, query))
                  .map((id) => (
                    <div key={id} className="py-1 font-mono wrap-anywhere">
                      {id}
                    </div>
                  ))}
                {!result.models.some((id) => matches(id, query)) && <p>没有匹配的模型</p>}
              </div>
            </div>
          )}
        </fieldset>
        <div className="modal-actions">
          <Button variant="secondary" disabled={busy} onClick={close}>
            取消
          </Button>
          <Button type="submit" disabled={busy || duplicate}>
            {environment ? "保存代号" : "保存供应商"}
          </Button>
        </div>
      </form>
    </Modal>
  )
}

function ImportModels({ row, onClose }) {
  const { s, act, confirm, busy, toast } = useConsole()
  const { result, discover } = useDiscovery()
  const [query, search] = useState("")
  const [selection, setSelection] = useState([])
  const [review, setReview] = useState(false)
  const [editing, setEditing] = useState(null)
  const lookup = useProfiles(row.name, review ? selection.map((x) => x.remote) : [])
  const [single, setSingle] = useState(null)
  const [price, setPrice] = useState("1")
  const count = selection.length
  const previews = lookup.matches?.map((match, index) => resolve(selection[index].draft, match))
  const ready = previews?.every(Boolean)
  const selected = new Set(selection.map((x) => x.remote))
  const known = new Set(s.catalog.map((x) => x.name))
  const published = new Set(s.catalog.filter((m) => m.provider === row.name).map((m) => m.remote))
  const visible = (result?.models || []).filter((id) => matches(id, query))
  const available = visible.filter((id) => !published.has(id) && !selected.has(id))
  const aliases = new Set(known)
  const conflicts = new Set()
  for (const item of selection) {
    if (aliases.has(item.name)) conflicts.add(item.name)
    aliases.add(item.name)
  }

  function load() {
    discover({ name: row.name, auth: row.auth })
  }
  useEffect(() => {
    load()
  }, [])
  async function discard(action) {
    if (busy) return
    if (
      count &&
      !(await confirm({
        title: action,
        body: "已选的 " + count + " 个模型，以及编辑过的别名、单价和能力将被清空。",
        confirm: action,
        danger: true,
      }))
    )
      return
    setSelection([])
    if (action === "关闭") onClose()
    if (action === "刷新列表") load()
  }
  function add(ids) {
    if (ids.length + count > 100) toast("已达到 100 个上限，其他模型可分批导入。")
    const additions = ids.slice(0, 100 - count).map((remote) => {
      const name = aliasFor(remote, aliases)
      aliases.add(name)
      return { remote, name, price: "1" }
    })
    setSelection([...selection, ...additions])
  }
  function remove(id) {
    setSelection(selection.filter((item) => item.remote !== id))
    if (count === 1) setReview(false)
  }
  function edit(item, data) {
    setSelection(selection.map((x) => (x === item ? { ...x, ...data } : x)))
  }
  async function save(event) {
    event.preventDefault()
    if (busy || !count || conflicts.size || !ready) return
    if (
      !(await confirm({
        title: "批量导入模型",
        body:
          "向「" +
          row.name +
          "」导入 " +
          count +
          " 个启用的模型。" +
          (row.enabled ? "" : "供应商目前处于停用状态。") +
          "导入后需单独授权工作区。",
        confirm: "导入",
      }))
    )
      return
    const models = selection.map(({ remote, name, price, draft }, index) => ({
      remote,
      name,
      price: String(Number(price)),
      ...profileData(draft, lookup.matches[index]),
    }))
    const saved = await act(
      "批量导入模型",
      { provider: row.name, models },
      "已导入 " + count + " 个模型，请在「模型访问」中授权",
    )
    if (saved) onClose()
  }
  if (single !== null)
    return <ModelEditor provider={row.name} remote={single} onClose={() => setSingle(null)} onSaved={onClose} />
  if (review)
    return (
      <Modal
        title={"确认导入 · " + row.name}
        wide
        onClose={() => discard("关闭")}
        description="别名已自动生成，默认每次 1 点，可逐条修改。若任一条失败，整批均不会写入目录。"
      >
        <form
          className="mb-4 flex flex-wrap items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault()
            setSelection(selection.map((x) => ({ ...x, price: String(Number(price)) })))
          }}
        >
          <Field label="统一单价（点 / 次）">
            <PriceInput value={price} disabled={busy} onChange={(e) => setPrice(e.target.value)} />
          </Field>
          <Button variant="secondary" type="submit" disabled={busy}>
            应用到全部
          </Button>
        </form>
        <div className="mb-3 text-[13px] text-slate-600">
          <MatchStatus lookup={lookup} />
          {previews && (
            <span role="status">
              模型库匹配 {previews.filter((x) => x?.source).length} 个 · 使用默认值{" "}
              {previews.filter((x, i) => x && !x.source && !selection[i].draft?.manual).length} 个 · 手动设置{" "}
              {selection.filter((x) => x.draft?.manual).length} 个
            </span>
          )}
        </div>
        <form onSubmit={save}>
          <div className="max-h-[44dvh] overflow-auto rounded-lg border border-slate-200">
            <table className="max-sm:block max-sm:min-w-0!">
              <thead className="sticky top-0 max-sm:sr-only">
                <tr>
                  <th>上游模型 ID / 能力来源</th>
                  <th>模型别名</th>
                  <th>点数 / 次</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody className="max-sm:block">
                {selection.map((x, index) => (
                  <tr
                    key={x.remote}
                    className="max-sm:grid max-sm:grid-cols-[3fr_2fr] max-sm:gap-2 max-sm:border-b max-sm:border-slate-100 max-sm:p-3 max-sm:[&>td]:border-none max-sm:[&>td]:p-0!"
                  >
                    <td>
                      <span className="text-slate-500 sm:hidden">上游 ID　</span>
                      <code>{x.remote}</code>
                      <BatchPreview draft={x.draft} remote={x.remote} match={lookup.matches?.[index]} />
                    </td>
                    <td className="sm:min-w-44 max-sm:row-start-2 max-sm:min-w-0">
                      <span className="mb-1 block text-xs text-slate-500 sm:hidden">模型别名</span>
                      <AliasInput
                        aria-label={x.remote + " 模型别名"}
                        value={x.name}
                        disabled={busy}
                        aria-invalid={conflicts.has(x.name)}
                        className="aria-invalid:border-red-500"
                        onChange={(e) => edit(x, { name: e.target.value })}
                      />
                    </td>
                    <td className="sm:min-w-32 max-sm:row-start-2 max-sm:min-w-0">
                      <span className="mb-1 block text-xs text-slate-500 sm:hidden">点数 / 次</span>
                      <PriceInput
                        aria-label={x.remote + " 单价"}
                        value={x.price}
                        disabled={busy}
                        onChange={(e) => edit(x, { price: e.target.value })}
                      />
                    </td>
                    <td className="max-sm:col-start-2 max-sm:row-start-1 max-sm:text-right">
                      <Button
                        size="sm"
                        variant="link"
                        aria-label={"调整能力 " + x.remote}
                        disabled={busy || !lookup.matches}
                        onClick={() => setEditing(index)}
                      >
                        调整能力
                      </Button>
                      <Button size="sm" variant="ghost" disabled={busy} onClick={() => remove(x.remote)}>
                        移除
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {!!conflicts.size && (
            <Notice className="mt-3" tone="red">
              标出的别名与目录或本批其他模型重复，请修改后再导入。
            </Notice>
          )}
          <div className="modal-actions">
            <Button disabled={busy} variant="secondary" onClick={() => setReview(false)}>
              返回选择
            </Button>
            <Button disabled={busy || !!conflicts.size || !ready} type="submit">
              确认导入 {count} 个模型
            </Button>
          </div>
        </form>
        {editing !== null && (
          <BatchSettings
            item={selection[editing]}
            match={lookup.matches[editing]}
            onClose={() => setEditing(null)}
            onApply={(draft) => {
              edit(selection[editing], { draft })
              setEditing(null)
            }}
          />
        )}
      </Modal>
    )
  return (
    <Modal title={"导入模型 · " + row.name} wide description={probeHint} onClose={() => discard("关闭")}>
      <div className="space-y-4">
        <ProbeStatus result={result} />
        <div className="flex flex-wrap items-center gap-2">
          <Search
            className="min-w-44 flex-1"
            value={query}
            onChange={search}
            placeholder="按模型 ID 筛选"
            disabled={!result?.models?.length}
          />
          <Button variant="secondary" disabled={result?.loading} onClick={() => discard("刷新列表")}>
            <RefreshCw size={15} />
            刷新列表
          </Button>
          <Button variant="secondary" onClick={() => setSingle("")} disabled={!!count}>
            <Plus size={15} />
            手动录入模型
          </Button>
        </div>
        {result?.models &&
          (visible.length ? (
            <div
              className="max-h-[42dvh] divide-y divide-slate-100 overflow-auto rounded-lg border border-slate-200"
              aria-label="上游模型列表"
            >
              {visible.map((id) => (
                <div key={id} className="flex items-center justify-between gap-3 px-3 py-2 hover:bg-slate-50">
                  <label className="flex min-w-0 flex-1 items-center gap-3">
                    <input
                      type="checkbox"
                      aria-label={"批量选择 " + id}
                      checked={selected.has(id)}
                      value={id}
                      disabled={published.has(id) || (count >= 100 && !selected.has(id))}
                      onChange={(e) => (e.target.checked ? add([id]) : remove(id))}
                    />
                    <code className="text-[13px]">{id}</code>
                  </label>
                  {published.has(id) ? (
                    <Badge>已入目录</Badge>
                  ) : (
                    !count && (
                      <Button size="sm" variant="link" onClick={() => setSingle(id)}>
                        选择
                      </Button>
                    )
                  )}
                </div>
              ))}
            </div>
          ) : (
            <Empty title={query ? "没有匹配的模型" : "上游未返回模型，可手动录入"} />
          ))}
      </div>
      <div className="modal-actions">
        <span className="mr-auto text-sm text-slate-600" role="status">
          已选 {count} / 100
        </span>
        <Button variant="ghost" disabled={!count} onClick={() => discard("清空")}>
          清空
        </Button>
        <Button variant="secondary" disabled={!available.length || count >= 100} onClick={() => add(available)}>
          选中筛选结果
        </Button>
        <Button disabled={!count} onClick={() => setReview(true)}>
          批量导入
          <ArrowRight size={15} />
        </Button>
      </div>
    </Modal>
  )
}
