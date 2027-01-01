import { dirname, join, resolve } from "node:path"
import { lstat, readFile, readdir } from "node:fs/promises"
import { crc32 } from "node:zlib"
import { path } from "./database"
import { fail, hash, log, rows, run, transaction } from "./store"
import { compareVersions, digest, installerName, regular, releaseKey, validRelease, validVersion, type Release } from "./release"

type Actor = { email: string; root: number }
type Input = Record<string, unknown>
type Setting = {
  revision: string
  brand: string
  config: string
  logo: string
  packaging: string | null
  icon: string | null
}
type Published = Pick<Release, "channel" | "version" | "sha256"> & { state: string; time: number }
export const root = resolve(Bun.env.PLATFORM_RELEASE_DIR || join(dirname(path), "releases"))
// Trust is provisioned out of band. Never load the verification key from a release manifest.
const keyfile = Bun.env.PLATFORM_RELEASE_PUBLIC_KEY_FILE || path + ".release.pub"
const defaults = {
  brand: {
    id: "default",
    name: "数智黄淮",
    filePrefix: "SmartHuanghuai",
    subtitle: "黄淮学院智能体工作台",
    accent: "#004E8C",
    vendor: "黄淮学院",
    copyright: "",
  },
  config: {
    announcement: "",
    checkUpdates: true,
    showTemplates: true,
    showQuickStart: true,
    colorIcons: true,
    allowServerChange: true,
  },
}

function field(value: unknown, max: number, empty = false) {
  if (
    typeof value !== "string" ||
    value.length > max ||
    (!empty && !value.trim()) ||
    /[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(value)
  )
    fail(400, "请检查文字内容及长度")
  return value.trim()
}

export function brandPrefix(value: unknown) {
  if (value === "") return ""
  if (typeof value !== "string" || !/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(value))
    fail(400, "文件名前缀最多 32 个字符，须以英文字母开头，只能包含英文字母、数字、短横线和下划线")
  if (/^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])$/i.test(value)) fail(400, "文件名前缀不能使用 Windows 设备名")
  if (/^(?:uninst|uninstall|setup|bun|update|installer|prism-launcher)$/i.test(value))
    fail(400, "文件名前缀与安装或运行组件冲突，请换一个前缀")
  if (
    /^(?:git|github|gitlab|vscode|idea|ssh|env|codex|claude|agents|package|tsconfig|jsconfig|composer|deno|node_modules|settings|config)$/i.test(
      value,
    )
  )
    fail(400, "文件名前缀不能与常用项目文件或保留目录重名")
  return value
}

function image(value: unknown) {
  if (value === "") return ""
  const prefix = "data:image/png;base64,"
  if (typeof value !== "string" || !value.startsWith(prefix) || value.length > 175000)
    fail(400, "请上传不超过 128 KiB 的 PNG 图标")
  const encoded = value.slice(prefix.length)
  const bytes = Buffer.from(encoded, "base64")
  if (
    bytes.length > 131072 ||
    bytes.length < 57 ||
    bytes.toString("base64") !== encoded ||
    bytes.subarray(0, 8).toString("hex") !== "89504e470d0a1a0a"
  )
    fail(400, "PNG 图标格式或大小不符合要求")
  const width = bytes.readUInt32BE(16),
    height = bytes.readUInt32BE(20)
  if (!width || width > 1024 || !height || height > 1024) fail(400, "图标边长须在 1 到 1024 像素之间")
  let pixels = false
  for (let i = 8; i + 12 <= bytes.length; ) {
    const size = bytes.readUInt32BE(i),
      end = i + 8 + size
    const kind = bytes.toString("latin1", i + 4, i + 8)
    if (
      end + 4 > bytes.length ||
      crc32(bytes.subarray(i + 4, end)) !== bytes.readUInt32BE(end) ||
      (i === 8 ? kind !== "IHDR" || size !== 13 : kind === "IHDR") ||
      kind === "acTL"
    )
      break
    if (kind === "IDAT" && size) pixels = true
    if (kind === "IEND") {
      if (size === 0 && end + 4 === bytes.length && pixels) return encoded
      break
    }
    i = end + 4
  }
  fail(400, "请使用完整的静态 PNG 图标")
}

function imageUrl(content: string) {
  return content ? "/api/client/logo/" + hash(content) : ""
}

// Use the same validated PNG for the browser and exported Windows presets.
const defaultLogo = image(
  "data:image/png;base64," + (await readFile(join(import.meta.dir, "web", "huanghuai.png"), "base64")),
)
const campusBrand = { ...defaults.brand, logoUrl: imageUrl(defaultLogo) }

export async function settings(origin = "") {
  const [entry] = await rows<Setting>(
    "select d.revision,d.brand,d.config,d.logo,w.config packaging,w.logo icon from client_settings d left join client_settings w on w.slot='windows' where d.slot='desktop'",
  )
  const stored = JSON.parse(entry?.brand || "{}")
  const brand = { ...defaults.brand }
  if (entry) {
    // A saved brand predating these fields keeps the original executable and publisher defaults.
    brand.filePrefix = ""
    brand.vendor = ""
  }
  for (const key of Object.keys(brand) as (keyof typeof brand)[]) {
    if (typeof stored?.[key] === "string") brand[key] = stored[key]
  }
  const config: typeof defaults.config = { ...defaults.config, ...JSON.parse(entry?.config || "{}") }
  const logo = entry?.logo || (brand.name === defaults.brand.name ? defaultLogo : "")
  const icon = entry?.icon || ""
  const packaging: { origin: string; allowServerChange: boolean } = entry?.packaging
    ? JSON.parse(entry.packaging)
    : { origin, allowServerChange: true }
  return {
    revision: entry?.revision || "initial",
    brand: { ...brand, logoUrl: imageUrl(logo), iconUrl: imageUrl(icon) },
    config: { ...config, allowServerChange: packaging.allowServerChange },
    packaging,
    logo,
    icon,
  }
}

function packageOrigin(value: unknown) {
  const raw = field(value, 256)
  if (!URL.canParse(raw)) fail(400, "请填写有效的服务端地址")
  const url = new URL(raw)
  if (
    url.username ||
    url.password ||
    url.pathname !== "/" ||
    /[\\?#\s]/.test(raw) ||
    !url.hostname ||
    url.port === "0" ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname)))
  )
    fail(400, "服务端须为 HTTPS 根地址，仅本机允许 HTTP")
  return url.origin
}

async function save(input: Input, actor: Actor, origin: string) {
  const prev = await settings(origin)
  if (prev.revision !== input.revision) fail(409, "配置已更新，请刷新后再试")
  const b = input.brand as Input,
    c = input.config as Input
  if (!b || !c || typeof b.accent !== "string" || !/^#[0-9a-f]{6}$/i.test(b.accent)) fail(400, "请检查品牌和主色")
  const brand = {
    id: prev.brand.id === "default" ? crypto.randomUUID() : prev.brand.id,
    name: field(b.name, 36),
    filePrefix: brandPrefix(b.filePrefix === undefined ? prev.brand.filePrefix : b.filePrefix),
    subtitle: field(b.subtitle, 90, true),
    accent: b.accent,
    vendor: field(b.vendor ?? prev.brand.vendor, 64, true),
    copyright: field(b.copyright ?? prev.brand.copyright, 120, true),
  }
  if (/^[.]|[.]$|[\\/:*?"<>|$!]|^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(?:\.|$)/i.test(brand.name))
    fail(400, "品牌名称不能使用 Windows 保留名称、文件名特殊字符、美元符号或感叹号")
  if (/[$!"]/.test(brand.vendor + brand.copyright)) fail(400, "厂商和版权信息中请勿使用美元符号、感叹号和双引号")
  const p = (input.packaging ?? prev.packaging) as Input
  if (typeof p.allowServerChange !== "boolean") fail(400, "请选择是否允许修改服务地址")
  const packaging = { origin: packageOrigin(p.origin), allowServerChange: p.allowServerChange }
  function flag(key: string) {
    const value = c[key]
    if (typeof value !== "boolean") fail(400, "配置开关必须为布尔值")
    return value
  }
  const config = {
    announcement: field(c.announcement, 300, true),
    checkUpdates: flag("checkUpdates"),
    showTemplates: flag("showTemplates"),
    showQuickStart: flag("showQuickStart"),
    colorIcons: flag("colorIcons"),
  }
  const logo = input.logo === undefined ? (prev.logo === defaultLogo ? "" : prev.logo) : image(input.logo)
  const icon = input.icon === undefined ? prev.icon : image(input.icon)
  const values = [crypto.randomUUID(), JSON.stringify(brand), JSON.stringify(config), logo]
  const saved =
    prev.revision === "initial"
      ? await run(
          "insert into client_settings(slot,revision,brand,config,logo) values('desktop',?,?,?,?) on conflict(slot) do nothing",
          ...values,
        )
      : await run(
          "update client_settings set revision=?,brand=?,config=?,logo=? where slot='desktop' and revision=?",
          ...values,
          prev.revision,
        )
  if (!saved.changes) fail(409, "配置已更新，请刷新后再试")
  await run(
    "insert into client_settings(slot,revision,brand,config,logo) values('windows',?,'{}',?,?) on conflict(slot) do update set revision=excluded.revision,config=excluded.config,logo=excluded.logo",
    values[0],
    JSON.stringify(packaging),
    icon,
  )
  await log(0, actor.email, "保存客户端配置", brand.name)
  return { ok: true }
}

export async function trustedKey() {
  try {
    if (Bun.file(keyfile).size > 16384) return
    return releaseKey(await readFile(keyfile, "utf8"))
  } catch {
    return
  }
}

export function asset(item: Pick<Release, "sha256">) {
  return join(root, item.sha256 + ".exe")
}
function name(item: Pick<Release, "channel" | "version">) {
  return item.channel + "-" + item.version + ".json"
}
export async function readManifest(file: string, key: ReturnType<typeof releaseKey>) {
  if (!/^(stable|beta)-[\d.]{5,17}\.json$/.test(file)) return
  try {
    const filename = join(root, file)
    await regular(filename, 16384)
    const data: Release = JSON.parse(await readFile(filename, "utf8"))
    if (!validRelease(data, key) || name(data) !== file || (await regular(asset(data), 1024 ** 3)) !== data.size) return
    if (data.brand && data.brand !== (await settings()).brand.id) return
    return data
  } catch {
    return
  }
}
// Recheck when a file is replaced or modified. Concurrent update checks share the same hash pass.
// The launcher independently verifies every download, including files changed mid-transfer.
const checked = new Map<string, { stamp: string; result: Promise<boolean> }>()
export async function verifiedFile(item: Release) {
  const file = asset(item)
  const info = await lstat(file, { bigint: true }).catch(() => null)
  if (!info?.isFile() || info.nlink !== 1n || info.size !== BigInt(item.size)) return false
  const stamp = [info.dev, info.ino, info.mtimeNs, info.ctimeNs, info.size].join("/")
  const cache = checked.get(item.sha256)
  if (cache?.stamp === stamp) return cache.result
  const result = digest(file)
    .then((value) => value === item.sha256)
    .catch(() => false)
  if (checked.size >= 128) checked.clear()
  checked.set(item.sha256, { stamp, result })
  return result
}

async function registered() {
  return rows<Published>("select channel,version,sha256,state,time from client_releases")
}

async function inventory() {
  const key = await trustedKey()
  const known = new Map((await registered()).map((item) => [name(item), item]))
  const releases = []
  if (key)
    for (const file of await readdir(root).catch(() => [])) {
      const item = await readManifest(file, key)
      if (!item) continue
      const prior = known.get(file)
      if (prior && prior.sha256 !== item.sha256) continue
      known.delete(file)
      releases.push({
        channel: item.channel,
        version: item.version,
        legacy: !!item.brand && item.format !== 3,
        sha256: item.sha256,
        notes: item.notes,
        size: item.size,
        state: prior?.state || "待发布",
        time: prior?.time || 0,
        available: await verifiedFile(item),
      })
    }
  for (const item of known.values()) releases.push({ ...item, size: 0, notes: "签名或安装包不可用", available: false })
  releases.sort((a, b) => Number(!!a.legacy) - Number(!!b.legacy) || compareVersions(b.version, a.version))
  return { releases, signing: !!key }
}

async function publish(item: Release, actor?: Actor) {
  const now = Date.now()
  const sql =
    "insert into client_releases(channel,version,sha256,state,time) values(?,?,?,'已发布',?) on conflict(channel,version) "
  const result = await run(
    sql +
      (actor
        ? "do update set state='已发布',time=excluded.time where client_releases.sha256=excluded.sha256 and client_releases.state='已撤回'"
        : "do nothing"),
    item.channel,
    item.version,
    item.sha256,
    now,
  )
  if (!result.changes && actor) fail(409, "此版本已发布或文件与历史记录不一致，请刷新")
  if (result.changes)
    await log(0, actor?.email || "system", actor ? "发布客户端版本" : "自动发布客户端版本", name(item))
}

// Only a separately signed publish decision can activate a new version. A withdrawal survives every rescan.
let scanning = false
export function watchReleases() {
  async function scan() {
    if (scanning) return
    scanning = true
    try {
      const key = await trustedKey()
      if (!key) return
      const known = new Set((await registered()).map(name))
      for (const file of await readdir(root).catch(() => [])) {
        if (known.has(file)) continue
        const item = await readManifest(file, key)
        if (item?.publish && (await verifiedFile(item))) await transaction(() => publish(item))
      }
    } catch {
      console.error("自动发布扫描失败，下次重试")
    } finally {
      scanning = false
    }
  }
  void scan()
  setInterval(scan, 60000).unref()
}

export async function clientAction(action: string, input: Input, current: () => Promise<Actor>, origin: string) {
  async function admin() {
    const actor = await current()
    if (!actor.root) fail(403, "需要平台管理员权限")
    return actor
  }
  await admin()
  if (action === "客户端管理") {
    const { revision, brand, config, icon, packaging } = await settings(origin)
    const list = await inventory()
    await admin()
    return { revision, brand, campusBrand, config, icon: icon ? "data:image/png;base64," + icon : "", packaging, ...list }
  }
  if (action === "保存客户端配置") return transaction(async () => save(input, await admin(), origin))
  const { channel, version, sha256 } = input
  if (
    (channel !== "stable" && channel !== "beta") ||
    !validVersion(version) ||
    typeof sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(sha256)
  )
    fail(400, "请检查版本和通道")
  const file = name({ channel, version })
  if (action === "发布客户端版本") {
    const key = await trustedKey()
    const item = key && (await readManifest(file, key))
    if (!item || item.sha256 !== sha256 || !(await verifiedFile(item))) fail(409, "请核对签名公钥、清单与安装包")
    await transaction(async () => publish(item, await admin()))
  } else if (action === "撤回客户端版本") {
    await transaction(async () => {
      const actor = await admin()
      const result = await run(
        "update client_releases set state='已撤回',time=? where channel=? and version=? and sha256=? and state='已发布'",
        Date.now(),
        channel,
        version,
        sha256,
      )
      if (!result.changes) fail(409, "没有匹配的在发版本，请刷新")
      await log(0, actor.email, action, file)
    })
  } else fail(404, "操作不存在")
  return { ok: true }
}

async function latest(channel: string, current: string, target: string | null, format: string | null) {
  if (format !== null && (format !== "3" || !target)) return null
  const key = await trustedKey()
  if (!key) return null
  const candidates = (
    await rows<Published>(
      "select channel,version,sha256 from client_releases where state='已发布' and channel=?",
      channel,
    )
  )
    .filter((item) => compareVersions(item.version, current) > 0)
    .sort((a, b) => compareVersions(b.version, a.version))
  for (const row of candidates) {
    const item = await readManifest(name(row), key)
    if (!item || (item.brand ?? null) !== target || item.sha256 !== row.sha256) continue
    if ((item.format === 3) !== (format === "3")) continue
    // The one-time installer only accepts the last development build.
    if (item.brand && !item.format && item.version === "2.6.19" && current !== "2.6.18") continue
    if (!(await verifiedFile(item))) continue
    const { version, size, notes, sha256, signature } = item
    return {
      version,
      channel,
      size,
      notes,
      sha256,
      signature,
      brand: item.brand,
      url: "/api/client/download/" + sha256,
    }
  }
  return null
}

export async function clientRoute(req: Request) {
  if (req.method !== "GET") fail(405, "仅支持 GET")
  const { pathname, searchParams: q } = new URL(req.url)
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
  const { brand, config, logo, icon } = await settings()
  if (pathname === "/api/client/bootstrap") {
    const channel = q.get("channel"),
      version = q.get("version")
    const update =
      config.checkUpdates &&
      q.get("platform") === "windows" &&
      q.get("arch") === "x64" &&
      (channel === "stable" || channel === "beta") &&
      validVersion(version)
        ? await latest(channel, version, q.get("brand"), q.get("format"))
        : null
    return Response.json({ brand, config, update, supportsDeviceLogin: true }, { headers })
  }
  const content = pathname === brand.logoUrl ? logo : pathname === brand.iconUrl ? icon : ""
  if (content)
    return new Response(Buffer.from(content, "base64"), {
      headers: { ...headers, "Content-Type": "image/png", "Content-Security-Policy": "default-src 'none'" },
    })
  const sha = pathname.match(/^\/api\/client\/download\/([a-f0-9]{64})$/)?.[1]
  if (sha && config.checkUpdates) {
    const key = await trustedKey()
    if (key)
      for (const row of await rows<Published>(
        "select channel,version,sha256 from client_releases where state='已发布' and sha256=?",
        sha,
      )) {
        const item = await readManifest(name(row), key)
        if (item && item.sha256 === sha && (await verifiedFile(item))) {
          const [job] = await rows<{ preset: string }>(
            "select preset from client_builds where state='已完成' and channel=? and version=? and sha256=?",
            item.channel, item.version, sha,
          )
          const prefix = job ? job.preset && brandPrefix(JSON.parse(job.preset).brand.filePrefix) : brandPrefix(brand.filePrefix)
          const filename = prefix
            ? installerName(prefix, item.version, item.channel)
            : "Prism-" + item.version + "-windows-x64.exe"
          return new Response(Bun.file(asset(item)), {
            headers: {
              ...headers,
              "Content-Type": "application/octet-stream",
              "Content-Disposition": 'attachment; filename="' + filename + '"',
            },
          })
        }
      }
  }
  fail(404, "资源不存在")
}
