// Stamp the shared Rust launcher template without running Windows binaries.
import { createPrivateKey, createPublicKey } from "node:crypto"
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import { basename, dirname, join } from "node:path"
import { parseArgs } from "node:util"
import { installerName, regular, validVersion, validBrand, releaseKey } from "../../../release"
import { verifyAstGrep } from "./ast-grep"
import { verifyBrowse } from "./browse"

const { values: args } = parseArgs({
  args: Bun.argv.slice(2),
  options: {
    tools: { type: "string" },
    private: { type: "string" },
    preset: { type: "string" },
    work: { type: "string" },
    out: { type: "string" },
  },
})
const src = import.meta.dir
const platform = join(src, "../../..")
const work = args.work!
const tools = args.tools!
const stage = join(work, "stage")

async function execute(command: string[]) {
  const proc = Bun.spawn(command, { cwd: work, stdin: "ignore", stdout: "inherit", stderr: "inherit" })
  if ((await proc.exited) !== 0) throw Error("打包工具执行失败")
}

// Check the UTF-16 StringFileInfo
// records written by setup.nsi in the installer stub, before signing the compressed payload.
async function verifyInstaller(file: string, expected: Record<string, string>) {
  const stub = Buffer.from(
    await Bun.file(file)
      .slice(0, 2 * 1024 ** 2)
      .arrayBuffer(),
  )
  const start = stub.indexOf(Buffer.from("VS_VERSION_INFO\0", "utf16le")) - 6
  if (start < 0 || stub.readUInt32LE(start + 40) !== 0xfeef04bd) throw Error("安装包版本资源无效")
  const resource = stub.subarray(start, start + stub.readUInt16LE(start))
  for (const [name, value] of Object.entries(expected)) {
    const key = Buffer.from(name + "\0", "utf16le")
    const at = resource.indexOf(key)
    // Version string values start on a DWORD boundary after the null-terminated key.
    const offset = (at + key.length + 3) & ~3
    const bytes = Buffer.from(value + "\0", "utf16le")
    if (
      at < 6 ||
      resource.readUInt16LE(at - 4) * 2 !== bytes.length ||
      !resource.subarray(offset, offset + bytes.length).equals(bytes)
    )
      throw Error("安装包版本、产品或通道不匹配")
  }
}

function fields(value: unknown, names: string[]) {
  if (
    !value ||
    typeof value !== "object" ||
    Object.keys(value).length !== names.length ||
    !names.every((name) => Object.hasOwn(value, name))
  )
    throw Error("预置配置字段不正确")
}

// Only the validated name, vendor and copyright become literals in NSIS.
function label(value: unknown, limit: number) {
  if (
    typeof value !== "string" ||
    value.length > limit ||
    /[\x00-\x1f\x7f\u0085\u2028-\u202e\u2066-\u2069]/.test(value)
  )
    throw Error("品牌文字类型、长度或字符不正确")
  return value
}

console.log("PRISM_STAGE=validate")
const coding = await verifyAstGrep(tools)
const browser = await verifyBrowse(tools)
await regular(args.preset!, 524288)
const data = await Bun.file(args.preset!).json()
// Only the old updater needs a higher, separately signed installer. The
// application and the saved preset have the same version as the standard build.
const migration = data.migration === true
if (migration) {
  if (data.version !== "2.6.19" || data.channel !== "stable") throw Error("迁移包版本不正确")
  delete data.migration
}
fields(data, [
  "schema",
  "platform",
  "brand",
  "logo",
  "icon",
  "origin",
  "allowServerChange",
  "version",
  "channel",
  "config",
])
const optional = Object.hasOwn(data.brand ?? {}, "filePrefix") ? ["filePrefix"] : []
fields(data.brand, ["id", "name", "subtitle", "accent", "vendor", "copyright", ...optional])
for (const k of optional) label(data.brand[k], 32)
fields(data.config, ["showTemplates", "showQuickStart", "colorIcons"])
const { brand, version, channel, origin } = data
const url = new URL(origin)
if (
  data.schema !== 1 ||
  data.platform !== "windows-x64" ||
  !validVersion(version) ||
  (channel !== "stable" && channel !== "beta") ||
  typeof brand.id !== "string" ||
  !validBrand(brand.id) ||
  typeof brand.accent !== "string" ||
  !/^#[0-9a-f]{6}$/i.test(brand.accent) ||
  url.origin !== origin ||
  origin.length > 2048 ||
  !(url.protocol === "https:" || (url.protocol === "http:" && ["localhost", "127.0.0.1"].includes(url.hostname))) ||
  ![data.allowServerChange, ...Object.values(data.config)].every((v) => typeof v === "boolean")
)
  throw Error("版本、品牌、地址或策略不正确")
label(brand.subtitle, 90)
const app = label(brand.name, 36)
const vendor = label(brand.vendor, 64) || app
const copyright = label(brand.copyright, 120) || vendor
if (
  !app ||
  /^[. ]|[. ]$|[\\/:*?"<>|$!]|^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\.|$)/i.test(app) ||
  /[$!"]/.test(vendor + copyright)
)
  throw Error("品牌文字包含 Windows 不支持的字符")
const pub = createPublicKey(createPrivateKey(await readFile(args.private!)))
const key = releaseKey(String(pub.export({ type: "spki", format: "pem" }))).export({ format: "jwk" })
const modulus = Buffer.from(key.n!, "base64url").toString("base64")
const exponent = Buffer.from(key.e!, "base64url").toString("base64")


console.log("PRISM_STAGE=brand")
const icon = join(work, "brand.ico")
for (const image of [data.logo, data.icon]) {
  if (image === "") continue
  if (
    typeof image !== "string" ||
    image.length > 175000 ||
    !/^data:image\/png;base64,[a-zA-Z0-9+/]+={0,2}$/.test(image)
  )
    throw Error("软件图标格式不正确")
}
const signature = "prism-windows-x64-v" + (migration ? 2 : 3) + "/" + channel + "/" + brand.id
const defs = { APP: app, BRAND_ID: brand.id, VENDOR: vendor, COPYRIGHT: copyright, SIGNATURE_ID: signature }
await writeFile(
  join(work, "brand.nsh"),
  "\ufeff" +
    Object.entries(defs)
      .map(([k, v]) => "!define " + k + ' "' + v + '"')
      .join("\n") +
    "\n",
)
console.log("PRISM_STAGE=compile")
await mkdir(stage)
if (migration) data.version = "1.0.0"
await writeFile(join(work, "public.json"), JSON.stringify({
  version: data.version, channel, brandId: brand.id, preset: data, origin, modulus, exponent,
}))
const desktop = join(tools, "desktop")
await execute([process.execPath, "--no-env-file", join(tools, "stamp.js"), tools, work, desktop])
const names = await Bun.file(join(work, "names.json")).json()
// stamp.js has validated the prefix and generated the launcher filename.
const setup = join(
  work,
  brand.filePrefix ? installerName(basename(names.main, ".exe"), version, channel) : "Prism-Installer.exe",
)
console.log("PRISM_STAGE=stage")
const files = [names.main]
async function include(root: string, file: string, folder: string) {
  const dest = join(folder, root === desktop ? (names.files[file] ?? file) : file)
  await mkdir(dirname(join(stage, dest)), { recursive: true })
  const source = root === desktop && file === "opencode-desktop.exe" ? join(work, "loader.exe") : join(root, file)
  await copyFile(source, join(stage, dest))
  files.push(dest)
}
for (const file of [
  "opencode-desktop.exe",
  "opencode-desktop.dll",
  "opencode-cli.exe",
  "opencode-cli.version",
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
])
  await include(desktop, file, "desktop")
const notification = data.icon || data.logo
if (notification) {
  const path = join("desktop", "notification-icon.png")
  await writeFile(join(stage, path), Buffer.from(notification.slice(22), "base64"))
  files.push(path)
} else if (await Bun.file(join(desktop, "notification-icon.png")).exists()) {
  await include(desktop, "notification-icon.png", "desktop")
}
for (const f of await readdir(join(desktop, "i18n"))) {
  if (/^[a-z0-9_-]+\.(txt|spans)$/i.test(f)) await include(desktop, "i18n/" + f, "desktop")
}
for (const file of ["bun.exe", "BUN-LICENSE.md", ...coding, ...browser]) await include(tools, file, "runtime")
for (const file of [
  "account.ts",
  "oauth.ts",
  "opencode.ts",
  "model-response.ts",
  "model-order.ts",
  "personal.ts",
  "variants/index.js",
  "office/index.js",
  "history/index.js",
  "history/topic.js",
  "remote-models.ts",
  "remote/index.js",
  "skills.ts",
  "center.ts",
  "coding/index.js",
  "native/main.ts",
  "native/layout.ts",
  "native/rune/init.js",
  "native/rune/layout.js",
  "native/rune/personal.js",
  "native/rune/center.js",
  "native/rune/history.js",
  "native/rune/servers.js",
  "native/rune/remote.js",
  "native/rune/plugin.toml",
])
  await include(platform, "client/" + file, "platform")
const folders = new Set<string>()
for (const f of files) for (let dir = dirname(f); dir !== "."; dir = dirname(dir)) folders.add(dir)
function removal(cmd: string, path: string) {
  return cmd + ' "$INSTDIR\\' + path.replaceAll("/", "\\") + '"'
}
await writeFile(
  join(work, "files.nsh"),
  "\ufeff" +
    [
      ...files.map((f) => removal("Delete", f)),
      "IfErrors failed",
      ...[...folders]
        .sort()
        .reverse()
        .map((f) => removal("RMDir", f)),
    ].join("\n") +
    "\n",
)

console.log("PRISM_STAGE=package")
await execute([
  "makensis",
  "-V2",
  "-INPUTCHARSET",
  "UTF8",
  "-DSTAGE=" + stage,
  "-DOUT=" + setup,
  "-DVERSION=" + data.version,
  ...(migration ? ["-DLEGACY_UPGRADE=" + version] : []),
  "-DCHANNEL=" + channel,
  "-DICON=" + icon,
  join(src, "setup.nsi"),
])
await verifyInstaller(setup, { ProductName: app, ProductVersion: version, Comments: signature })
console.log("PRISM_STAGE=sign")
await execute([
  process.execPath,
  "--no-env-file",
  join(platform, "release.ts"),
  "--file",
  setup,
  "--key",
  args.private!,
  "--version",
  version,
  "--channel",
  channel,
  "--dir",
  args.out!,
  "--brand",
  brand.id,
  ...(migration ? ["--migration"] : []),
])
