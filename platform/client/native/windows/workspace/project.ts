// Apply to a disposable monorepo copy before bundling the CLI. Upstream
// system/global config, managed policy, personal overlays and OPENCODE_CONFIG
// keep their original names and precedence.
import { join, resolve } from "node:path"
import { realpath } from "node:fs/promises"

type Change = [before: string, after: string]
const header = 'import * as PrismProject from "@opencode/util/prism-project"'

export async function applyProject(root: string) {
  const packages = await realpath(join(root, "packages"))
  const source = resolve(import.meta.dir, "../../../../../packages")
  if (packages === await realpath(source).catch(() => source)) {
    throw Error("项目配置补丁只能用于独立构建副本。")
  }
  const files = new Map<string, string>()
  async function patch(name: string, changes: Change[], marker = header) {
    const file = join(packages, name)
    const original = await Bun.file(file).text()
    let code = original.replaceAll("\r\n", "\n")
    if (code.startsWith(marker + "\n")) {
      if (changes.every(([, after]) => code.includes(after))) return
      throw Error("项目配置补丁不完整，请使用全新的构建目录。" + name)
    }
    for (const [before, after] of changes) {
      const parts = code.split(before)
      if (parts.length !== 2) throw Error("请检查上游项目配置实现 " + name + " → " + before)
      code = parts.join(after)
    }
    const text = marker + "\n" + code
    files.set(file, original.includes("\r\n") ? text.replaceAll("\n", "\r\n") : text)
  }

  // The managed CLI must not load Console credentials, remote policies or
  // skills into a Prism workspace, even if an earlier build saved a login.
  await patch("core/src/plugin/provider/opencode.ts", [
    ['  effect: Effect.fn(function* (ctx) {', '  effect: Effect.fn(function* (ctx) {\n    if (process.env.PRISM_MANAGED_WORKSPACE === "1") return'],
  ], "// Prism workspace account policy")

  await patch("core/src/config/discovery.ts", [
    ['".opencode", ...names.toReversed()', "...PrismProject.dirs.toReversed(), ...PrismProject.names.toReversed()"],
    ['[".agents", ".claude", ".opencode"].includes', '[".agents", ".claude", ...PrismProject.dirs].includes'],
    ['path.basename(entry.item) === ".opencode"', "PrismProject.dirs.includes(path.basename(entry.item))"],
  ])
  // Keep the full set of paths in Sources for watches, including nonexistent
  // aliases, even when both names currently point at the same file or folder.
  await patch("core/src/config.ts", [
    [
      "const loadDirectory = Effect.fnUntraced(function* (directory: AbsolutePath, references: Set<string>) {",
      `const projectPaths = <T extends string>(files: readonly T[]) => Effect.gen(function* () {
        if (!PrismProject.prefix) return files
        const targets = yield* Effect.forEach(files, (file) => fs.resolve(file), { concurrency: "unbounded" })
        return PrismProject.unique(files, targets)
      })
      const loadDirectory = Effect.fnUntraced(function* (directory: AbsolutePath, references: Set<string>, allowed?: Set<string>) {
        const filenames = allowed
          ? PrismProject.names.filter((name) => allowed.has(path.join(directory, name)))
          : ConfigDiscovery.names`,
    ],
    ["Effect.forEach(ConfigDiscovery.names, (file) =>", "Effect.forEach(filenames, (file) =>"],
    [
      "const direct = yield* Effect.forEach(sources.direct,",
      `const directories = yield* projectPaths(sources.project.filter((root) => root.present).map((root) => root.path))
        const allowed = PrismProject.prefix ? new Set(yield* projectPaths([
          ...sources.direct,
          ...directories.flatMap((root) => PrismProject.names.map((name) => path.join(root, name))),
        ])) : undefined
        const directPaths = allowed ? sources.direct.filter((file) => allowed.has(file)) : sources.direct
        const direct = yield* Effect.forEach(directPaths,`,
    ],
    [
      "sources.project.filter((root) => root.present),\n          (root) => loadDirectory(root.path, references),",
      "directories,\n          (directory) => loadDirectory(directory, references, allowed),",
    ],
  ])
  await patch("core/src/config/watch.ts", [
    [
      "...roots.flatMap((root) => ConfigDiscovery.names.map((name) => path.join(root, name))),",
      `...roots.flatMap((root) => ConfigDiscovery.names.map((name) => path.join(root, name))),
      ...sources.project.flatMap((root) => PrismProject.names.slice(2).map((name) => path.join(root.path, name))),`,
    ],
  ])
  await patch("core/src/config/plugin/source.ts", [
    ['path.basename(root) === ".opencode"', "PrismProject.dirs.includes(path.basename(root))"],
  ])
  await patch("cli/src/commands/handlers/mcp/add.ts", [
    ["resolveConfigPath(input.global ? global.config : process.cwd())", "resolveConfigPath(input.global ? global.config : process.cwd(), input.global)"],
    [
      "yield* Effect.promise(() => write(configPath, input.name, server))",
      `if (!input.global && PrismProject.prefix) {
      yield* Effect.promise(() => PrismProject.checkProjectWrite(configPath))
    }
    yield* Effect.promise(() => write(configPath, input.name, server))`,
    ],
    [
      "resolveConfigPath(directory: string) {\n  const candidates = [",
      `resolveConfigPath(directory: string, global = false) {
  const branded = !global && PrismProject.prefix
  const candidates = branded ? PrismProject.writeCandidates(directory) : [`,
    ],
    ["return candidates[0]", 'return branded ? path.join(directory, branded + ".json") : candidates[0]'],
  ])

  if (await Bun.file(join(packages, "tui/src/util/config-directories.ts")).exists()) {
    await patch("tui/src/util/config-directories.ts", [
      ['...ancestors(cwd).map((directory) => path.join(directory, ".opencode"))', "...ancestors(cwd).flatMap(PrismProject.roots)"],
      ['.map((directory) => path.join(directory, ".opencode"))', ".flatMap(PrismProject.roots)"],
    ])
    await patch("tui/src/plugin/discovery.ts", [
      ['const projectConfig = path.join(projectDirectory, ".opencode")', "const projectConfig = PrismProject.roots(projectDirectory)"],
      ["directory === projectConfig", "projectConfig.includes(directory)"],
    ])
  }

  const helper = join(packages, "util/src/prism-project.ts")
  const names = await Bun.file(join(import.meta.dir, "project-names.ts")).text()
  if (await Bun.file(helper).exists() && (await Bun.file(helper).text()) !== names) {
    throw Error("上游已存在同名文件 " + helper)
  }
  files.set(helper, names)
  for (const [file, source] of files) await Bun.write(file, source)
}

if (import.meta.main) {
  if (!Bun.argv[2]) throw Error("请指定 CLI 独立构建副本目录。")
  await applyProject(Bun.argv[2])
}
