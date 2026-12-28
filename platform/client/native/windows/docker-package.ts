// Linux cross-build. Compile the same WPF sources and NSIS script without executing Windows binaries.
import { createPrivateKey, createPublicKey } from "node:crypto"
import { copyFile, mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import { dirname, join } from "node:path"
import { parseArgs } from "node:util"
import { regular, validVersion, validBrand, releaseKey } from "../../../release"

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
const setup = join(work, "Prism-Installer.exe")

async function execute(command: string[]) {
  const proc = Bun.spawn(command, { cwd: work, stdin: "ignore", stdout: "inherit", stderr: "inherit" })
  if ((await proc.exited) !== 0) throw Error("打包工具执行失败")
}

// Mono returns empty strings for NSIS version resources. Check the UTF-16 StringFileInfo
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

// Only the validated name, vendor and copyright become literals in C# and NSIS.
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
await regular(args.preset!, 524288)
const data = await Bun.file(args.preset!).json()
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
fields(data.brand, ["id", "name", "subtitle", "accent", "vendor", "copyright"])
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
const embedded = Buffer.from(JSON.stringify(data)).toString("base64")

console.log("PRISM_STAGE=brand")
let icon = join(tools, "prism.ico")
for (const image of [data.logo, data.icon]) {
  if (image === "") continue
  if (
    typeof image !== "string" ||
    image.length > 175000 ||
    !/^data:image\/png;base64,[a-zA-Z0-9+/]+={0,2}$/.test(image)
  )
    throw Error("软件图标格式不正确")
  icon = join(work, "brand.ico")
  await writeFile(join(work, "brand.png"), Buffer.from(image.slice(22), "base64"))
  await execute(["mono", "/opt/icon.exe", join(work, "brand.png"), icon])
}
const signature = "prism-windows-x64-v2/" + channel + "/" + brand.id
const defs = { APP: app, BRAND_ID: brand.id, VENDOR: vendor, COPYRIGHT: copyright, SIGNATURE_ID: signature }
await writeFile(
  join(work, "brand.nsh"),
  "\ufeff" +
    Object.entries(defs)
      .map(([k, v]) => "!define " + k + ' "' + v + '"')
      .join("\n") +
    "\n",
)
const attributes = {
  Title: app,
  Description: app,
  Product: app,
  Company: vendor,
  Copyright: copyright,
  FileVersion: version + ".0",
  InformationalVersion: version,
}
const constants = {
  Version: version,
  Channel: channel,
  BrandId: brand.id,
  Preset: embedded,
  Modulus: modulus,
  Exponent: exponent,
}
const metadata = [
  ...Object.entries(attributes).map(([k, v]) => "[assembly: System.Reflection.Assembly" + k + '(@"' + v + '")]'),
  "static class Build {",
  ...Object.entries(constants).map(([k, v]) => "public const string " + k + ' = "' + v + '";'),
  "}",
]
await writeFile(join(work, "Build.cs"), metadata.join("\n"))
console.log("PRISM_STAGE=compile")
await mkdir(stage)
const refs = [
  "mscorlib",
  "System",
  "System.Core",
  "System.Drawing",
  "System.Windows.Forms",
  "System.Security",
  "System.Xml",
  "System.Xaml",
  "System.Web.Extensions",
  "WindowsBase",
  "PresentationCore",
  "PresentationFramework",
  "Microsoft.CSharp",
]
await execute([
  "mcs",
  "-noconfig",
  "-nostdlib",
  "-target:winexe",
  "-platform:x64",
  "-optimize+",
  ...refs.map((r) => "-r:/opt/refs/" + r + ".dll"),
  "-resource:" + join(src, "Login.xaml") + ",Login.xaml",
  "-win32icon:" + icon,
  "-out:" + join(stage, "Prism.exe"),
  ...[
    "Prism.cs",
    "Login.cs",
    "Managed.cs",
    "Branding.cs",
    "IconFile.cs",
    "WorkspaceUpdate.cs",
    "UpdateSession.cs",
    "DeviceSession.cs",
  ].map((f) => join(src, f)),
  "Build.cs",
])
console.log("PRISM_STAGE=stage")
const files = ["Prism.exe"]
async function include(root: string, file: string, folder: string) {
  const dest = join(folder, file)
  await mkdir(dirname(join(stage, dest)), { recursive: true })
  await copyFile(join(root, file), join(stage, dest))
  files.push(dest)
}
const desktop = join(tools, "desktop")
for (const file of [
  "opencode-desktop.exe",
  "opencode-desktop.dll",
  "opencode-cli.exe",
  "opencode-cli.version",
  "LICENSE",
  "THIRD_PARTY_NOTICES.md",
])
  await include(desktop, file, "desktop")
if (await Bun.file(join(desktop, "notification-icon.png")).exists())
  await include(desktop, "notification-icon.png", "desktop")
for (const f of await readdir(join(desktop, "i18n"))) {
  if (/^[a-z0-9_-]+\.(txt|spans)$/i.test(f)) await include(desktop, "i18n/" + f, "desktop")
}
for (const file of ["bun.exe", "BUN-LICENSE.md"]) await include(tools, file, "runtime")
for (const file of [
  "account.ts",
  "oauth.ts",
  "opencode.ts",
  "variants/index.js",
  "office/index.js",
  "native/main.ts",
  "native/layout.ts",
  "native/rune/init.js",
  "native/rune/layout.js",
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
  "-DVERSION=" + version,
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
])
