import { createPrivateKey, createPublicKey } from "node:crypto"
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises"
import { join } from "node:path"
import { parseArgs } from "node:util"
import { regular, releaseKey, validBrand, validRelease, validVersion, type Release } from "../../../release"

const { values: args } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    origin: { type: "string" },
    client: { type: "string" },
    tools: { type: "string" },
    private: { type: "string" },
    token: { type: "string" },
    pwsh: { type: "string" },
    work: { type: "string" },
    once: { type: "boolean" },
  },
})

function origin(text: string) {
  const u = new URL(text)
  if (
    u.username ||
    u.password ||
    u.search ||
    u.hash ||
    u.pathname !== "/" ||
    !(u.protocol === "https:" || (u.protocol === "http:" && ["127.0.0.1", "localhost"].includes(u.hostname)))
  )
    throw Error("请使用平台 HTTPS 根地址，本机允许 HTTP")
  return u.origin
}

type Preset = { version: string; channel: "stable" | "beta"; brand: { id: string }; origin: string; migration?: true }
type Job = { id: string; lease: string; preset: Preset }
const docker = process.platform === "linux"
const server = docker && args.origin === "http://server:8787" ? args.origin : origin(args.origin!)
const client = origin(args.client!)
const pem = createPublicKey(createPrivateKey(await readFile(args.private!))).export({ type: "spki", format: "pem" })
const key = releaseKey(String(pem))
const thumbprint = new Bun.CryptoHasher("sha256").update(key.export({ type: "spki", format: "der" })).digest("hex")
// Keep a Compose node's identity through container replacement without sending host names to the gateway.
const node =
  docker && Bun.env.PRISM_NODE_SLOT
    ? new Bun.CryptoHasher("sha256")
        .update(thumbprint + ":" + Bun.env.PRISM_NODE_SLOT)
        .digest("hex")
        .slice(0, 32)
    : crypto.randomUUID().replaceAll("-", "")
const token = (await readFile(args.token!, "utf8")).trim()
if (!/^[a-f0-9]{64}$/.test(token)) throw Error("构建节点令牌应为 64 位小写十六进制字符串")
class Unavailable extends Error {}

async function send(op: string, job?: Job, body?: string | ArrayBuffer, more: Record<string, string> = {}) {
  const response = await fetch(server + "/api/worker/" + op, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(op === "finish" ? 180000 : 60000),
    headers: {
      authorization: "Bearer " + token,
      "x-prism-key": thumbprint,
      "x-prism-node": node,
      "x-prism-kind": docker ? "docker" : "windows",
      ...(job ? { "x-prism-job": job.id, "x-prism-lease": job.lease } : {}),
      ...more,
    },
    body,
  })
  if (response.status === 403) throw new Unavailable("请核对令牌、签名公钥与节点接口")
  if (response.status === 409) throw new Unavailable("任务已取消或被拒绝")
  if (!response.ok) throw Error("构建服务返回 " + response.status)
  const data = await response.json()
  if (docker) await writeFile("/tmp/prism-heartbeat", String(Date.now()))
  return data
}

async function build(job: Job) {
  const { id, preset } = job
  if (!validBrand(id) || !/^[a-f0-9]{64}$/.test(job.lease)) throw Error("无效任务")
  let reason = "origin"
  let work: string | undefined
  let stop = false
  let pulse: ReturnType<typeof setInterval> | undefined
  // Progress is optional on older gateways. Only cancellation or revoked access stops an active job.
  async function report(stage?: string) {
    if (stop) return
    if (stage) reason = stage
    await send(stage ? "progress" : "heartbeat", job, stage).catch((err) => {
      if (err instanceof Unavailable) stop = true
    })
  }
  try {
    if (preset.origin !== client) throw Error("待打包的服务地址不在构建机许可范围内，请核对 -ClientOrigin")
    pulse = setInterval(() => void report(), 15000)
    await report("prepare")
    if (stop) throw new Unavailable("任务已取消，未启动打包")
    const { version, channel } = preset
    if (
      !validVersion(version) ||
      !["stable", "beta"].includes(channel) ||
      typeof preset.brand.id !== "string" ||
      !validBrand(preset.brand.id)
    )
      throw Error("品牌或版本格式无效")
    console.log("开始构建", id, channel, version)
    work = await mkdtemp(join(args.work!, "prism-worker-"))
    const file = join(work, "preset.json")
    const output = join(work, "signed")
    await writeFile(file, JSON.stringify(preset), { flag: "wx" })
    const command = docker
      ? [
          process.execPath,
          "--no-env-file",
          join(import.meta.dir, "docker-package.ts"),
          "--tools",
          args.tools!,
          "--private",
          args.private!,
          "--preset",
          file,
          "--out",
          output,
          "--work",
          work,
        ]
      : [
          args.pwsh!,
          "-NoProfile",
          "-NonInteractive",
          "-File",
          join(import.meta.dir, "publish.ps1"),
          "-Tools",
          args.tools!,
          "-ClientVersion",
          version,
          "-Channel",
          channel,
          "-PrivateKey",
          args.private!,
          "-ReleaseDirectory",
          output,
          "-Preset",
          file,
          "-WorkDirectory",
          work,
        ]
    const proc = Bun.spawn(command, { stdin: "ignore", stdout: "pipe", stderr: "inherit", windowsHide: true })
    // Do not forward compiler output, local paths, signing material or other arbitrary text.
    let tail = ""
    for await (const text of proc.stdout.pipeThrough(new TextDecoderStream())) {
      const lines = (tail + text).split(/\r?\n/)
      tail = lines.pop()!
      for (const line of lines) {
        const stage = /^PRISM_STAGE=(validate|brand|compile|stage|package|sign)$/.exec(line)?.[1]
        if (stage) await report(stage)
      }
    }
    const code = await proc.exited
    if (stop) throw new Unavailable("任务已取消，未上传安装包")
    if (code !== 0) throw Error("本地构建失败，退出码 " + code)
    await report("verify")
    const item: Release = JSON.parse(await readFile(join(output, channel + "-" + version + ".json"), "utf8"))
    if (
      !validRelease(item, key) ||
      (preset.migration === true ? item.format !== undefined : item.format !== 3) ||
      item.brand !== preset.brand.id ||
      item.version !== version ||
      item.channel !== channel ||
      item.publish
    )
      throw Error("本地签名清单不匹配")
    reason = "upload"
    const exe = join(output, item.sha256 + ".exe")
    if ((await regular(exe, 1024 ** 3)) !== item.size) throw Error("安装包大小不匹配")
    const chunk = 4 * 1024 ** 2
    const src = Bun.file(exe)
    for (let offset = 0; offset < item.size; offset += chunk) {
      if (stop) throw new Unavailable("任务已取消")
      const data = await src.slice(offset, offset + chunk).arrayBuffer()
      await send("chunk", job, data, { "x-prism-offset": String(offset), "x-prism-size": String(item.size) })
    }
    await send("finish", job, JSON.stringify(item))
    console.log("已提交待审版本", channel, version, item.sha256)
  } catch (e) {
    await send("fail", job, reason).catch(() => {})
    throw e
  } finally {
    clearInterval(pulse)
    // Only remove this job's private directory, never the tools, signing material or another job.
    if (work) await rm(work, { recursive: true, force: true, maxRetries: 3, retryDelay: 1000 })
  }
}
console.log(docker ? "Docker 打包节点已启动" : "Windows 打包节点已启动")
do {
  try {
    const job = (await send("claim")) as Job
    if (job.id) await build(job)
  } catch (e) {
    console.error(e instanceof Error ? e.message : "构建失败")
    if (args.once) process.exitCode = 1
  }
  if (!args.once) await Bun.sleep(5000)
} while (!args.once)
