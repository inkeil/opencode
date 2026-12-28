import { timingSafeEqual } from "node:crypto"
import { dirname, join } from "node:path"
import { lstat, mkdir, open, readFile, rename, unlink, writeFile } from "node:fs/promises"
import { path } from "./database"
import { asset, readManifest, root, settings, trustedKey, verifiedFile } from "./management"
import { digest, regular, validBrand, validRelease, validVersion, type Release } from "./release"
import { fail, hash, log, rows, run, secret, transaction } from "./store"

type Actor = { email: string; root: number }
type Job = {
  id: string
  name: string
  channel: "stable" | "beta"
  version: string
  state: string
  created: number
  updated: number
  detail: string
  sha256: string
  size: number
}
const kitName = "prism-windows-x64-kit.zip"
const kit = join(dirname(path), kitName)
const bundled = join(import.meta.dir, "..", "runtime", kitName)
const tokenFile = path + ".worker.token"
const prefix = "select id,name,version,channel,state,created,updated,detail,sha256,size from client_builds "
const part = (id: string) => join(root, ".build-" + id + ".part")
const manifest = (job: Pick<Job, "channel" | "version">) => job.channel + "-" + job.version + ".json"
const dataUrl = (png: string) => (png ? "data:image/png;base64," + png : "")
let lastSeen = 0
const online = () => Date.now() - lastSeen < 60_000

async function preset(input: Record<string, unknown>, origin: string) {
  const { version, channel } = input
  if (!validVersion(version) || (channel !== "stable" && channel !== "beta")) fail(400, "请检查版本和通道")
  const data = await settings(origin)
  if (data.revision !== input.revision) fail(409, "品牌或打包配置已更新，请刷新后重新确认")
  const { id, name, subtitle, accent, vendor, copyright } = data.brand
  if (!validBrand(id)) fail(409, "请先保存客户端配置以生成独立品牌标识")
  const { showTemplates, showQuickStart, colorIcons } = data.config
  if (
    (
      await rows(
        "select 1 from client_builds where channel=? and version=? and state in ('排队中','构建中','已完成') union all select 1 from client_releases where channel=? and version=?",
        channel,
        version,
        channel,
        version,
      )
    ).length ||
    (await Bun.file(join(root, channel + "-" + version + ".json")).exists())
  )
    fail(409, "该通道版本已存在，请递增版本号")
  return {
    schema: 1,
    platform: "windows-x64",
    brand: { id, name, subtitle, accent, vendor, copyright },
    logo: dataUrl(data.logo),
    icon: dataUrl(data.icon),
    ...data.packaging,
    config: { showTemplates, showQuickStart, colorIcons },
    version,
    channel: channel as "stable" | "beta",
  }
}

async function clean(id: string) {
  await unlink(part(id)).catch(() => {})
}

async function expire() {
  const deadline = Date.now() - 180_000
  const stale = await rows<{ id: string }>("select id from client_builds where state='构建中' and updated<?", deadline)
  for (const { id } of stale) {
    const result = await run(
      "update client_builds set state='失败',detail='构建节点超时，请检查节点后重新打包',updated=?,lease='',preset='' where id=? and state='构建中' and updated<?",
      Date.now(),
      id,
      deadline,
    )
    if (result.changes) await clean(id)
  }
}

async function output(job: Job) {
  if (job.state !== "已完成") return
  const key = await trustedKey()
  const file = key && (await readManifest(manifest(job), key))
  if (file && file.sha256 === job.sha256 && (await verifiedFile(file))) return asset(file)
}

async function kitFile() {
  for (const file of [kit, bundled]) {
    const info = await lstat(file).catch(() => null)
    if (info?.isFile() && info.size > 0 && info.nlink === 1) return file
  }
}

export async function buildAction(
  action: string,
  input: Record<string, unknown>,
  current: () => Promise<Actor>,
  origin: string,
) {
  const actor = await current()
  if (!actor.root) fail(403, "需要平台管理员权限")
  await expire()
  if (action === "导出打包配置") {
    const config = await preset(input, origin)
    await log(0, actor.email, action, config.channel + " " + config.version)
    return config
  }
  if (action === "创建打包任务") {
    if (!online() || !(await trustedKey())) fail(409, "请先连接 Windows 构建节点并配置签名公钥")
    await transaction(async () => {
      if (!(await current()).root) fail(403, "需要平台管理员权限")
      const config = await preset(input, origin)
      const { version, channel } = config
      const now = Date.now()
      await run(
        "insert into client_builds(id,name,version,channel,state,created,updated,detail,preset) values(?,?,?,?,'排队中',?,?,'等待 Windows 节点领取',?)",
        crypto.randomUUID(),
        config.brand.name,
        version,
        channel,
        now,
        now,
        JSON.stringify(config),
      )
      await log(0, actor.email, action, channel + " " + version)
    })
  } else if (action === "取消打包任务") {
    const { id } = input
    if (typeof id !== "string" || !validBrand(id)) fail(400, "任务编号无效")
    await transaction(async () => {
      if (!(await current()).root) fail(403, "需要平台管理员权限")
      const result = await run(
        "update client_builds set state='已取消',detail='管理员已取消',updated=?,lease='',preset='' where id=? and state in ('排队中','构建中')",
        Date.now(),
        id,
      )
      if (!result.changes) fail(409, "该任务已结束，请刷新")
      await log(0, actor.email, action, id)
    })
    await clean(id)
  }
  const jobs = await rows<Job>(prefix + "order by created desc,id desc limit 50")
  const builds = []
  for (const job of jobs) builds.push({ ...job, available: !!(await output(job)) })
  if (!(await current()).root) fail(403, "需要平台管理员权限")
  return { online: online(), signing: !!(await trustedKey()), kit: !!(await kitFile()), builds }
}

export async function downloadBuild(req: Request, id: string, user: Actor | undefined) {
  if (!user?.root) fail(403, "请以平台管理员身份登录")
  if (req.method !== "GET") fail(405, "仅支持 GET")
  const headers = {
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Type": "application/octet-stream",
    "Content-Disposition": 'attachment; filename="prism-windows-x64-kit.zip"',
  }
  if (id === "kit") {
    const file = await kitFile()
    if (file) return new Response(Bun.file(file), { headers })
  }
  if (!validBrand(id)) fail(404, "没有可用的构建文件")
  const [job] = await rows<Job>(prefix + "where id=?", id)
  const file = job && (await output(job))
  if (!file) fail(404, "请检查构建结果、签名和安装包")
  const suffix = "-" + job.version + "-" + job.channel + ".exe"
  headers["Content-Disposition"] =
    'attachment; filename="Prism' +
    suffix +
    "\"; filename*=UTF-8''" +
    encodeURIComponent(job.name + suffix).replaceAll("'", "%27")
  return new Response(Bun.file(file), { headers })
}

// Workers only pull snapshots. The release signing key and the build environment stay on Windows.
async function authorize(req: Request) {
  if (req.method !== "POST" || req.headers.has("origin")) fail(403, "构建节点请求无效")
  const token = req.headers.get("authorization")?.match(/^Bearer ([a-f0-9]{64})$/)?.[1]
  const local =
    token &&
    Bun.file(tokenFile).size <= 256 &&
    (await readFile(tokenFile, "utf8")
      .then((s) => s.trim())
      .catch(() => ""))
  if (!local || !/^[a-f0-9]{64}$/.test(local) || !timingSafeEqual(Buffer.from(local), Buffer.from(token!)))
    fail(403, "构建节点未授权")
  const key = await trustedKey()
  if (
    !key ||
    req.headers.get("x-prism-key") !==
      new Bun.CryptoHasher("sha256").update(key.export({ type: "spki", format: "der" })).digest("hex")
  )
    fail(403, "构建节点签名公钥不匹配")
  lastSeen = Date.now()
  return key
}

async function claim() {
  await expire()
  return transaction(async () => {
    const [job] = await rows<{ id: string; preset: string }>(
      "select id,preset from client_builds where state='排队中' order by created,id limit 1",
    )
    if (!job) return { id: null }
    const lease = secret()
    await run(
      "update client_builds set state='构建中',updated=?,lease=?,detail='正在生成安装包并签名' where id=?",
      Date.now(),
      hash(lease),
      job.id,
    )
    return { id: job.id, lease, preset: JSON.parse(job.preset) }
  })
}

async function leased(id: string, lease: string) {
  const [job] = await rows<Job>(prefix + "where id=? and lease=? and state='构建中'", id, hash(lease))
  if (!job) fail(409, "任务已取消或已结束")
  return job
}

async function chunk(job: Job, req: Request) {
  const offset = Number(req.headers.get("x-prism-offset"))
  const size = Number(req.headers.get("x-prism-size"))
  const data = new Uint8Array(await req.arrayBuffer())
  if (
    !Number.isSafeInteger(offset) ||
    offset < 0 ||
    !Number.isSafeInteger(size) ||
    size > 1024 ** 3 ||
    !data.length ||
    offset + data.length > size
  )
    fail(400, "安装包分块大小无效")
  const file = part(job.id)
  await mkdir(root, { recursive: true })
  if (offset && (await regular(file, 1024 ** 3)) !== offset) fail(409, "文件偏移不匹配")
  const fd = await open(file, offset ? "r+" : "wx", 0o600)
  try {
    const { bytesWritten } = await fd.write(data, 0, data.length, offset)
    if (bytesWritten !== data.length) fail(500, "分块写入不完整")
  } finally {
    await fd.close()
  }
  const progress = Math.floor(((offset + data.length) * 100) / size)
  const result = await run(
    "update client_builds set updated=?,detail=? where id=? and state='构建中'",
    Date.now(),
    "正在上传安装包 " + progress + "%",
    job.id,
  )
  if (!result.changes) {
    await clean(job.id)
    fail(409, "任务已取消")
  }
}

async function complete(
  job: Job,
  lease: string,
  item: Release,
  key: NonNullable<Awaited<ReturnType<typeof trustedKey>>>,
) {
  if (
    !validRelease(item, key) ||
    item.publish ||
    !item.brand ||
    item.brand !== (await settings()).brand.id ||
    item.channel !== job.channel ||
    item.version !== job.version
  )
    fail(400, "构建清单与任务不符")
  const file = part(job.id)
  if ((await regular(file, 1024 ** 3)) !== item.size || (await digest(file)) !== item.sha256)
    fail(400, "安装包校验失败")
  const dest = join(root, manifest(job))
  await transaction(async () => {
    await leased(job.id, lease)
    if (
      (await Bun.file(dest).exists()) ||
      (await rows("select 1 from client_releases where channel=? and version=?", job.channel, job.version)).length
    )
      fail(409, "同一通道已存在该版本")
    await rename(file, asset(item))
    await writeFile(dest, JSON.stringify(item) + "\n", { flag: "wx", mode: 0o600 })
    await run(
      "update client_builds set updated=?,state='已完成',detail='已完成签名，分发状态见「版本发布」',sha256=?,size=?,preset='',lease='' where id=?",
      Date.now(),
      item.sha256,
      item.size,
      job.id,
    )
    await log(0, "system", "完成打包", manifest(job))
  })
}

export async function workerRoute(req: Request, op: string) {
  const key = await authorize(req)
  const answer = (v: unknown) => Response.json(v, { headers: { "Cache-Control": "no-store" } })
  if (op === "claim") return answer(await claim())
  const id = req.headers.get("x-prism-job") || "",
    lease = req.headers.get("x-prism-lease") || ""
  if (!validBrand(id) || !/^[a-f0-9]{64}$/.test(lease)) fail(403, "任务凭证无效")
  const job = await leased(id, lease)
  if (op === "heartbeat") await run("update client_builds set updated=? where id=? and state='构建中'", Date.now(), id)
  else if (op === "chunk") await chunk(job, req)
  else if (op === "finish") {
    const json = await req.text()
    if (json.length > 16384) fail(400, "清单大小无效")
    await complete(job, lease, JSON.parse(json), key)
  } else if (op === "fail") {
    const reason = await req.text()
    const detail =
      reason === "origin"
        ? "预置地址未获构建节点授权"
        : reason === "upload"
          ? "上传失败，请检查签名、磁盘空间和网络"
          : "构建失败，请查看 Windows 节点日志"
    await run(
      "update client_builds set updated=?,state='失败',detail=?,lease='',preset='' where id=? and state='构建中'",
      Date.now(),
      detail,
      id,
    )
    await clean(id)
  } else fail(404, "节点操作不存在")
  return answer({ ok: true })
}
