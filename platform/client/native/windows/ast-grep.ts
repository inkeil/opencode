// Online preparation is explicit. Packaging and the signing worker only verify local files.
import { lstat, writeFile } from "node:fs/promises"
import { join } from "node:path"

const version = "0.51.4"
const archive = "3a0c2440ab11210f677654982e98899679bee8299a8f01888bc12bb894390530"
const checksums = {
  "ast-grep.exe": "1c77cb560e75d738160303c9c6fbc66332cc763d8b2e789428edecb2237fc44e",
  "AST-GREP-LICENSE": "81471889c77b2161a3e4dcdb1b2e6ca382e485766132d92d5fe1d7497e7dd2d9",
}

function check(file: string, bytes: Uint8Array, expected: string) {
  if (new Bun.CryptoHasher("sha256").update(bytes).digest("hex") !== expected)
    throw Error("ast-grep " + version + " 文件校验失败，已停止打包 " + file)
}

async function download(url: string) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000) })
  if (!response.ok) throw Error("下载 ast-grep 失败 " + response.status)
  return response.bytes()
}

async function prepare(dir: string) {
  const exe = join(dir, "ast-grep.exe")
  const license = join(dir, "AST-GREP-LICENSE")
  if (!(await Bun.file(exe).exists())) {
    const pkg = await download(
      `https://registry.npmjs.org/@ast-grep/cli-win32-x64-msvc/-/cli-win32-x64-msvc-${version}.tgz`,
    )
    check("ast-grep.tgz", pkg, archive)
    const files = await new Bun.Archive(pkg).files(["package/ast-grep.exe"])
    const entry = files.get("package/ast-grep.exe")
    if (!entry) throw Error("ast-grep 归档缺少 Windows x64 可执行文件")
    const bytes = await entry.bytes()
    check("ast-grep.exe", bytes, checksums["ast-grep.exe"])
    await writeFile(exe, bytes, { flag: "wx" })
  }
  if (!(await Bun.file(license).exists())) {
    const bytes = await download(`https://raw.githubusercontent.com/ast-grep/ast-grep/${version}/LICENSE`)
    check("AST-GREP-LICENSE", bytes, checksums["AST-GREP-LICENSE"])
    await writeFile(license, bytes, { flag: "wx" })
  }
}

export async function verifyAstGrep(dir: string) {
  for (const [name, sha] of Object.entries(checksums)) {
    const path = join(dir, name)
    const file = await lstat(path).catch(() => undefined)
    if (!file?.isFile() || file.size > 64 * 1024 ** 2)
      throw Error("请在联网的工具准备阶段运行 bun --no-env-file ast-grep.ts --download <工具目录>，缺少或无效 " + name)
    check(name, await Bun.file(path).bytes(), sha)
  }
  return Object.keys(checksums)
}

if (import.meta.main) {
  const [, , action, dir] = Bun.argv
  if (!dir || (action !== "--download" && action !== "--verify")) throw Error("ast-grep.ts --download|--verify <工具目录>")
  if (action === "--download") await prepare(dir)
  await verifyAstGrep(dir)
}
