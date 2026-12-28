// Copied to @opencode/util in the disposable CLI build. Never derive a path
// from a display name or accept a CLI-provided arbitrary directory.
import path from "node:path"

const raw = process.env.PRISM_PROJECT_CONFIG_NAME ?? ""
const reserved = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|uninst|uninstall|setup|bun|update|installer|prism-launcher|git|github|gitlab|vscode|idea|ssh|env|codex|claude|agents|package|tsconfig|jsconfig|composer|deno|node_modules|settings|config)$/i
export const prefix =
  /^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(raw) &&
  !reserved.test(raw) && raw.toLowerCase() !== "opencode" ? raw : ""

// Like the upstream loader, lists are in ascending order of priority.
export const dirs = prefix ? [".opencode", "." + prefix] : [".opencode"]
export const names = (prefix ? ["opencode", prefix] : ["opencode"]).flatMap((name) => [name + ".json", name + ".jsonc"])
export const roots = (directory: string) => dirs.map((name) => path.join(directory, name))

// Keep both aliases watched, but read a symlinked file/directory only once,
// at its highest priority position. Do not promote a protected directory
// to a project plugin root through a branded symlink.
export function unique<T extends string>(files: readonly T[], targets: readonly string[]): T[] {
  const seen = new Set<string>()
  return files.toReversed().filter((file, i) => {
    const target = targets[files.length - i - 1]!
    const key = process.platform === "win32" ? target.toLowerCase() : target
    if (seen.has(key)) return false
    if (path.basename(file) === "." + prefix && reserved.test(path.basename(target).replace(/^\./, ""))) return false
    seen.add(key)
    return true
  }).reverse()
}

export function writeCandidates(directory: string) {
  // Match the last effective project entry. A new project uses <prefix>.json.
  return [directory, ...roots(directory)].flatMap((root) => names.map((name) => path.join(root, name))).reverse()
}

// A repository may contain config aliases for compatibility. Do not let
// "mcp add" follow a junction, a dangling symlink or a hard-linked file.
export async function checkProjectWrite(file: string) {
  const { lstat } = await import("node:fs/promises")
  for (const entry of [path.dirname(file), file]) {
    const info = await lstat(entry).catch((error) => {
      if (entry === file && error.code === "ENOENT") return undefined
      throw error
    })
    if (info && (info.isSymbolicLink() || (info.isFile() && info.nlink > 1))) {
      throw Error("拒绝通过链接修改项目配置文件 " + entry)
    }
  }
}
