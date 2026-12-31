// Browse 0.5.4 introduced the Desktop /in-app protocol. Prepare the official
// Windows x64 package explicitly, then keep all signing and packaging offline.
import { lstat, mkdir, writeFile } from "node:fs/promises"
import { join } from "node:path"

const version = "0.5.4"
// Anomaly's browse/cli stable release manifest for windows-x64.
const archive = "530f0d48797f107990003c5ae5da9b9d754c1d643bd7d400cb25729c038049d6"
const files = [
  ["browse.exe", "package/bin/browse.exe", "e454d59eeab6feeed26fee648922492df552b00044d387c2cc0654cb9e71b742"],
  ["BROWSE-LICENSE", "package/LICENSE", "625f0f619133f89bbbb2abe37369613dfa1885eba1e50d02170deb62bb42cb6b"],
] as const

function check(file: string, bytes: Uint8Array, digest: string) {
  if (new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== digest)
    throw Error("Browse " + version + " 文件校验失败，已停止打包 " + file)
}

async function prepare(dir: string) {
  await mkdir(dir, { recursive: true })
  const missing = []
  for (const file of files) {
    if (!(await Bun.file(join(dir, file[0])).exists())) missing.push(file)
  }
  if (!missing.length) return
  const response = await fetch(
    `https://registry.npmjs.org/@opencode/browse-windows-x64/-/browse-windows-x64-${version}.tgz`,
    { signal: AbortSignal.timeout(120_000) },
  )
  if (!response.ok) throw Error("下载 Browse 失败 " + response.status)
  const pkg = await response.bytes()
  check("browse.tgz", pkg, archive)
  const entries = await new Bun.Archive(pkg).files(missing.map(([, path]) => path))
  for (const [name, path, digest] of missing) {
    const entry = entries.get(path)
    if (!entry) throw Error("Browse 归档缺少 " + path)
    const bytes = await entry.bytes()
    check(name, bytes, digest)
    await writeFile(join(dir, name), bytes, { flag: "wx" })
  }
}

export async function verifyBrowse(dir: string) {
  for (const [name, , digest] of files) {
    const path = join(dir, name)
    const file = await lstat(path).catch(() => undefined)
    if (!file?.isFile() || file.size > 64 * 1024 ** 2)
      throw Error("请在联网准备阶段运行 bun --no-env-file browse.ts --download <工具目录>，缺少或无效 " + name)
    check(name, await Bun.file(path).bytes(), digest)
  }
  return files.map(([name]) => name)
}

if (import.meta.main) {
  const [, , action, dir] = Bun.argv
  if (!dir || (action !== "--download" && action !== "--verify")) throw Error("browse.ts --download|--verify <工具目录>")
  if (action === "--download") await prepare(dir)
  await verifyBrowse(dir)
}
