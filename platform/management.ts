import { dirname, join, resolve } from "node:path"
import { lstat, readFile, readdir } from "node:fs/promises"
import { crc32 } from "node:zlib"
import { path } from "./database"
import { fail, hash, log, rows, run, transaction } from "./store"
import { compareVersions, digest, regular, releaseKey, validRelease, validVersion, type Release } from "./release"

type Actor = { email: string; root: number }
type Input = Record<string, unknown>
type Setting = { revision: string; brand: string; config: string; logo: string }
type Published = Pick<Release, "channel" | "version" | "sha256"> & { state: string; time: number }
const root = resolve(Bun.env.PLATFORM_RELEASE_DIR || join(dirname(path), "releases"))
// Trust is provisioned out of band. Never load the verification key from a release manifest.
const keyfile = Bun.env.PLATFORM_RELEASE_PUBLIC_KEY_FILE || path + ".release.pub"
const defaults = {
  brand: { id: "default", name: "OpenCode Prism", subtitle: "智能体工作台", accent: "#335cff", logoUrl: "" },
  config: { announcement: "", checkUpdates: true, showTemplates: true, showQuickStart: true, colorIcons: true },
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

async function settings() {
  const [entry] = await rows<Setting>("select revision,brand,config,logo from client_settings where slot='desktop'")
  if (!entry) return { revision: "initial", ...defaults, logo: "" }
  const logoUrl = entry.logo ? "/api/client/logo/" + hash(entry.logo) : ""
  return {
    revision: entry.revision,
    brand: { ...JSON.parse(entry.brand), logoUrl },
    config: JSON.parse(entry.config),
    logo: entry.logo,
  }
}

async function save(input: Input, actor: Actor) {
  const prev = await settings()
  if (prev.revision !== input.revision) fail(409, "配置已更新，请刷新后再试")
  const b = input.brand as Input,
    c = input.config as Input
  if (!b || !c || typeof b.accent !== "string" || !/^#[0-9a-f]{6}$/i.test(b.accent)) fail(400, "请检查品牌和主色")
  const brand = { id: prev.brand.id, name: field(b.name, 36), subtitle: field(b.subtitle, 90, true), accent: b.accent }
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
  const logo = input.logo === undefined ? prev.logo : image(input.logo)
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
  await log(0, actor.email, "保存客户端配置", brand.name)
  return { ok: true }
}

async function trustedKey() {
  try {
    if (Bun.file(keyfile).size > 16384) return
    return releaseKey(await readFile(keyfile, "utf8"))
  } catch {
    return
  }
}

function asset(item: Pick<Release, "sha256">) {
  return join(root, item.sha256 + ".exe")
}
function name(item: Pick<Release, "channel" | "version">) {
  return item.channel + "-" + item.version + ".json"
}
async function readManifest(file: string, key: ReturnType<typeof releaseKey>) {
  if (!/^(stable|beta)-[\d.]{5,17}\.json$/.test(file)) return
  try {
    const filename = join(root, file)
    await regular(filename, 16384)
    const data: Release = JSON.parse(await readFile(filename, "utf8"))
    if (!validRelease(data, key) || name(data) !== file || (await regular(asset(data), 1024 ** 3)) !== data.size) return
    return data
  } catch {
    return
  }
}
// Recheck when a file is replaced or modified. Concurrent update checks share the same hash pass.
// The launcher independently verifies every download, including files changed mid-transfer.
const checked = new Map<string, { stamp: string; result: Promise<boolean> }>()
async function verifiedFile(item: Release) {
  const file = asset(item)
  const info = await lstat(file, { bigint: true }).catch(() => null)
  if (!info?.isFile() || info.nlink !== 1n || info.size !== BigInt(item.size)) return false
  const stamp = [info.dev, info.ino, info.mtimeNs, info.ctimeNs, info.size].join("/")
  const cache = checked.get(item.sha256)
  if (cache?.stamp === stamp) return cache.result
  const result = digest(file).then((value) => value === item.sha256).catch(() => false)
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
        sha256: item.sha256,
        notes: item.notes,
        size: item.size,
        state: prior?.state || "待发布",
        time: prior?.time || 0,
        available: await verifiedFile(item),
      })
    }
  for (const item of known.values()) releases.push({ ...item, size: 0, notes: "签名或安装包不可用", available: false })
  releases.sort((a, b) => compareVersions(b.version, a.version))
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

export async function clientAction(action: string, input: Input, current: () => Promise<Actor>) {
  async function admin() {
    const actor = await current()
    if (!actor.root) fail(403, "需要平台管理员权限")
    return actor
  }
  await admin()
  if (action === "客户端管理") {
    const { revision, brand, config } = await settings()
    const list = await inventory()
    await admin()
    return { revision, brand, config, ...list }
  }
  if (action === "保存客户端配置") return transaction(async () => save(input, await admin()))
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

async function latest(channel: string, current: string) {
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
    if (!item || item.sha256 !== row.sha256 || !(await verifiedFile(item))) continue
    const { version, size, notes, sha256, signature } = item
    return { version, channel, size, notes, sha256, signature, url: "/api/client/download/" + sha256 }
  }
  return null
}

export async function clientRoute(req: Request) {
  if (req.method !== "GET") fail(405, "仅支持 GET")
  const { pathname, searchParams: q } = new URL(req.url)
  const headers = { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" }
  const { brand, config, logo } = await settings()
  if (pathname === "/api/client/bootstrap") {
    const channel = q.get("channel"),
      version = q.get("version")
    const update =
      config.checkUpdates &&
      q.get("platform") === "windows" &&
      q.get("arch") === "x64" &&
      (channel === "stable" || channel === "beta") &&
      validVersion(version)
        ? await latest(channel, version)
        : null
    return Response.json({ brand, config, update }, { headers })
  }
  if (logo && pathname === brand.logoUrl)
    return new Response(Buffer.from(logo, "base64"), {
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
        if (item && item.sha256 === sha && await verifiedFile(item))
          return new Response(Bun.file(asset(item)), {
            headers: {
              ...headers,
              "Content-Type": "application/octet-stream",
              "Content-Disposition": 'attachment; filename="Prism-' + item.version + '-windows-x64.exe"',
            },
          })
      }
  }
  fail(404, "资源不存在")
}
