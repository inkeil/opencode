# OpenCode Prism Windows x64 打包

在仓库根目录用 64 位 PowerShell 7.2 或更新版本运行。构建机需要 Windows 自带的 .NET Framework 4.x C# 编译器（`Framework64\v4.0.30319\csc.exe`）。首次准备工具还需要支持 Zstandard 和 LZMA 的 `bsdtar.exe`。工具准备示例要求 `bsdtar --version` 包含 `libzstd` 和 `liblzma`。部分 Windows 自带的 `tar.exe` 无法解压下面的 NSIS 包。遇到此情况可用 7-Zip 解压同一个已校验的归档，再核对 `makensis.exe` 的哈希。

## 已准备工具时

`-Tools` 指向独立的构建目录，`-Output` 指向要生成的安装包。构建目录应包含以下文件。

```text
desktop/
  opencode-desktop.exe
  opencode-desktop.dll
  opencode-cli.exe
  opencode-cli.version
  i18n/、通知图标、LICENSE 和 THIRD_PARTY_NOTICES.md
bun.exe
BUN-LICENSE.md
nsis/
  makensis.exe 及其 Include、Plugins、Stubs 等配套目录
prism.ico
```

```powershell
$tools = Join-Path (Split-Path -Parent (Get-Location).Path) '.prism-win-267'
$out = Join-Path (Split-Path -Parent (Get-Location).Path) 'OpenCode-Prism-2.6.7-windows-x64-setup.exe'
pwsh -NoProfile -File .\platform\client\native\windows\package.ps1 -Tools $tools -Output $out
if ($LASTEXITCODE -ne 0) { throw "打包失败，退出码 $LASTEXITCODE" }
```

脚本读取 `desktop\opencode-cli.version`，核对 `opencode-cli.exe --version`、仓库根 `package.json` 的版本和 Bun 版本，再编译 `Prism.cs` 和 `Login.cs`，将 WPF 页面 `Login.xaml` 作为资源嵌入 `Prism.exe`。CLI 的版本检查也会写日志，脚本为它单独设置 XDG 目录。每次构建都会打印并保留 `STAGE=<Tools>\build-<GUID>\stage`，可直接运行该目录的 `Prism.exe` 验证。`files.nsh` 与 `stage` 同级，按构建时的实际清单逐一卸载文件、移除空目录。成功后核对终端的 `OUTPUT` 和 `SHA256`。

`desktop` 会整体打包，只能放解压出的官方程序文件。平台代码通过 `package.ps1` 的 `$sources` 白名单复制，包含 `client\oauth.ts`、账号与模型接入、原生启动器和插件。新版安装包不再带本机演示服务。请检查 `stage` 中没有服务端源码、个人账号文件、平台数据库、密钥或构建机上的配置。安装程序和启动器未签名。每次重打包都要重新核对成品哈希。

先按[平台登录与授权说明](../../../README.md#登录与授权)部署支持授权码和 PKCE 的服务端与控制台，再分发客户端。GitHub 和通用 OAuth 2.0 的应用凭据只在控制台配置。增删或启停快捷登录方式无需重打客户端。浏览器回调使用本机随机端口，无需注册自定义 URI 协议。

## 从零准备 2.6.7

下面各段在同一个 PowerShell 会话内依次运行。使用一个新的工具目录，避免把上次版本的文件打进包内。已有上节列出的完整输入时可直接打包。

```powershell
$ErrorActionPreference = 'Stop'
$tools = Join-Path (Split-Path -Parent (Get-Location).Path) '.prism-win-267'
$null = New-Item -ItemType Directory -Path $tools
$null = New-Item -ItemType Directory -Path "$tools\desktop", "$tools\nsis"
function Assert-PrismHash([string]$Path, [string]$Sha256) {
    if ((Get-FileHash -LiteralPath $Path -Algorithm SHA256).Hash -ne $Sha256) {
        throw "SHA-256 不匹配，请停止打包并核对来源 $Path"
    }
}
```

### 原生桌面与 CLI

取 [OpenCode v2.6.7 官方发布](https://github.com/anomalyco/opencode/releases/tag/v2.6.7) 中的 Windows x64 安装器。下列代码只读取内嵌的 `.tar.zst`，不执行上游安装器。先检查完整 EXE，再校验截取的压缩包。偏移量和长度只适用于这里的 EXE 哈希。

```powershell
$exe = "$tools\opencode-desktop-win-x64.exe"
$payload = "$tools\desktop.tar.zst"
Invoke-WebRequest -Uri 'https://github.com/anomalyco/opencode/releases/download/v2.6.7/opencode-desktop-win-x64.exe' -OutFile $exe
Assert-PrismHash $exe 'a1c01f9824289eab1dbf34abcf0baf4c96d2bfcca121eb4f81ae53109b0c120c'
$reader = [IO.BinaryReader]::new([IO.File]::OpenRead($exe))
try {
    $reader.BaseStream.Position = 774818
    [IO.File]::WriteAllBytes($payload, $reader.ReadBytes(165398227))
} finally {
    $reader.Dispose()
}
Assert-PrismHash $payload '3c855acb106e07dd25f38dce29c95c537a5a95311ff3f5ab32df5bdb0a15c564'
bsdtar -xf $payload -C "$tools\desktop"
if ($LASTEXITCODE -ne 0) { throw '桌面包解压失败' }
Assert-PrismHash "$tools\desktop\opencode-cli.exe" '28499b3e75eacb560f2c0ddfa83426a74aa9341b5ee589416adaf69ce6a229bb'
Assert-PrismHash "$tools\desktop\opencode-desktop.exe" '660ff1da85e1b54b0520412613bdb7a7b9e60871d352dae731da25f560ad0283'
Assert-PrismHash "$tools\desktop\opencode-desktop.dll" '416c744c9722356dee1b3168d9825300a37ed3525d3ed06838493d57af6a4c1d'
```

### Bun、NSIS 和图标

使用 npm 的 `@oven/bun-windows-x64`、[对应版本的 Bun 许可证](https://github.com/oven-sh/bun/blob/bun-v1.4.4/LICENSE.md) 和 [electron-builder-binaries 分发的 NSIS](https://github.com/electron-userland/electron-builder-binaries/releases/tag/nsis-3.0.4.1)。这里的 NSIS 校验值来自本次使用的归档。Bun 额外对照 npm 发布的 SHA-512 完整性值。

```powershell
$dist = (Invoke-RestMethod -Uri 'https://registry.npmjs.org/@oven%2fbun-windows-x64/1.4.4').dist
Invoke-WebRequest -Uri $dist.tarball -OutFile "$tools\bun.tgz"
Assert-PrismHash "$tools\bun.tgz" '2fa598bc6c8d20440929f9c18b6363c15323274dc0fc5031e33ea209e687121c'
$hash = (Get-FileHash -Algorithm SHA512 -LiteralPath "$tools\bun.tgz").Hash
$integrity = 'sha512-' + [Convert]::ToBase64String([Convert]::FromHexString($hash))
if ($integrity -cne $dist.integrity) { throw 'Bun 完整性检查失败' }
bsdtar -xf "$tools\bun.tgz" -C $tools --strip-components=2 package/bin/bun.exe
if ($LASTEXITCODE -ne 0) { throw 'Bun 解压失败' }
Assert-PrismHash "$tools\bun.exe" 'cb1d8e6564e655e49d30cead359750a1cbbd12f42651caa4b62244d7bd93c244'
Invoke-WebRequest -Uri 'https://raw.githubusercontent.com/oven-sh/bun/bun-v1.4.4/LICENSE.md' -OutFile "$tools\BUN-LICENSE.md"
Assert-PrismHash "$tools\BUN-LICENSE.md" '362fe32c954ec829240bd7429c53d705eef08c6bfa45ffc2d02005f857cba4dd'

Invoke-WebRequest -Uri 'https://github.com/electron-userland/electron-builder-binaries/releases/download/nsis-3.0.4.1/nsis-3.0.4.1.7z' -OutFile "$tools\nsis.7z"
Assert-PrismHash "$tools\nsis.7z" '9877df902530f96357d13a7a31ae2b9df67f48b11ffc9a1700a7c961574ec5fa'
bsdtar -xf "$tools\nsis.7z" -C "$tools\nsis"
if ($LASTEXITCODE -ne 0) { throw 'NSIS 解压失败' }
Assert-PrismHash "$tools\nsis\makensis.exe" 'f2b2b7726ac0d4e720dff52bfca11a5518d550fc75ed34a48dc47921527293f0'
Copy-Item -LiteralPath '.\packages\desktop\apps\desktop\assets\icon-dev\icon.ico' -Destination "$tools\prism.ico"
```

运行第一节的打包命令，保持 `$tools` 指向刚准备好的目录。NSIS 自身输出的 `x86-unicode` 指安装向导，`Prism.exe` 和随包分发的程序是 x64。

## 安装与验收

- 双击安装包，默认安装在 `%LOCALAPPDATA%\Programs\OpenCode Prism`。用户可选空目录，升级时使用原目录。退出正在运行的客户端及后台任务后再升级。
- 静默安装用下方命令。`/D=` 必须是最后一个参数，使用绝对路径，即使路径有空格也不要再给目录加内层引号。静默模式不启动客户端。
- 从桌面或开始菜单打开 OpenCode Prism，确认首屏只有服务地址和「在浏览器中登录」入口。在服务地址中填写与 `PLATFORM_ORIGIN` 一致的地址。确认「重新打开浏览器」「复制授权链接」和「取消登录」可用，取消或拒绝后能从客户端重试。
- 在本机浏览器核对平台和账号，点击「允许授权」。返回启动器检查工作区、模型和用量。升级安装时，用相同的平台地址、平台邮箱和工作区核对原有对话。旧版 HTTP 控制台首次使用需重新登录。
- 有授权模型、有效套餐及余额时，点击「进入 OpenCode」，输入 `/prism` 检查用量与退出登录。确认退出后返回启动器。验证问答会调用配置的模型并可能产生费用。
- 按[项目与工作模式](../../README.md#项目与工作模式)验证两个项目下的历史对话、底部项目切换和模式切换。点模板检查只填草稿，切换模式应保留文字。确认设置中的精简布局、图标颜色和任务模板开关生效，重启后保持选择。
- 通过 Windows“已安装的应用”卸载，或关闭客户端后执行安装目录内的 `Uninstall.exe /S`。核对两处快捷方式已移除，`%LOCALAPPDATA%\OpenCode Prism\User Data` 与用户项目保留。不要将用户目录或数据库交付给其他人。

```powershell
$destination = Join-Path $env:LOCALAPPDATA 'Programs\OpenCode Prism'
$install = Start-Process -FilePath $out -ArgumentList "/S /D=$destination" -WindowStyle Hidden -Wait -PassThru
if ($install.ExitCode -ne 0) { throw "安装失败，退出码 $($install.ExitCode)" }
```

## 同步上游后

先按 [上游同步说明](../../../UPSTREAM.md) 核对所用提交和根版本号。为新版本新建工具目录。优先使用同版本官方已校验的 Windows x64 便携归档，直接解压至 `desktop`。若改从安装器提取，参考 [上游打包脚本](../../../../packages/desktop/apps/installer/scripts/package.ps1) 重新确认内嵌归档的边界和校验值，不复用 2.6.7 的偏移。同步核对 Bun 版本、许可证、CLI 参数、桌面插件接口及 `$sources`。打包后至少复验全新安装、浏览器授权、原目录升级后恢复历史和保留数据卸载。
