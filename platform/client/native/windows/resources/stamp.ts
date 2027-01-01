// Run this isolated, bundled build tool before signing. Its only inputs are
// the trusted executable template, public preset, RSA public key and base icon.
import { Data, NtExecutable, NtExecutableResource, Resource } from "resedit"
import { PNG } from "pngjs"
import { join } from "node:path"
import { appendFile, writeFile } from "node:fs/promises"

function icon(bytes: Buffer) {
  if (bytes.length < 57 || bytes.length > 131072 || bytes.readUInt32BE(8) !== 13 ||
      bytes.readUInt32BE(12) !== 0x49484452 || ![16, 20].every(p => bytes.readUInt32BE(p) >= 1 && bytes.readUInt32BE(p) <= 1024))
    throw Error("请提供不超过 128 KiB、边长不超过 1024 像素的 PNG。")
  for (let pos = 8; ; ) {
    const type = bytes.toString("ascii", pos + 4, pos + 8)
    pos += bytes.readUInt32BE(pos) + 12
    if (pos > bytes.length || type === "acTL") throw Error("请提供完整的静态 PNG。")
    if (type === "IEND") {
      if (pos !== bytes.length) throw Error("PNG 末尾有额外内容。")
      break
    }
  }
  const { width, height, data } = PNG.sync.read(bytes, { checkCRC: true })
  // Match the launcher's DPI-specific taskbar and tray frames.
  const sizes = [16, 20, 24, 32, 40, 48, 64, 96, 128, 256]
  const header = Buffer.alloc(6 + 16 * sizes.length)
  header.writeUInt16LE(1, 2)
  header.writeUInt16LE(sizes.length, 4)
  let offset = header.length
  const frames = sizes.map((n, index) => {
    // Bottom-up DIB plus monochrome AND mask for Explorer and NSIS.
    const stride = Math.ceil(n / 32) * 4
    const pixels = 4 * n * n
    const frame = Buffer.alloc(40 + pixels + stride * n)
    frame.writeUInt32LE(40)
    frame.writeUInt32LE(n, 4)
    frame.writeUInt32LE(n * 2, 8)
    frame.writeUInt16LE(1, 12)
    frame.writeUInt16LE(32, 14)
    frame.writeUInt32LE(pixels, 20)
    const scale = Math.max(width, height) / n
    // Box average in premultiplied alpha, preserving aspect ratio on a square canvas.
    const sample = Math.ceil(scale)
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const pixel = 40 + 4 * (y * n + x)
      let r = 0, g = 0, b = 0, a = 0
      for (let j = 0; j < sample; j++) for (let i = 0; i < sample; i++) {
        const sx = Math.floor((x + (i + 0.5) / sample - n / 2) * scale + width / 2)
        const sy = Math.floor((n / 2 - y - (j + 0.5) / sample) * scale + height / 2)
        if (sx < 0 || sy < 0 || sx >= width || sy >= height) continue
        const at = (sy * width + sx) * 4
        const alpha = data[at + 3]
        a += alpha
        r += data[at] * alpha
        g += data[at + 1] * alpha
        b += data[at + 2] * alpha
      }
      frame[pixel + 3] = Math.round(a / sample / sample)
      if (frame[pixel + 3]) {
        frame[pixel] = Math.round(b / a)
        frame[pixel + 1] = Math.round(g / a)
        frame[pixel + 2] = Math.round(r / a)
      } else frame[40 + pixels + y * stride + (x >> 3)] |= 128 >> (x % 8)
    }
    const at = 6 + index * 16
    header[at] = header[at + 1] = n & 255
    header.writeUInt16LE(1, at + 4)
    header.writeUInt16LE(32, at + 6)
    header.writeUInt32LE(frame.length, at + 8)
    header.writeUInt32LE(offset, at + 12)
    offset += frame.length
    return frame
  })
  return Buffer.concat([header, ...frames])
}

const [tools, work, desktop] = Bun.argv.slice(2)
const build = await Bun.file(join(work, "public.json")).json()
const { preset, version } = build
const name = preset?.brand.name || "OpenCode Prism"
const vendor = preset?.brand.vendor || name
// The same bundle is used by Windows, Docker and the offline kit. Derive
// every destination and the installer's definitions here, before any writes.
const stem = preset?.brand.filePrefix ?? ""
if (typeof stem !== "string" || (stem && !/^[A-Za-z][A-Za-z0-9_-]{0,31}$/.test(stem)) ||
    /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9]|uninst|uninstall|setup|bun|update|installer|prism-launcher|git|github|gitlab|vscode|idea|ssh|env|codex|claude|agents|package|tsconfig|jsconfig|composer|deno|node_modules|settings|config)$/i.test(stem))
  throw Error("文件名前缀不符合要求。")
const main = (stem || "Prism") + ".exe"
const base = stem || "opencode"
const names = {
  MAIN_EXE: main,
  DESKTOP_EXE: base + "-desktop.exe",
  DESKTOP_DLL: base + "-desktop.dll",
  CLI_EXE: base + "-cli.exe",
  CLI_VERSION: base + "-cli.version",
}
const files = {
  "opencode-desktop.exe": names.DESKTOP_EXE,
  "opencode-desktop.dll": names.DESKTOP_DLL,
  "opencode-cli.exe": names.CLI_EXE,
  "opencode-cli.version": names.CLI_VERSION,
}
await appendFile(join(work, "brand.nsh"), "\n" + Object.entries(names).map(([k,v]) => '!define ' + k + ' "' + v + '"\n').join(""))
await writeFile(join(work, "names.json"), JSON.stringify({main, files}))
const template = await Bun.file(join(tools, "prism-launcher.exe")).arrayBuffer()
const exe = NtExecutable.from(template)
if (exe.newHeader.fileHeader.machine !== 0x8664) throw Error("启动器必须为 Windows x64 版本。")
const resources = NtExecutableResource.from(exe)
if (resources.entries.some(entry => entry.type === 10 && entry.id === 101))
  throw Error("需要未打包的 Rust 启动器模板。")
const payload = new TextEncoder().encode(JSON.stringify(build))
resources.entries.push({ type: 10, id: 101, lang: 0, codepage: 0, bin: payload.buffer })
const info = Resource.VersionInfo.createEmpty()
info.lang = 2052
info.setFileVersion(version + ".0", 2052)
info.setProductVersion(version + ".0", 2052)
info.setStringValues({ lang: 2052, codepage: 1200 }, {
  ProductVersion: version, CompanyName: vendor, FileDescription: name, ProductName: name,
  OriginalFilename: main, InternalName: stem || "Prism", LegalCopyright: preset?.brand.copyright || vendor,
})
info.outputToResourceEntries(resources.entries)
let ico = Buffer.from(await Bun.file(join(tools, "prism.ico")).arrayBuffer())
for (const image of [preset?.logo, preset?.icon])
  if (image) ico = icon(Buffer.from(image.slice(22), "base64"))
await writeFile(join(work, "brand.ico"), ico)
const icons = Data.IconFile.from(ico.buffer.slice(ico.byteOffset, ico.byteOffset + ico.byteLength))
Resource.IconGroupEntry.replaceIconsForResource(resources.entries, 1, 0, icons.icons.map(x => x.data))
resources.outputResource(exe)
const binary = exe.generate()
const check = NtExecutableResource.from(NtExecutable.from(binary)).entries
const embedded = check.find(entry => entry.type === 10 && entry.id === 101)
if (!embedded || !Buffer.from(embedded.bin).equals(Buffer.from(payload)) || !check.some(e => e.type === 14))
  throw Error("启动器资源写入失败。")
await writeFile(join(work, "stage", main), new Uint8Array(binary))

// Stamp only the thin loader. The CLI carries a Bun archive, and the paired
// DLL retains upstream resources. Both are copied byte-for-byte under new names.
const loader = NtExecutable.from(await Bun.file(join(desktop, "opencode-desktop.exe")).arrayBuffer())
const shell = NtExecutableResource.from(loader)
shell.entries = shell.entries.filter(e => e.type !== 16 && e.type !== 3 && e.type !== 14)
info.setStringValues({ lang: 2052, codepage: 1200 }, {
  OriginalFilename: names.DESKTOP_EXE, InternalName: base + "-desktop", FileDescription: name + " 工作区",
})
info.outputToResourceEntries(shell.entries)
Resource.IconGroupEntry.replaceIconsForResource(shell.entries, 1, 0, icons.icons.map(x => x.data))
shell.outputResource(loader)
await writeFile(join(work, "loader.exe"), new Uint8Array(loader.generate()))
