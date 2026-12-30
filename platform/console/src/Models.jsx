import { useState } from "react"
import { ArrowRight, Box, Settings2 } from "lucide-react"
import { useConsole } from "./context"
import { Badge, Button, Empty, Panel, Search, num } from "./ui"

function status(model) {
  if (!model.online) return "供应商停用"
  return model.enabled ? "启用" : "模型停用"
}

export default function Models() {
  const { s, go, act, confirm, busy } = useConsole()
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState("")
  const admin = !!s.user.root
  if (!s.active) return <Empty title="请先选择工作区" />
  const granted = s.models.filter((m) => m.granted)
  const models = admin ? s.models : granted
  const matches = models.filter((m) => {
    if (!m.name.toLowerCase().includes(query.trim().toLowerCase())) return false
    if (filter === "已授权") return !!m.granted
    if (filter === "未授权") return !m.granted
    return !filter || filter === status(m)
  })

  async function change(model) {
    const verb = model.granted ? "取消授权" : "授权"
    const scope = "工作区「" + s.active.name + "」的所有成员"
    const cost =
      s.billingMode === "commercial"
        ? "每次调用消耗 " + num(model.price) + " 点，并计入工作区套餐次数。"
        : "每次调用的估算成本为 " + num(model.price) + " 点，计入工作区和成员月预算。"
    const warning = status(model) === "启用" ? "" : "当前" + status(model) + "，恢复启用后才能调用。"
    const ok = await confirm({
      title: verb + " · " + model.name,
      body: model.granted
        ? scope + "将无法继续通过客户端或 API 调用此模型。其他工作区的授权不受影响。"
        : "向" + scope + "开放此模型。" + cost + warning,
      confirm: verb,
      danger: !!model.granted,
    })
    if (ok) await act(verb, { model: model.name }, model.name + " 已" + verb)
  }

  return (
    <Panel
      title="工作区模型权限"
      description={
        admin
          ? "授权对当前工作区的所有成员生效。调用时使用模型别名。"
          : "这里列出工作区已授权的模型。需要其他模型时，请联系平台管理员。"
      }
      actions={
        admin ? (
          <Button variant="secondary" onClick={() => go("供应商与模型")}>
            <Settings2 size={16} />
            管理模型
          </Button>
        ) : (
          <Button variant="secondary" onClick={() => go("API 密钥")}>
            API 密钥
            <ArrowRight size={15} />
          </Button>
        )
      }
    >
      {!!models.length && (
        <div className="flex flex-wrap items-center gap-2 px-5 pb-4">
          <Search value={query} onChange={setQuery} placeholder="搜索模型别名" className="w-full sm:max-w-xs" />
          <select
            className="w-auto"
            aria-label="筛选模型状态"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          >
            <option value="">全部模型</option>
            {admin && (
              <>
                <option>已授权</option>
                <option>未授权</option>
              </>
            )}
            <option>启用</option>
            <option>供应商停用</option>
            <option>模型停用</option>
          </select>
          <span className="ml-auto text-xs text-slate-500" role="status">
            已授权 {num(granted.length)} 个，其中 {num(granted.filter((m) => m.online && m.enabled).length)} 个已启用
          </span>
        </div>
      )}
      {matches.length ? (
        <div className="overflow-x-auto">
          <table className="max-sm:block max-sm:min-w-0!">
            <thead className="max-sm:sr-only">
              <tr>
                <th>模型别名</th>
                <th>{s.billingMode === "commercial" ? "点数 / 次" : "估算成本（点 / 次）"}</th>
                <th>连接状态</th>
                <th>工作区权限</th>
                {admin && <th className="text-right">操作</th>}
              </tr>
            </thead>
            <tbody className="max-sm:block">
              {matches.map((m) => (
                <tr
                  key={m.name}
                  className="max-sm:grid max-sm:grid-cols-2 max-sm:gap-3 max-sm:border-t max-sm:border-slate-100 max-sm:p-4 max-sm:[&>td]:border-none max-sm:[&>td]:p-0!"
                >
                  <td>
                    <span className="flex items-center gap-2.5 font-medium text-slate-800">
                      <Box size={16} className="shrink-0 text-slate-400" />
                      <code>{m.name}</code>
                    </span>
                  </td>
                  <td className="max-sm:text-right">
                    {num(m.price)}
                    <span className="sm:hidden"> 点 / 次</span>
                  </td>
                  <td>
                    <span className="mb-1 block text-xs text-slate-500 sm:hidden">连接状态</span>
                    <Badge tone={m.online && m.enabled ? "green" : "amber"}>{status(m)}</Badge>
                  </td>
                  <td>
                    <span className="mb-1 block text-xs text-slate-500 sm:hidden">工作区权限</span>
                    <Badge tone={m.granted ? "blue" : "gray"}>{m.granted ? "已授权" : "未授权"}</Badge>
                  </td>
                  {admin && (
                    <td className="text-right max-sm:col-span-2">
                      <Button
                        size="sm"
                        className="max-sm:min-h-9 max-sm:w-full max-sm:border-slate-200"
                        variant={m.granted ? "ghost" : "secondary"}
                        disabled={busy}
                        onClick={() => change(m)}
                      >
                        {m.granted ? "取消授权" : "授权"}
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : models.length ? (
        <Empty
          title="没有匹配的模型"
          action={
            <Button
              variant="secondary"
              onClick={() => {
                setQuery("")
                setFilter("")
              }}
            >
              清除筛选
            </Button>
          }
        />
      ) : (
        <Empty
          title={admin ? "模型目录为空" : "暂未授权模型"}
          description={
            admin ? "请先在「供应商与模型」中添加模型，再为工作区授权。" : "请联系平台管理员为当前工作区授权模型。"
          }
        />
      )}
    </Panel>
  )
}
