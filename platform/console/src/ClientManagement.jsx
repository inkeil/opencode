import { useEffect, useRef, useState } from "react"
import { Monitor, RefreshCw, RotateCcw, Upload } from "lucide-react"
import { BrandIcon, foreground, useBrand } from "./Brand"
import { useConsole } from "./context"
import { Badge, Button, CopyValue, Empty, Field, Notice, Panel, Tabs, date } from "./ui"

const sections = ["品牌设置", "远程策略", "版本发布"]
const switches = [
  ["checkUpdates", "自动检查更新", "关闭后停止向所有客户端分发更新，已安装的版本不受影响。"],
  ["showTemplates", "任务模板", "允许在空白输入框上方显示代码和办公任务。"],
  ["showQuickStart", "新对话快捷操作", "允许显示打开文件夹、最近对话和快捷键入口。"],
  ["colorIcons", "彩色图标", "允许使用彩色项目与任务图标。"],
]

async function readLogo(file) {
  if (file.type !== "image/png" || file.size > 128 * 1024 || file.size < 24)
    throw Error("请选择 128 KiB 以内的 PNG 图片")
  const bytes = new DataView(await file.slice(0, 24).arrayBuffer())
  if (bytes.getUint32(0) !== 0x89504e47 || bytes.getUint32(4) !== 0x0d0a1a0a || bytes.getUint32(12) !== 0x49484452)
    throw Error("请使用有效的 PNG 图片")
  if (Math.max(bytes.getUint32(16), bytes.getUint32(20)) > 1024) throw Error("图片的宽度和高度都不能超过 1024 像素")
  const url = await new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(Error("无法读取图片，请重新选择"))
    reader.readAsDataURL(file)
  })
  const bitmap = await createImageBitmap(file).catch(() => {
    throw Error("无法解码图片，请重新导出 PNG")
  })
  return { url, bitmap }
}

function BrandEditor({ brand, logo, change, selectLogo, resetLogo, busy }) {
  const file = useRef(null)
  const accent = /^#[0-9a-f]{6}$/i.test(brand.accent) ? brand.accent : "#335cff"
  return (
    <Panel title="平台品牌" description="登录、桌面授权和控制台使用同一品牌。更改展示名称不会移动账号和历史记录。">
      <div className="grid items-start gap-6 border-t border-slate-100 p-5 xl:grid-cols-[1fr_320px]">
        <div className="grid min-w-0 gap-4">
          <Field label="应用名称" hint="最多 36 个字符">
            <input value={brand.name} onChange={(e) => change("name", e.target.value)} required maxLength={36} />
          </Field>
          <Field label="副标题" hint="最多 90 个字符">
            <input value={brand.subtitle} onChange={(e) => change("subtitle", e.target.value)} maxLength={90} />
          </Field>
          <div className="flex flex-wrap items-end gap-2">
            <Field label="主题色">
              <input
                className="max-w-44 font-mono"
                value={brand.accent}
                onChange={(e) => change("accent", e.target.value)}
                required
                maxLength={7}
                pattern="#[0-9a-fA-F]{6}"
                placeholder="#335cff"
              />
            </Field>
            <input
              type="color"
              aria-label="选择主题色"
              value={accent}
              className="w-12! cursor-pointer px-1!"
              onChange={(e) => change("accent", e.target.value)}
            />
          </div>
          <div>
            <p className="mb-2 text-[13px] font-medium text-slate-700">品牌图标</p>
            <div className="flex flex-wrap gap-2">
              <input
                ref={file}
                className="hidden"
                type="file"
                accept="image/png"
                aria-label="上传品牌图标"
                disabled={busy}
                onChange={(e) => {
                  const selected = e.target.files[0]
                  e.target.value = ""
                  if (selected) selectLogo(selected)
                }}
              />
              <Button variant="secondary" disabled={busy} onClick={() => file.current.click()}>
                <Upload size={15} /> 选择 PNG
              </Button>
              <Button variant="ghost" disabled={busy || !(logo?.url ?? brand.logoUrl)} onClick={resetLogo}>
                恢复默认图标
              </Button>
            </div>
            <p className="mt-2 text-xs leading-relaxed text-slate-500">
              建议使用方形 PNG，最大 1024 × 1024 像素，文件不超过 128 KiB。
            </p>
          </div>
        </div>
        <div className="min-w-0 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <p className="mb-4 text-xs font-medium text-slate-500">登录品牌预览</p>
          <div className="flex flex-col items-center rounded-lg border border-slate-100 bg-white p-5 text-center">
            {logo?.bitmap ? (
              <canvas
                className="size-14 object-contain"
                aria-label="新图标预览"
                width={logo.bitmap.width}
                height={logo.bitmap.height}
                ref={(c) => {
                  if (c) c.getContext("2d").drawImage(logo.bitmap, 0, 0)
                }}
              />
            ) : (
              <BrandIcon logoUrl={logo?.url ?? brand.logoUrl} className="size-14" />
            )}
            <h3 className="mt-3 max-w-full text-lg font-semibold wrap-anywhere">{brand.name || "应用名称"}</h3>
            <p className="mt-1 max-w-full text-[13px] wrap-anywhere text-slate-500">{brand.subtitle}</p>
            <span
              className="mt-5 w-full rounded-lg py-2 text-[13px] font-medium"
              style={{ backgroundColor: accent, color: foreground(accent) }}
            >
              登录
            </span>
          </div>
        </div>
      </div>
    </Panel>
  )
}

function PolicyEditor({ config, change }) {
  return (
    <Panel
      title="远程策略"
      description="作用于本平台的桌面客户端。关闭功能会隐藏对应入口，重新开放后沿用用户的个人偏好。"
    >
      {switches.map(([key, title, hint]) => (
        <label
          key={key}
          className="flex cursor-pointer items-center justify-between gap-4 border-t border-slate-100 px-5 py-4"
        >
          <span className="grid gap-1">
            <span className="font-medium">{title}</span>
            <span className="text-[13px] text-slate-500">{hint}</span>
          </span>
          <input type="checkbox" checked={config[key]} onChange={(e) => change(key, e.target.checked)} />
        </label>
      ))}
      <Field
        className="border-t border-slate-100 p-5"
        label="平台公告"
        hint="登录前可见，请勿填写内部地址、密钥等敏感信息。清空后停止展示。"
      >
        <input
          value={config.announcement}
          onChange={(e) => change("announcement", e.target.value)}
          maxLength={300}
          placeholder="例如计划维护时间和受影响的功能"
        />
        <span className="text-right text-xs text-slate-500">{config.announcement.length} / 300</span>
      </Field>
    </Panel>
  )
}

function Versions({ snapshot, busy, update }) {
  return (
    <Panel
      title="Windows x64"
      description="每个通道向匹配的客户端提供最高已发布版本。撤回会停止分发，已安装的客户端不会降级。"
      actions={
        <Badge tone={snapshot.signing ? "green" : "amber"}>
          {snapshot.signing ? "已加载验签公钥" : "未加载验签公钥"}
        </Badge>
      }
    >
      <div className="space-y-2 px-5 pb-4 text-[13px] leading-relaxed text-slate-600">
        <p>
          在发布机用 <code>platform/release.ts</code> 签名，将产物导入服务端版本目录后刷新列表。Docker 默认目录为{" "}
          <code>/data/releases</code>，可通过 <code>PLATFORM_RELEASE_DIR</code> 指定其他目录。
        </p>
        <p>
          默认需要手动发布。签名时添加 <code>--publish</code> 可授权服务端自动发布新版本，已撤回的版本仍需手动重新发布。
        </p>
        {!snapshot.signing && (
          <Notice tone="amber">请先配置与客户端匹配的发布公钥，再发布版本。签名私钥应只保存在发布机。</Notice>
        )}
        {!snapshot.config.checkUpdates && (
          <Notice tone="amber">远程策略已暂停更新分发。重新启用后，客户端才能收到已发布版本。</Notice>
        )}
      </div>
      {!snapshot.releases.length && <Empty title="暂无版本" description="已导入的签名版本将在这里显示。" />}
      {snapshot.releases.map((row) => {
        const live = row.state === "已发布"
        const channel = row.channel === "beta" ? "测试版" : "正式版"
        return (
          <div key={row.channel + ":" + row.version} className="space-y-3 border-t border-slate-100 px-5 py-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <Monitor size={16} className="text-slate-500" />
                  <span className="font-semibold wrap-anywhere">{row.version}</span>
                  <Badge tone={row.channel === "beta" ? "amber" : "gray"}>{channel}</Badge>
                  <Badge tone={live ? "green" : row.state === "已撤回" ? "gray" : "blue"}>{row.state}</Badge>
                </div>
                <div className="mt-1 text-xs text-slate-500">
                  {[row.time && date(row.time), row.size && (row.size / 1048576).toFixed(1) + " MiB"]
                    .filter(Boolean)
                    .join(" · ")}
                </div>
              </div>
              <Button
                size="sm"
                variant={live ? "secondary" : "primary"}
                disabled={busy || (!live && (!snapshot.signing || row.available === false))}
                onClick={() => update(row, channel)}
              >
                {live ? "撤回" : row.state === "已撤回" ? "重新发布" : "发布"}
              </Button>
            </div>
            {row.available === false && <Notice tone="red">签名或安装文件不可用，请检查发布目录和公钥。</Notice>}
            {row.available !== false && row.notes && (
              <p className="text-[13px] leading-relaxed wrap-anywhere whitespace-pre-wrap text-slate-600">
                {row.notes}
              </p>
            )}
            <details>
              <summary className="text-xs text-slate-500">安装包 SHA-256</summary>
              <div className="mt-2">
                <CopyValue value={row.sha256} />
              </div>
            </details>
          </div>
        )
      })}
    </Panel>
  )
}

export default function ClientManagement() {
  const { s, call, confirm, toast, busy } = useConsole()
  const { apply } = useBrand()
  const [section, setSection] = useState(sections[0])
  const [snapshot, setSnapshot] = useState(null)
  const [brand, setBrand] = useState(null)
  const [config, setConfig] = useState(null)
  const [logo, setLogo] = useState(null)
  const [error, setError] = useState("")
  const [pending, setPending] = useState("")
  const sequence = useRef(0)
  const locked = !!pending || busy
  const dirty =
    !!snapshot &&
    (!!logo ||
      ["name", "subtitle", "accent"].some((k) => brand[k] !== snapshot.brand[k]) ||
      Object.keys(config).some((k) => config[k] !== snapshot.config[k]))

  function restore(data) {
    setBrand(data.brand)
    setConfig(data.config)
    setLogo(null)
    setError("")
  }
  async function load() {
    const id = ++sequence.current
    setError("")
    setPending("正在读取客户端管理信息")
    try {
      const data = await call("客户端管理")
      if (id !== sequence.current) return
      setSnapshot(data)
      restore(data)
      apply(data)
    } catch (err) {
      if (id === sequence.current) setError(err.message)
    } finally {
      if (id === sequence.current) setPending("")
    }
  }
  useEffect(() => {
    if (!dirty && !pending) load()
  }, [s])
  useEffect(() => () => logo?.bitmap?.close(), [logo])

  async function selectLogo(file) {
    setPending("正在读取图标")
    setError("")
    try {
      setLogo(await readLogo(file))
    } catch (err) {
      setError(err.message)
    } finally {
      setPending("")
    }
  }
  async function refresh() {
    if (
      dirty &&
      !(await confirm({
        title: "重新加载",
        body: "未保存的品牌和策略修改将丢失。",
        confirm: "放弃修改并刷新",
        danger: true,
      }))
    )
      return
    await load()
  }
  async function write(action, data, message) {
    setPending("正在" + action)
    setError("")
    try {
      await call(action, data)
      toast(message)
      await load()
    } catch (err) {
      setError(err.message)
    } finally {
      setPending("")
    }
  }
  async function save(e) {
    e.preventDefault()
    if (locked || !dirty) return
    if (!brand.name.trim() || !/^#[a-f0-9]{6}$/i.test(brand.accent)) {
      setSection(sections[0])
      setError("请检查品牌名称和六位十六进制主题色")
      return
    }
    if (
      !(await confirm({
        title: "保存客户端配置",
        body:
          (logo?.url === "" && snapshot.brand.logoUrl ? "保存后将清除当前品牌图标，恢复默认图标。\n" : "") +
          "本次修改将应用于整个平台，包括用户登录前可见的内容。",
        confirm: "确认保存",
      }))
    )
      return
    await write(
      "保存客户端配置",
      {
        revision: snapshot.revision,
        brand: { name: brand.name.trim(), subtitle: brand.subtitle.trim(), accent: brand.accent },
        ...(logo ? { logo: logo.url } : {}),
        config,
      },
      "品牌与策略已保存",
    )
  }
  async function release({ channel, version, sha256, state }, label) {
    const revoke = state === "已发布"
    const verb = revoke ? "撤回" : "发布"
    if (
      !(await confirm({
        title: verb + " " + label + " " + version,
        body: revoke
          ? "停止向用户提供此版本。已安装的客户端不会自动回退。"
          : "确认校验过此安装包？发布后，对应通道的客户端可收到新版本提示。",
        danger: revoke,
        confirm: verb,
      }))
    )
      return
    await write(verb + "客户端版本", { channel, version, sha256 }, "已" + verb + " " + version)
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Tabs items={sections} value={section} onChange={setSection} />
        <Button variant="secondary" disabled={locked} onClick={refresh}>
          <RefreshCw className={pending ? "animate-spin" : ""} size={15} /> 重新加载
        </Button>
      </div>
      {error && <Notice tone="red">{error}</Notice>}
      {!snapshot && pending && (
        <p role="status" className="text-slate-500">
          {pending}
        </p>
      )}
      {snapshot && (
        <form onSubmit={save} className="space-y-4">
          <fieldset disabled={locked} className="min-w-0">
            {section === sections[0] && (
              <BrandEditor
                brand={brand}
                logo={logo}
                busy={locked}
                change={(key, value) => setBrand({ ...brand, [key]: value })}
                selectLogo={selectLogo}
                resetLogo={() => setLogo({ url: "" })}
              />
            )}
            {section === sections[1] && (
              <PolicyEditor config={config} change={(key, value) => setConfig({ ...config, [key]: value })} />
            )}
            {section === sections[2] && <Versions snapshot={snapshot} busy={locked || dirty} update={release} />}
          </fieldset>
          {dirty && section === sections[2] && <Notice tone="amber">请先保存或放弃配置修改，再管理版本。</Notice>}
          {(dirty || section !== sections[2]) && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {dirty && <span className="mr-auto text-[13px] text-amber-800">品牌或策略尚未保存</span>}
              <Button variant="secondary" disabled={locked || !dirty} onClick={() => restore(snapshot)}>
                <RotateCcw size={14} /> 放弃修改
              </Button>
              <Button type="submit" disabled={locked || !dirty}>
                {pending || "保存品牌与策略"}
              </Button>
            </div>
          )}
        </form>
      )}
    </div>
  )
}
