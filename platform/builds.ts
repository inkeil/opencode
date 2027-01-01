import { timingSafeEqual } from "node:crypto"
import { dirname, join } from "node:path"
import { lstat, mkdir, open, readFile, rename, unlink, writeFile } from "node:fs/promises"
import { path } from "./database"
import { asset, brandPrefix, readManifest, root, settings, trustedKey, verifiedFile } from "./management"
import { digest, installerName, regular, validBrand, validRelease, validVersion, type Release } from "./release"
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
type Worker = { id: string; kind: "docker" | "windows" }
type Event = {
  job: string
  step: number
  node: string
  time: number
  message: string
  level: "info" | "warn" | "error"
}
const workers = new Map<string, Worker & { lastSeen: number; jobId: string }>()
function nodes() {
  const now = Date.now()
  return Array.from(workers.values(), (node) => ({ ...node, online: now - node.lastSeen < 60_000 }))
}

function seen(node: Worker, jobId: string) {
  workers.delete(node.id)
  if (workers.size >= 64) workers.delete(workers.keys().next().value!)
  workers.set(node.id, { ...node, lastSeen: Date.now(), jobId })
}

// The worker can only report stage codes. Compiler output, paths and environment values stay on the worker.
const stages = new Map<string, [number, string, string]>([
  ["prepare", [3, "正在准备构建目录", "准备失败，请检查构建目录权限和剩余空间"]],
  ["validate", [7, "正在检查工具和运行时版本", "环境检查失败，请核对工具包与运行时版本"]],
  ["brand", [14, "正在生成品牌配置和图标", "品牌资源生成失败，请检查品牌名称和 PNG 图标"]],
  ["compile", [22, "正在编译 Windows 启动器", "启动器编译失败，请检查编译器和框架依赖"]],
  ["stage", [38, "正在整理客户端文件", "整理文件失败，请检查运行时文件和剩余空间"]],
  ["package", [50, "正在压缩并生成安装包", "打包失败，请检查 NSIS 和剩余空间"]],
  ["sign", [72, "正在签署发布清单", "签名失败，请检查节点签名私钥和读取权限"]],
  ["verify", [78, "节点正在校验签名与安装包", "节点校验失败，请检查签名、公钥和安装包版本"]],
])

// Each step is recorded once. The fixed stages and 19 upload milestones bound history to 31 entries per build.
async function record(job: string, step: number, message: string, level: Event["level"] = "info", node = "") {
  await run(
    "insert into client_build_logs(job,step,node,time,level,message) values(?,?,?,?,?,?) on conflict(job,step) do nothing",
    job,
    step,
    node,
    Date.now(),
    level,
    message,
  )
}

async function advance(id: string, step: number, message: string) {
  await transaction(async () => {
    const result = await run(
      "update client_builds set updated=?,detail=? where id=? and state='构建中' and not exists (select 1 from client_build_logs where job=? and step>?)",
      Date.now(),
      message,
      id,
      id,
      step,
    )
    if (!result.changes) fail(409, "任务已结束或已进入下一阶段")
    await record(id, step, message)
  })
}

async function history() {
  const jobs = await rows<Job>(prefix + "order by created desc,id desc limit 50")
  if (!jobs.length) return []
  const events = await rows<Event>(
    "select job,step,node,time,level,message from client_build_logs where job in (" +
      jobs.map(() => "?").join(",") +
      ") order by step",
    ...jobs.map((job) => job.id),
  )
  const grouped = Map.groupBy(events, (event) => event.job)
  return jobs.map((job) => {
    const list = grouped.get(job.id) || []
    const nodeId = list.find((event) => event.node)?.node || ""
    const progress = job.state === "已完成" ? 100 : list.findLast((event) => event.step < 100)?.step || 0
    const logs = list.map(({ time, message, level }) => ({ time, message, level }))
    return { ...job, nodeId, progress, logs }
  })
}

async function preset(input: Record<string, unknown>, origin: string) {
  const { version, channel } = input
  if (!validVersion(version) || (channel !== "stable" && channel !== "beta")) fail(400, "请检查版本和通道")
  const data = await settings(origin)
  if (data.revision !== input.revision) fail(409, "品牌或打包配置已更新，请刷新后重新确认")
  const { id, name, subtitle, accent, vendor, copyright } = data.brand
  const filePrefix = brandPrefix(data.brand.filePrefix)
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
    brand: { id, name, subtitle, accent, vendor, copyright, ...(filePrefix ? { filePrefix } : {}) },
    logo: dataUrl(data.logo),
    icon: dataUrl(data.icon),
    ...data.packaging,
    config: { showTemplates, showQuickStart, colorIcons },
    version,
    channel: channel as "stable" | "beta",
  }
}

async function clean(id: string) {
  for (const node of workers.values()) if (node.jobId === id) node.jobId = ""
  await unlink(part(id)).catch(() => {})
}

async function failed(id: string, detail: string, deadline = Number.MAX_SAFE_INTEGER) {
  const changed = await transaction(async () => {
    const result = await run(
      "update client_builds set state='失败',detail=?,updated=?,lease='',preset='' where id=? and state='构建中' and updated<?",
      detail,
      Date.now(),
      id,
      deadline,
    )
    if (result.changes) await record(id, 100, detail, "error")
    return result.changes
  })
  if (changed) await clean(id)
}

async function expire() {
  const deadline = Date.now() - 180_000
  const stale = await rows<{ id: string }>("select id from client_builds where state='构建中' and updated<?", deadline)
  for (const { id } of stale) await failed(id, "构建节点超时，请检查节点后重新打包", deadline)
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
    if (!nodes().some((node) => node.online) || !(await trustedKey())) fail(409, "请先连接构建节点并配置签名公钥")
    await transaction(async () => {
      if (!(await current()).root) fail(403, "需要平台管理员权限")
      const config = await preset(input, origin)
      const { version, channel } = config
      if (input.migration === true) {
        if (version !== "2.6.19" || channel !== "stable" || !nodes().some((n) => n.online && n.kind === "docker"))
          fail(400, "旧版迁移仅适用于 Docker 节点上的一次性正式版过渡包")
        Object.assign(config, { migration: true })
      }
      const now = Date.now()
      const id = crypto.randomUUID()
      await run(
        "insert into client_builds(id,name,version,channel,state,created,updated,detail,preset) values(?,?,?,?,'排队中',?,?,'等待构建节点领取',?)",
        id,
        config.brand.name,
        version,
        channel,
        now,
        now,
        JSON.stringify(config),
      )
      await record(id, 0, "打包任务已入队，等待构建节点领取")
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
      await record(id, 100, "管理员已取消任务", "warn")
      await log(0, actor.email, action, id)
    })
    await clean(id)
  }
  const jobs = await transaction(history, true)
  const builds = []
  for (const job of jobs) builds.push({ ...job, available: !!(await output(job)) })
  if (!(await current()).root) fail(403, "需要平台管理员权限")
  const list = nodes()
  return {
    online: list.some((node) => node.online),
    nodes: list,
    signing: !!(await trustedKey()),
    kit: !!(await kitFile()),
    builds,
  }
}

export async function downloadBuild(req: Request, id: string, user: Actor | undefined) {
  if (!user?.root) fail(403, "请以平台管理员身份登录")
  if (req.method !== "GET") fail(405, "仅支持 GET")
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    "X-Content-Type-Options": "nosniff",
    "Content-Type": "application/octet-stream",
  })
  if (id === "kit") {
    const file = await kitFile()
    if (!file) fail(404, "没有可用的构建文件")
    const name = brandPrefix((await settings()).brand.filePrefix) || "prism"
    headers.set("Content-Disposition", `attachment; filename="${name}-windows-x64-kit.zip"`)
    return new Response(Bun.file(file), { headers })
  }
  if (!validBrand(id)) fail(404, "没有可用的构建文件")
  const [job] = await rows<Job & { preset: string }>("select * from client_builds where id=? and state='已完成'", id)
  const file = job && (await output(job))
  if (!file) fail(404, "请检查构建结果、签名和安装包")
  const filePrefix = job.preset && brandPrefix(JSON.parse(job.preset).brand.filePrefix)
  if (filePrefix) {
    headers.set("Content-Disposition", `attachment; filename="${installerName(filePrefix, job.version, job.channel)}"`)
    return new Response(Bun.file(file), { headers })
  }
  const suffix = `-${job.version}-${job.channel}.exe`
  const display = encodeURIComponent(job.name + suffix).replaceAll("'", "%27")
  headers.set("Content-Disposition", `attachment; filename="Prism${suffix}"; filename*=UTF-8''${display}`)
  return new Response(Bun.file(file), { headers })
}

// Workers only pull snapshots. The private signing key never enters the gateway.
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
  const id = req.headers.get("x-prism-node")
  const kind = req.headers.get("x-prism-kind")
  if (id === null && kind === null) return { key, node: { id: "legacy", kind: "windows" as const } }
  if (!id || !/^[a-f0-9]{32}$/.test(id) || (kind !== "windows" && kind !== "docker"))
    fail(400, "构建节点标识或类型无效")
  return { key, node: { id, kind } as Worker }
}

async function claim(node: Worker) {
  await expire()
  return transaction(async () => {
    const [job] = await rows<{ id: string; preset: string }>(
      "select id,preset from client_builds where state='排队中' order by created,id limit 1",
    )
    if (!job) return { id: null }
    const config = JSON.parse(job.preset)
    if (config.migration === true && node.kind !== "docker") return { id: null }
    const lease = secret()
    await run(
      "update client_builds set state='构建中',updated=?,lease=?,detail='构建节点已领取任务' where id=?",
      Date.now(),
      hash(lease),
      job.id,
    )
    await record(job.id, 1, (node.kind === "docker" ? "Docker" : "Windows") + " 节点已领取任务", "info", node.id)
    return { id: job.id, lease, preset: config }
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
  const ratio = (offset + data.length) / size
  try {
    await advance(job.id, 80 + Math.floor(18 * ratio), "正在上传安装包 " + Math.floor(ratio * 100) + "%")
  } catch (e) {
    if (
      e instanceof Response &&
      e.status === 409 &&
      !(await rows(prefix + "where id=? and state='构建中'", job.id)).length
    )
      await clean(job.id)
    throw e
  }
}

async function complete(
  job: Job,
  lease: string,
  item: Release,
  key: NonNullable<Awaited<ReturnType<typeof trustedKey>>>,
) {
  const [task] = await rows<{ preset: string }>("select preset from client_builds where id=? and state='构建中'", job.id)
  if (!task) fail(409, "任务已取消或已结束")
  const config = JSON.parse(task.preset)
  const migration = config.migration === true
  const filePrefix = brandPrefix(config.brand.filePrefix ?? "")
  if (
    !validRelease(item, key) ||
    (migration ? item.format !== undefined : item.format !== 3) ||
    item.publish ||
    !item.brand ||
    item.brand !== (await settings()).brand.id ||
    item.channel !== job.channel ||
    item.version !== job.version
  )
    fail(400, "构建清单与任务不符")
  const file = part(job.id)
  await advance(job.id, 99, "网关已验证清单签名，正在核对安装包大小和 SHA-256")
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
    // Keep only the original filename prefix when discarding the build configuration and images.
    await run(
      "update client_builds set updated=?,state='已完成',detail='已完成签名，分发状态见「版本发布」',sha256=?,size=?,preset=?,lease='' where id=?",
      Date.now(),
      item.sha256,
      item.size,
      filePrefix ? JSON.stringify({ brand: { filePrefix } }) : "",
      job.id,
    )
    await record(job.id, 100, "安装包校验通过，已提交至「版本发布」等待审批")
    await log(0, "system", "完成打包", manifest(job))
  })
}

export async function workerRoute(req: Request, op: string) {
  const { key, node } = await authorize(req)
  const answer = (v: unknown) => Response.json(v, { headers: { "Cache-Control": "no-store" } })
  if (op === "claim") {
    const job = await claim(node)
    seen(node, job.id || "")
    return answer(job)
  }
  const id = req.headers.get("x-prism-job") || "",
    lease = req.headers.get("x-prism-lease") || ""
  if (!validBrand(id) || !/^[a-f0-9]{64}$/.test(lease)) fail(403, "任务凭证无效")
  const job = await leased(id, lease)
  seen(node, id)
  if (op === "heartbeat") await run("update client_builds set updated=? where id=? and state='构建中'", Date.now(), id)
  else if (op === "progress") {
    const stage = stages.get(await req.text())
    if (!stage) fail(400, "构建阶段无效")
    await advance(id, stage[0], stage[1])
  } else if (op === "chunk") await chunk(job, req)
  else if (op === "finish") {
    const json = await req.text()
    if (json.length > 16384) fail(400, "清单大小无效")
    await complete(job, lease, JSON.parse(json), key)
    seen(node, "")
  } else if (op === "fail") {
    const reason = await req.text()
    const detail =
      reason === "origin"
        ? "预置地址未获授权，请核对构建节点允许的服务地址"
        : reason === "upload"
          ? "上传失败，请检查签名、磁盘空间和网络"
          : reason === "build"
            ? "构建失败，请查看构建节点日志"
            : stages.get(reason)?.[2]
    if (!detail) fail(400, "失败阶段无效")
    await failed(id, detail)
  } else fail(404, "节点操作不存在")
  return answer({ ok: true })
}
