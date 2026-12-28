// One-shot provisioning container. Only this command can see both volumes.
import { createPrivateKey, createPublicKey, generateKeyPairSync, randomBytes } from "node:crypto"
import { existsSync, readFileSync, writeFileSync } from "node:fs"
import { releaseKey } from "../release"

process.umask(0o077)
const privateKey = "/keys/release-private.pem"
const token = "/keys/platform.sqlite.worker.token"
const trusted = "/data/platform.sqlite.release.pub"
const expected = "/data/platform.sqlite.worker.token"

function create(file: string, content: string) {
  writeFileSync(file, content, { flag: "wx", mode: 0o600 })
}

function initialize() {
  if (!existsSync(privateKey)) {
    if ([trusted, token, expected].some(existsSync))
      throw Error("已有签名或节点凭据。请挂载原节点的密钥目录，未覆盖已有配置。")
    const { privateKey: key } = generateKeyPairSync("rsa", { modulusLength: 3072 })
    create(privateKey, key.export({ type: "pkcs8", format: "pem" }).toString())
  }
  const pem = createPublicKey(createPrivateKey(readFileSync(privateKey)))
    .export({ type: "spki", format: "pem" })
    .toString()
  const pub = releaseKey(pem)
  if (existsSync(trusted) && !releaseKey(readFileSync(trusted, "utf8")).equals(pub))
    throw Error("构建节点签名密钥与平台不匹配，已停止。")
  if (!existsSync(token)) {
    if (existsSync(expected)) throw Error("请恢复原构建节点令牌。")
    create(token, randomBytes(32).toString("hex"))
  }
  const value = readFileSync(token, "utf8").trim()
  if (!/^[a-f0-9]{64}$/.test(value) || (existsSync(expected) && readFileSync(expected, "utf8").trim() !== value))
    throw Error("构建节点令牌与平台不匹配，已停止。")
  if (!existsSync(trusted)) create(trusted, pem)
  if (!existsSync(expected)) create(expected, value)
  console.log("构建节点公钥和令牌核对通过。请单独备份节点密钥卷。")
}
initialize()
