import { createPublicKey, createPrivateKey, sign, verify, type KeyObject } from "node:crypto"
import { copyFile, lstat, mkdir, readFile, writeFile, rename, unlink } from "node:fs/promises"
import { constants, createReadStream } from "node:fs"
import { join, resolve } from "node:path"
import { parseArgs } from "node:util"

export type Release = {
  brand?: string
  version: string
  channel: "stable" | "beta"
  size: number
  sha256: string
  notes: string
  signature: string
  publish: boolean
  approval: string
}

export function validVersion(value: unknown): value is string {
  return (
    typeof value === "string" &&
    /^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$/.test(value) &&
    value.split(".").every((n) => Number(n) <= 65534)
  )
}

// A release's signed version is also its monotonic upgrade key. Never compare
// or sign this label. Keep the mapping aligned with the offline Rust launcher.
export function displayVersion(version: string): string {
  if (!validVersion(version)) return version
  const [major, minor, patch] = version.split(".").map(Number)
  if (major === 2 && minor === 6 && patch >= 19) return `1.0.${patch - 19}`
  if (major === 2 && minor >= 7) return `1.${minor - 6}.${patch}`
  if (major >= 3) return `${major - 1}.${minor}.${patch}`
  return version
}

export function compareVersions(a: string, b: string) {
  const right = b.split(".").map(Number)
  for (const [i, n] of a.split(".").entries()) {
    const diff = Number(n) - right[i]
    if (diff) return diff
  }
  return 0
}

export function releaseKey(pem: string) {
  if (!pem.trimStart().startsWith("-----BEGIN PUBLIC KEY-----")) throw Error("需要 PEM SPKI 公钥")
  const key = createPublicKey(pem)
  const bits = key.asymmetricKeyDetails?.modulusLength ?? 0
  if (key.asymmetricKeyType !== "rsa" || bits < 2048 || bits > 4096)
    throw Error("发布签名需要 2048 至 4096 位的 RSA 密钥")
  return key
}

// Keep this wire format in sync with the Windows launcher. Only the build machine holds the private key.
function payload(item: Release) {
  if (item.brand)
    return ["prism-windows-x64-v2", item.brand, item.channel, item.version, String(item.size), item.sha256].join("\n")
  return ["prism-windows-x64-v1", item.channel, item.version, String(item.size), item.sha256].join("\n")
}

function decision(item: Release) {
  return JSON.stringify(["prism-release-decision-v1", payload(item), item.notes, item.publish])
}

export function validRelease(item: Release, key: KeyObject) {
  if (
    !item ||
    (item.brand !== undefined && (typeof item.brand !== "string" || !validBrand(item.brand))) ||
    !validVersion(item.version) ||
    (item.channel !== "stable" && item.channel !== "beta") ||
    !Number.isSafeInteger(item.size) ||
    item.size < 1 ||
    item.size > 1024 ** 3 ||
    typeof item.sha256 !== "string" ||
    !/^[a-f0-9]{64}$/.test(item.sha256) ||
    typeof item.notes !== "string" ||
    item.notes.length > 2000 ||
    typeof item.publish !== "boolean" ||
    typeof item.signature !== "string" ||
    typeof item.approval !== "string"
  )
    return false
  return (
    verify("RSA-SHA256", Buffer.from(payload(item)), key, Buffer.from(item.signature, "base64")) &&
    verify("RSA-SHA256", Buffer.from(decision(item)), key, Buffer.from(item.approval, "base64"))
  )
}

export function validBrand(value: string) {
  return /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/.test(value)
}

export async function digest(file: string) {
  const hasher = new Bun.CryptoHasher("sha256")
  for await (const chunk of createReadStream(file)) hasher.update(chunk)
  return hasher.digest("hex")
}

export async function regular(file: string, limit: number) {
  const info = await lstat(file)
  if (!info.isFile() || info.nlink !== 1 || info.size < 1 || info.size > limit) throw Error("文件类型或大小不符合要求")
  return info.size
}

async function prepare() {
  const { values } = parseArgs({
    args: Bun.argv.slice(2),
    options: {
      file: { type: "string" },
      key: { type: "string" },
      brand: { type: "string" },
      dir: { type: "string" },
      version: { type: "string" },
      channel: { type: "string", default: "stable" },
      notes: { type: "string" },
      publish: { type: "boolean", default: false },
    },
  })
  const { file, version, channel, key, dir, publish, brand } = values
  if (
    !file ||
    !/\.exe$/i.test(file) ||
    !validVersion(version) ||
    !dir ||
    !key ||
    (brand !== undefined && !validBrand(brand)) ||
    (channel !== "stable" && channel !== "beta")
  )
    throw Error(
      "用法 bun release.ts --file 安装包.exe --key 离线私钥.pem --dir 输出目录 --version 2.6.8 [--channel stable|beta] [--notes 说明文件] [--publish]",
    )
  const size = await regular(file, 1024 ** 3)
  const notes = values.notes ? (await readFile(values.notes, "utf8")).trim() : ""
  if (notes.length > 2000) throw Error("版本说明最多 2000 字")
  const privateKey = createPrivateKey(await readFile(key))
  const publicKey = releaseKey(createPublicKey(privateKey).export({ type: "spki", format: "pem" }).toString())
  const sha256 = await digest(file)
  const item: Release = { brand, channel, version, sha256, size, notes, publish, signature: "", approval: "" }
  item.signature = sign("RSA-SHA256", Buffer.from(payload(item)), privateKey).toString("base64")
  item.approval = sign("RSA-SHA256", Buffer.from(decision(item)), privateKey).toString("base64")
  if (!validRelease(item, publicKey)) throw Error("签名自检失败")
  await mkdir(dir, { recursive: true })
  const binary = join(dir, sha256 + ".exe")
  if (resolve(file) !== resolve(binary)) {
    try {
      await copyFile(file, binary, constants.COPYFILE_EXCL)
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e
    }
  }
  if ((await regular(binary, 1024 ** 3)) !== size || (await digest(binary)) !== sha256)
    throw Error("目标安装包与签名不一致")
  const manifest = join(dir, channel + "-" + version + ".json")
  const previous = await readFile(manifest, "utf8").catch((e: NodeJS.ErrnoException) => {
    if (e.code !== "ENOENT") throw e
    return ""
  })
  if (previous && JSON.parse(previous).sha256 !== sha256) throw Error("同一通道和版本已有其他安装包，请递增版本")
  const staging = manifest + "." + crypto.randomUUID() + ".tmp"
  try {
    await writeFile(staging, JSON.stringify(item) + "\n", { flag: "wx" })
    await rename(staging, manifest)
  } finally {
    await unlink(staging).catch(() => {})
  }
  console.log(publish ? "已签署自动发布授权" : "已签名，导入后等待管理员发布", manifest, sha256)
}

if (import.meta.main) await prepare()
