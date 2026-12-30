import { useEffect, useRef, useState } from "react"
import {
  ArrowRight,
  Box,
  ChevronDown,
  Download,
  FileJson,
  LoaderCircle,
  Monitor,
  Package,
  RefreshCw,
} from "lucide-react"
import { BrandIcon } from "./Brand"
import { useConsole } from "./context"
import { Badge, Button, CopyValue, Empty, Field, Notice, Panel, date } from "./ui"

const downloads = "/api/experimental/console/builds/"
const channels = { stable: "正式版", beta: "测试版" }
const tones = { 排队中: "amber", 构建中: "blue", 已完成: "green", 失败: "red", 已取消: "gray" }

function working(row) {
  return row.state === "排队中" || row.state === "构建中"
}

function valid(version) {
  return (
    /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$/.test(version) && version.split(".").every((n) => Number(n) <= 65534)
  )
}

function savePreset(preset) {
  const link = document.createElement("a")
  const blob = new Blob([JSON.stringify(preset, null, 2) + "\n"], { type: "application/json" })
  link.href = URL.createObjectURL(blob)
  link.download = "preset.json"
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 30000)
}

function nodeLabel(id) {
  return id === "legacy" ? "旧版节点" : id.slice(0, 8)
}

function Nodes({ nodes, builds, stale }) {
  if (!nodes?.length) return null
  // Heartbeats change the server's list order. Keep active nodes visible and avoid jumping on refresh.
  const sorted = [...nodes].sort(
    (a, b) => Number(b.online) - Number(a.online) || Number(!!b.jobId) - Number(!!a.jobId) || a.id.localeCompare(b.id),
  )
  return (
    <ul
      aria-label="构建节点"
      className="max-h-44 divide-y divide-slate-200 overflow-y-auto rounded-lg bg-slate-50 px-3"
    >
      {sorted.map((node) => {
        const job = builds.find((row) => row.id === node.jobId)
        const Icon = node.kind === "docker" ? Box : Monitor
        return (
          <li key={node.id} className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1 py-2">
            <div>
              <div className="flex flex-wrap items-center gap-1.5 font-medium text-slate-800">
                <Icon size={15} /> {node.kind === "docker" ? "Docker" : "Windows"}
                <code className="text-xs text-slate-500" title={node.id}>
                  {nodeLabel(node.id)}
                </code>
              </div>
              <div className="mt-0.5 text-xs text-slate-500">最近心跳 {date(node.lastSeen)}</div>
            </div>
            <Badge tone={stale || !node.online ? "gray" : node.jobId ? "blue" : "green"}>
              {stale
                ? "状态未知"
                : !node.online
                  ? "离线"
                  : job
                    ? channels[job.channel] + " " + (job.displayVersion || job.version) + " 构建中"
                    : node.jobId
                      ? "忙碌"
                      : "空闲"}
            </Badge>
          </li>
        )
      })}
    </ul>
  )
}

function BuildLog({ row }) {
  const [open, setOpen] = useState(working(row))
  const list = useRef(null)
  const follow = useRef(true)
  useEffect(() => {
    if (open && follow.current) list.current.scrollTop = list.current.scrollHeight
  }, [open, row.logs.length])
  return (
    <div>
      <button
        className="inline-flex items-center gap-1 py-1 text-[13px] font-medium text-accent-text hover:underline"
        type="button"
        aria-expanded={open}
        aria-controls={"log-" + row.id}
        onClick={() => {
          follow.current = true
          setOpen(!open)
        }}
      >
        <ChevronDown size={15} className={open ? "" : "-rotate-90"} />
        打包日志 <span className="text-xs text-slate-500">{row.logs.length} 条</span>
      </button>
      <ol
        hidden={!open}
        ref={list}
        id={"log-" + row.id}
        aria-label={(row.displayVersion || row.version) + " 打包日志"}
        tabIndex={0}
        className="mt-1 max-h-56 space-y-1.5 overflow-y-auto rounded-lg bg-slate-50 px-3 py-3 text-[13px] leading-5 text-slate-700"
        onScroll={(e) => {
          const el = e.currentTarget
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 12
        }}
      >
        {open &&
          row.logs.map((entry, i) => (
            <li key={i} className="flex items-baseline gap-3">
              <time className="shrink-0 font-mono text-xs text-slate-500" title={date(entry.time)}>
                {new Date(entry.time).toLocaleTimeString("zh-CN", { hour12: false })}
              </time>
              <span
                className={
                  "min-w-0 wrap-anywhere " +
                  (entry.level === "error" ? "text-red-700" : entry.level === "warn" ? "text-amber-800" : "")
                }
              >
                {entry.level === "error" ? "错误 · " : entry.level === "warn" ? "提醒 · " : ""}
                {entry.message}
              </span>
            </li>
          ))}
      </ol>
    </div>
  )
}

function BuildRow({ row, disconnected, stale, disabled, retry, cancel, onVersions }) {
  return (
    <article className="space-y-2 border-t border-slate-100 px-5 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="grid min-w-0 gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold wrap-anywhere">
              {row.name} {row.displayVersion || row.version}
            </span>
            {row.displayVersion && row.displayVersion !== row.version && <Badge>升级号 {row.version}</Badge>}
            <Badge>{channels[row.channel]}</Badge>
            <Badge tone={tones[row.state]}>
              {working(row) && !disconnected && !stale && <LoaderCircle size={13} className="animate-spin" />}{" "}
              {row.state}
            </Badge>
          </div>
          <p className="text-xs text-slate-500">
            {date(row.created)} 提交
            {row.updated > row.created && " · " + date(row.updated) + " 更新"}
            {row.size > 0 && " · " + (row.size / 1048576).toFixed(1) + " MiB"}
            {row.nodeId && <span title={row.nodeId}> · 节点 {nodeLabel(row.nodeId)}</span>}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {working(row) && (
            <Button variant="secondary" disabled={disabled} onClick={() => cancel(row)}>
              取消任务
            </Button>
          )}
          {retry && (
            <Button variant="secondary" disabled={disabled} onClick={() => retry(row)}>
              <RefreshCw size={14} /> 重试
            </Button>
          )}
          {row.state === "已完成" && row.available && (
            <>
              <a className="btn btn-secondary" href={downloads + encodeURIComponent(row.id)} download>
                <Download size={15} /> 下载安装包
              </a>
              <Button variant="link" disabled={disabled} onClick={onVersions}>
                查看版本发布 <ArrowRight size={14} />
              </Button>
            </>
          )}
        </div>
      </div>
      <div className="flex items-center justify-between gap-2 text-[13px]" role="status">
        <span className={"wrap-anywhere " + (row.state === "失败" ? "text-red-700" : "text-slate-600")}>
          {stale && working(row) && "上次状态 · "}
          {row.detail}
        </span>
        {row.progress != null && (working(row) || row.logs?.length > 0) && (
          <span className="shrink-0 font-medium text-slate-700">
            {!working(row) && row.state !== "已完成" ? "停止于 " : "总进度 "}
            {row.progress}%
          </span>
        )}
      </div>
      {working(row) && row.progress != null && (
        <progress className="block" value={row.progress} max="100" aria-label={(row.displayVersion || row.version) + " 打包进度"} />
      )}
      {disconnected && <Notice tone="amber">构建节点已离线。正在等待节点重新连接，超时后可重试。</Notice>}
      {row.logs?.length > 0 && <BuildLog row={row} />}
      {row.state === "已完成" && !row.available && (
        <Notice tone="amber">安装包暂不可用，请核对版本目录中的文件和验签公钥。</Notice>
      )}
      {row.sha256 && (
        <details>
          <summary className="text-xs text-slate-500">安装包 SHA-256</summary>
          <div className="mt-2">
            <CopyValue value={row.sha256} />
          </div>
        </details>
      )}
    </article>
  )
}

export default function ClientBuild({
  snapshot,
  active,
  busy,
  initial,
  dirty,
  packaging,
  change,
  saveBar,
  onBrand,
  onVersions,
}) {
  const { call, confirm, toast } = useConsole()
  const [version, setVersion] = useState("2.6.19")
  const [channel, setChannel] = useState("stable")
  const [queue, setQueue] = useState(null)
  const [pending, setPending] = useState("")
  const [error, setError] = useState("")
  const [offline, setOffline] = useState("")
  const [refresh, setRefresh] = useState(0)
  const records = useRef(null)
  const locked = !!pending || busy
  const unsaved = initial || dirty
  const ready = queue?.online && queue.signing && !offline
  const builds = queue?.builds || []
  const reserved = [...builds.filter((row) => working(row) || row.state === "已完成"), ...snapshot.releases]
  const taken = (v, c) => reserved.some((row) => row.channel === c && row.version === v)
  const current = reserved.find((row) => row.channel === channel && row.version === version)
  const latest = reserved
    .filter((row) => row.channel === channel)
    .map((row) => row.version)
    .sort((a, b) => b.localeCompare(a, "en", { numeric: true }))[0]
  const nextVersion = latest?.replace(/\d+$/, (patch) => String(Number(patch) + 1))
  const unavailable = !valid(version) || !!current
  const brand = snapshot.brand

  // Only refresh the job queue. A returning worker must not reset the administrator's form or its revision.
  useEffect(() => {
    if (!active || pending) return
    const controller = new AbortController()
    const signal = controller.signal
    let timer
    async function poll() {
      if (document.hidden) return
      try {
        const next = await call("打包记录", {}, AbortSignal.any([signal, AbortSignal.timeout(15000)]))
        if (signal.aborted) return
        setQueue(next)
        setOffline("")
        timer = setTimeout(poll, next.builds.some(working) ? 2500 : 15000)
      } catch (err) {
        if (signal.aborted) return
        setOffline("打包记录暂未更新。" + err.message)
        timer = setTimeout(poll, 15000)
      }
    }
    function resume() {
      if (!document.hidden) setRefresh((n) => n + 1)
    }
    poll()
    document.addEventListener("visibilitychange", resume)
    return () => {
      clearTimeout(timer)
      controller.abort()
      document.removeEventListener("visibilitychange", resume)
    }
  }, [active, snapshot, pending, refresh])

  useEffect(() => setError(""), [snapshot, version, channel])

  async function run(action, data, success) {
    if (locked) return
    setPending(action)
    setError("")
    try {
      const result = await call(action, data)
      if (action === "导出打包配置") savePreset(result)
      else setQueue(result)
      if (action === "创建打包任务") records.current?.scrollIntoView({ block: "start" })
      toast(success)
    } catch (err) {
      setError(err.message)
    } finally {
      setPending("")
    }
  }

  function build(v, c) {
    return run(
      "创建打包任务",
      { revision: snapshot.revision, version: v, channel: c },
      "已提交打包任务，可在打包记录中查看进度",
    )
  }

  async function retry(row) {
    if (
      await confirm({
        title: "重新打包 " + channels[row.channel] + " " + (row.displayVersion || row.version),
        body: "将使用当前保存的品牌和服务地址重新创建任务。",
        confirm: "重新打包",
      })
    )
      await build(row.version, row.channel)
  }

  async function cancel(row) {
    if (
      await confirm({
        title: "取消打包任务",
        body: "取消 " + channels[row.channel] + " " + (row.displayVersion || row.version) + " 的打包任务？取消后可重新提交。",
        confirm: "取消任务",
        danger: true,
      })
    )
      await run("取消打包任务", { id: row.id }, "打包任务已取消")
  }

  if (!active) return null
  return (
    <div className="space-y-4">
      <Panel
        title="Windows x64 安装包"
        description="在线和离线打包使用相同的品牌、远程策略、服务地址与版本信息。"
        actions={
          <Button variant="secondary" onClick={onBrand}>
            编辑品牌 <ArrowRight size={14} />
          </Button>
        }
      >
        <div className="grid gap-5 border-t border-slate-100 p-5 xl:grid-cols-2">
          <div className="min-w-0 space-y-3">
            <Field label="默认服务地址" hint="填写目标用户能访问的 HTTPS 根地址。地址将随安装包一起分发。">
              <input
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                placeholder="https://portal.example.org"
                value={packaging.origin}
                onChange={(e) => change({ ...packaging, origin: e.target.value })}
              />
            </Field>
            <label className="flex items-center gap-2 text-[13px]">
              <input
                type="checkbox"
                checked={packaging.allowServerChange}
                onChange={(e) => change({ ...packaging, allowServerChange: e.target.checked })}
              />
              允许用户在登录时修改服务地址
            </label>
            {!packaging.allowServerChange && (
              <p className="text-xs leading-relaxed text-slate-500">
                新安装包会固定此地址。要恢复编辑，需重新打包并升级。
              </p>
            )}
            {/^https?:\/\/(127\.0\.0\.1|localhost)([:/]|$)/i.test(packaging.origin.trim()) && (
              <Notice tone="amber">此地址只连接用户自己的电脑。交付给其他电脑前，请改为部署后的服务地址。</Notice>
            )}
          </div>
          <div className="min-w-0 space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="内部升级号">
                <input
                  className="font-mono"
                  value={version}
                  maxLength={17}
                  placeholder="2.6.19"
                  autoComplete="off"
                  onChange={(e) => setVersion(e.target.value.trim())}
                />
              </Field>
              <Field label="发布通道">
                <select value={channel} onChange={(e) => setChannel(e.target.value)}>
                  <option value="stable">正式版</option>
                  <option value="beta">测试版</option>
                </select>
              </Field>
            </div>
            {!valid(version) ? (
              <Notice tone="amber">请使用三段数字，例如 2.6.19。每段在 0 至 65534 之间，不能有多余的前导零。</Notice>
            ) : current && working(current) ? (
              <Notice>
                此版本正在打包。
                <button className="underline" type="button" onClick={() => records.current?.scrollIntoView()}>
                  查看进度和日志
                </button>
              </Notice>
            ) : current?.state === "已完成" && current.available ? (
              <Notice tone="green">安装包已就绪，请在下方「打包记录」中下载。再次打包需递增内部升级号。</Notice>
            ) : current ? (
              <Notice tone="amber">当前通道已使用该升级号。请递增升级号，或查看下方已有的任务。</Notice>
            ) : (
              <p className="text-xs leading-relaxed text-slate-500">
                同一通道的升级号必须递增。升级号 2.6.19 对外显示为 1.0.0，2.6.20 显示为 1.0.1。
              </p>
            )}
            {current && nextVersion && valid(nextVersion) && (
              <Button variant="link" size="sm" disabled={locked} onClick={() => setVersion(nextVersion)}>
                改用 {nextVersion} <ArrowRight size={14} />
              </Button>
            )}
            <div className="flex items-center gap-3 rounded-lg bg-slate-50 px-3 py-2.5">
              <BrandIcon logoUrl={brand.iconUrl || brand.logoUrl} />
              <div className="min-w-0 wrap-anywhere">
                <p className="text-xs text-slate-500">当前已保存品牌</p>
                <p className="mt-0.5 font-medium">{brand.name}</p>
              </div>
            </div>
          </div>
        </div>
        {unsaved && (
          <div className="space-y-3 border-t border-slate-100 px-5 py-4">
            <Notice tone="amber">
              {initial ? "首次打包需先保存配置，生成固定的品牌标识。" : "请先保存或放弃修改，再打包或导出配置。"}
            </Notice>
            {saveBar}
          </div>
        )}
      </Panel>
      {error && <Notice tone="red">{error}</Notice>}
      {offline && <Notice tone="amber">{offline}</Notice>}
      <div className="grid gap-4 xl:grid-cols-2">
        <Panel
          title="在线打包"
          actions={
            <Badge tone={ready ? "green" : "amber"}>
              <Monitor size={14} />
              {offline ? "状态未知" : !queue ? "正在连接" : queue.online ? "构建节点在线" : "构建节点离线"}
            </Badge>
          }
        >
          <div className="space-y-3 px-5 pb-5 text-[13px] leading-relaxed text-slate-600">
            <Nodes nodes={queue?.nodes} builds={builds} stale={!!offline} />
            <p>节点会自动领取任务并签名。安装包通过校验后，可下载测试并前往「版本发布」审批。</p>
            {!offline && queue && (!queue.signing || !queue.online) && (
              <details className="space-y-2 rounded-lg bg-amber-50 px-3 py-2 text-amber-900">
                <summary className="font-medium">如何启用在线打包</summary>
                <p>
                  首次部署会联网准备工具。在源码的 <code>platform/deploy</code> 目录执行对应命令，即可启动网关和 Docker
                  构建节点。
                </p>
                <p>
                  Windows <code>.\prism.cmd builder</code>
                  <br />
                  Linux <code>sh prism.sh builder</code>
                </p>
                <p>
                  单独部署 Windows 节点时，先配置发布公钥和节点令牌，再运行 <code>worker.ps1</code>
                  。私钥只留在构建节点。
                </p>
                <p>
                  详细步骤见 <code>platform/CLIENT_MANAGEMENT.md</code>。
                </p>
              </details>
            )}
            {!offline && queue && !queue.signing && <p className="text-amber-800">服务端尚未加载发布公钥。</p>}
            <Button disabled={locked || unsaved || unavailable || !ready} onClick={() => build(version, channel)}>
              <Package size={16} /> {pending === "创建打包任务" ? "正在提交…" : "一键打包"}
            </Button>
          </div>
        </Panel>
        <Panel title="离线打包">
          <div className="space-y-3 px-5 pb-5 text-[13px] leading-relaxed text-slate-600">
            <p>
              在 Windows 上解压离线工具包，将导出的 <code>preset.json</code> 放到 <code>Build.cmd</code>{" "}
              同级，双击该脚本。完成后在 <code>output</code> 下查看安装包。
            </p>
            {queue && !queue.kit && (
              <p className="text-amber-800">服务端暂无离线工具包。可先导出配置，再向部署人员索取工具包。</p>
            )}
            <details>
              <summary className="font-medium">离线环境与签名要求</summary>
              <p className="mt-2">
                需 Windows x64 及 3 GB 可用空间。工具包未附 PowerShell 时，请预装 64 位 PowerShell
                7.2 或更高版本。
              </p>
              <p className="mt-2">
                双击生成的安装包仅提示更新。要支持自动升级或发布签名版本，请按工具包中的 <code>README.md</code>{" "}
                在受信任的构建机上打包。
              </p>
            </details>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                disabled={locked || unsaved || unavailable}
                onClick={() =>
                  run(
                    "导出打包配置",
                    { revision: snapshot.revision, version, channel },
                    "已导出 preset.json，请妥善保存服务地址等配置",
                  )
                }
              >
                <FileJson size={16} /> 导出打包配置
              </Button>
              {queue?.kit && (
                <a className="btn btn-secondary" href={downloads + "kit"} download>
                  <Download size={15} /> 下载离线工具包
                </a>
              )}
            </div>
          </div>
        </Panel>
      </div>
      <Panel
        ref={records}
        className="scroll-mt-4"
        title="打包记录"
        description="显示最近 50 条任务。进度按构建阶段估算，上传时按已接收的字节更新。关闭页面不影响打包。"
        actions={
          <Button variant="secondary" size="sm" disabled={locked} onClick={() => setRefresh((n) => n + 1)}>
            <RefreshCw size={14} /> 刷新记录
          </Button>
        }
      >
        {!queue && !offline && (
          <p className="px-5 pb-5 text-slate-500" role="status">
            正在读取打包记录…
          </p>
        )}
        {queue && !builds.length && (
          <Empty title="暂无打包记录" description="提交任务后，进度和下载入口会在这里显示。" />
        )}
        <div>
          {builds.map((row) => (
            <BuildRow
              key={row.id}
              row={row}
              stale={!!offline}
              disconnected={
                !offline &&
                row.state === "构建中" &&
                !!row.nodeId &&
                !queue?.nodes?.some((node) => node.id === row.nodeId && node.online)
              }
              disabled={locked}
              cancel={cancel}
              onVersions={onVersions}
              retry={
                ready &&
                !unsaved &&
                !working(row) &&
                row.state !== "已完成" &&
                !taken(row.version, row.channel) &&
                retry
              }
            />
          ))}
        </div>
      </Panel>
    </div>
  )
}
