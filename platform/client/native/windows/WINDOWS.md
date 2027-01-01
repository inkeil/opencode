# 数智黄淮（Smart Huanghuai）Windows x64 打包

在仓库根目录用 64 位 PowerShell 7.2 或更新版本运行。首次构建启动器需要与上游一致的 Rust MSVC 工具链、Visual Studio C++ 生成工具、Windows SDK 和 Bun。使用已生成的工具包时无需安装 Rust。首次准备工具还需要支持 Zstandard 和 LZMA 的 `bsdtar.exe`。工具准备示例要求 `bsdtar --version` 包含 `libzstd` 和 `liblzma`。部分 Windows 自带的 `tar.exe` 无法解压下面的 NSIS 包。遇到此情况可用 7-Zip 解压同一个已校验的归档，再核对 `makensis.exe` 的哈希。

## 准备 ast-grep 和 Browse

在联网准备阶段，设置好下文的 `$win` 和 `$tools` 后运行以下命令。`ast-grep.exe` 与 `AST-GREP-LICENSE` 放在工具目录，[Browse 0.5.4](https://github.com/anomalyco/browse/releases/tag/v0.5.4) 的 `browse.exe` 与 `BROWSE-LICENSE` 放在本仓库忽略的 `prebuilt/`。该版本支持桌面内置浏览器的 `/in-app` 连接。

```powershell
& "$tools/bun.exe" --no-env-file "$win/ast-grep.ts" --download $tools
& "$tools/bun.exe" --no-env-file "$win/ast-grep.ts" --verify $tools
& "$tools/bun.exe" --no-env-file "$win/browse.ts" --download "$win/prebuilt"
& "$tools/bun.exe" --no-env-file "$win/browse.ts" --verify "$win/prebuilt"
```

Docker 构建镜像时下载 ast-grep，从 `prebuilt/` 复制 Browse。离线工具包将两组文件都放进 `tools/`。Windows 与 Docker 每次打包均离线核对固定版本的 SHA-256，校验失败时停止。更新版本时同步核对安装归档、可执行文件与许可文件的摘要。两组文件都会安装到客户端 `runtime/` 下。外部浏览器如需扩展，仍需用户自行确认安装和配对。

安装包包含 Browse 工具，内置浏览器还需要匹配的引擎。首次使用时如果本机没有缓存，需能访问上游下载服务。此版 Windows 桌面要求引擎修订号 79。仅当默认稳定通道返回的修订号低于 79 时，才尝试读取同一上游的开发通道清单。仍由上游代码检查版本、撤销列表和 Windows 签名。自定义下载源不会触发该回退。部署到断网环境前，请在目标环境验证引擎已就绪。

## 准备 Rust 启动器和中文工作区

简体中文下，工作区会把模型的内容过滤、上下文过长、限流和超时等错误显示为中文，覆盖新旧会话、重试提示和桌面通知。提示来自 `locales/model-errors.rs`，只影响显示，保留原始错误和结束原因，也不会触发重试。更新这部分后请重新运行 `Build-Workspace.ps1` 并更新构建节点的工作区模板，沿用旧 DLL 的安装包无法显示新提示。

先按下文准备桌面运行时、Bun、NSIS 和默认图标。启动器源码集中在 `launcher/`，窗口复用上游 `opencode-ui` 和同一版本的 Rune。托盘、快捷方式、窗口图标和 DPAPI 使用 Windows 原生接口。`platform/client/native/main.ts` 继续负责浏览器授权、账号和工作区协议。

在仓库根目录运行以下命令。`$tools` 是已经准备好上游客户端和 Bun 的目录。请为首次 Rust 构建留出充足空间，示例将两个构建缓存放到仓库旁的独立目录。

```powershell
$win = './platform/client/native/windows'
$tools = Join-Path (Split-Path -Parent (Get-Location).Path) '.prism-win-267'
$cache = Join-Path (Split-Path -Parent (Get-Location).Path) '.prism-rust'
& "$win/Build-Launcher.ps1" -Tools $tools -TargetDirectory "$cache/launcher"
& "$tools/bun.exe" "$win/locales/apply.ts" --check ./packages/desktop
& "$win/Build-Workspace.ps1" -Tools $tools -WorkDirectory "$cache/desktop" -Output "$win/prebuilt/workspace"
```

`Build-Launcher.ps1` 同时向工具目录和被 Git 忽略的 `prebuilt/` 写入通用模板及资源打包工具。`Build-Workspace.ps1` 在独立副本中合并简体中文，调用上游打包脚本生成配套 DLL、启动文件和整套语言资源。输出需要是新目录，已有产物请先另存。Windows 节点、离线工具包和 Docker 构建节点都校验 `prism-workspace.json` 的文件摘要，防止混用旧版 CLI、DLL 和语言表。只有未修改的上游桌面包时须先构建模板。

首次构建需要 Git、仓库指定的 Bun、Windows x64 Rust 工具链和上游桌面的编译依赖。请允许下载锁定依赖、ripgrep、Zig 和 Ghostty。工作区脚本会调用 `Build-Cli.ps1`，从当前 Git HEAD 检出独立副本，应用项目配置名补丁，再用 `--single --skip-web-ui --skip-install` 编译工作区专用 CLI。这个私有 CLI 由启动器通过标准输入输出调用，不含独立的 Web 页面。已构建过时可用 `-Cli <路径>` 复用，脚本会隔离验证实际版本和项目 JSONC 的读取。桌面补丁和 CLI 补丁均在副本内执行，上游接口发生变化时会停止并提示核查。

升级到支持跨对话问答的版本时，使用本分支新构建的 CLI 和工作区模板，并更新离线工具包与 Docker 构建节点。只替换客户端脚本会沿用旧版 CLI 的中文分词。验收时在一个项目里发送「我们决定暂停知识库计划」，另开会话要求按「知识库」检索并核对原话，再切换到其他项目确认默认范围看不到这条记录。

数智黄淮的默认文件名前缀为 `SmartHuanghuai`。主程序为 `SmartHuanghuai.exe`，工作区、配套 DLL 和 CLI 版本文件使用相同前缀。项目配置同时兼容 `SmartHuanghuai.json`、`SmartHuanghuai.jsonc`、`.SmartHuanghuai/` 和上游名称。自定义品牌沿用后台设置的前缀。客户端只读取安装包内的前缀，线上刷新不改变程序路径或项目插件的发现范围。安装标识、用户数据目录、内部服务协议和第三方运行时名称保持不变。

每次同步上游后运行翻译检查。中文补充仅填上游缺项。若上游插件页结构改变，构建时会提示检查静态英文说明。Rune 修订不一致时运行 `Build-Launcher.ps1 -Tools $tools -SyncRune`，审核独立清单与锁文件的变化，重新测试、重建两组模板和构建节点。品牌、安装版本、通道、服务地址或更新公钥变化只需重新打包。

## 已准备工具时

自动构建、离线签名、发布审批和回滚操作见[管理与版本发布](../../../CLIENT_MANAGEMENT.md)。本目录下的 `publish.ps1` 可以直接调用下面的打包脚本，并使用对应发布机的私钥签署版本清单。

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
prism-launcher.exe
stamp.js
```

```powershell
$tools = Join-Path (Split-Path -Parent (Get-Location).Path) '.prism-win-267'
$preset = 'D:\Exports\preset.json'
. .\platform\client\native\windows\preset.ps1
$out = Join-Path (Split-Path -Parent (Get-Location).Path) (Get-PrismInstallerName (Read-PrismPreset $preset))
pwsh -NoProfile -File .\platform\client\native\windows\package.ps1 -Tools $tools -Output $out -Preset $preset -ReleasePublicKey .\release-public.pem
if ($LASTEXITCODE -ne 0) { throw "打包失败，退出码 $LASTEXITCODE" }
```

将 `$preset` 指向后台导出的打包配置。数智黄淮稳定版的安装包名形如 `SmartHuanghuai-1.0.0-stable-windows-x64.exe`。没有文件名前缀的旧配置继续使用显示名、版本号和通道命名。

把示例路径换成管理员分发的发布公钥（PEM SPKI，RSA 2048 至 4096 位）。没有公钥时可省略 `-ReleasePublicKey` 做本机试用。这样的安装包能显示版本提示，无法下载安装更新，需要手动换成带公钥的包才能接收后续升级。

未指定 `-Preset` 时，`-ClientVersion` 默认 `1.0.2`，与上游桌面和 CLI 版本独立。版本格式为三段十进制数，每段 0 至 65534，同一通道发布新包必须递增。`-Channel` 取 `stable`（默认）或 `beta`。脚本读取 `desktop\opencode-cli.version`，核对 `opencode-cli.exe --version`、仓库根 `package.json` 的版本和 Bun 版本，再用通用 Rust 模板生成带版本信息、品牌图标、公开配置及更新公钥的启动器。CLI 的版本检查也会写日志，脚本为它单独设置 XDG 目录。直接运行 `package.ps1` 默认会打印并保留 `STAGE=<Tools>\build-<GUID>\stage`，可直接运行该目录的品牌主程序（数智黄淮为 `SmartHuanghuai.exe`，未设置前缀时为 `Prism.exe`）验证。`files.nsh` 与 `stage` 同级，按构建时的实际清单逐一卸载文件、移除空目录。成功后核对终端的 `OUTPUT` 和 `SHA256`。

`desktop` 请使用整套自编译输出或官方解压目录。`preset.ps1` 的 `Get-PrismDesktopFiles` 与 `Get-PrismClientFiles` 分别列出上游运行时和平台源码，包含 `client\oauth.ts`、账号与模型接入、原生启动器和插件。新版安装包不再带本机演示服务。请检查 `stage` 中没有服务端源码、个人账号文件、平台数据库、私钥或构建机上的配置。打包脚本不执行 Windows Authenticode 签名。每次重打包都要重新核对成品哈希。

先按[平台登录与授权说明](../../../README.md#登录与授权)部署支持授权码和 PKCE 的服务端与控制台，再分发客户端。GitHub 和通用 OAuth 2.0 的应用凭据只在控制台配置。增删或启停快捷登录方式无需重打客户端。浏览器回调使用本机随机端口，无需注册自定义 URI 协议。

## 品牌安装包

管理员在后台保存品牌和打包配置后，导出 `preset.json`。文件带有唯一品牌标识、展示信息、服务地址、地址修改策略、模板与快捷操作开关、彩色图标、版本和通道。它会包含部署地址，请勿提交到仓库。上面的 `-Preset` 命令直接读取该文件，不连接平台。

预置配置内的版本和通道作为默认值，命令行额外指定时必须相符。需要签名时调用 `publish.ps1`，同时提供 `-Preset`、`-ClientVersion`、`-Channel`、`-PrivateKey`、`-ReleaseDirectory` 和 `-Tools`。两个脚本均可用 `-WorkDirectory` 指定临时构建目录。请在构建完成后收好安装程序和公钥，及时清理临时目录内的打包配置。

## 交付离线工具包

在干净的 Windows x64 构建机上执行以下命令。使用干净的官方 PowerShell x64 分发目录作为 `-PowerShellHome` 时，生成的工具包将附带便携 PowerShell。省略此参数时，离线机器需事先装好 PowerShell 7.2 或更高版本。

```powershell
& "$win\New-OfflineKit.ps1" -Tools $tools -Output D:\Exports\SmartHuanghuai-windows-x64-kit.zip -PowerShellHome $PSHOME
```

始终使用新的输出文件名或目录。工具包按白名单打包上游运行时、Bun、NSIS、启动器与插件源码、签名脚本和节点脚本。不要把私钥、节点令牌或客户配置放在构建工具目录中。通过受控渠道将 ZIP 和 SHA-256 交付给管理员。服务器提供工具包下载的配置见[客户端管理](../../../CLIENT_MANAGEMENT.md)。

离线机器应在校验哈希后将 ZIP 解压到本机短路径，在工具包根目录放入导出的 `preset.json`，双击 `Build.cmd`。成功后在 `output\<通道>-<版本>` 中核对带品牌名的安装程序及哈希。使用 PowerShell 运行工具包根目录 `Build.ps1 -PrivateKey <离线私钥文件>` 时会另行生成可供审批的签名版本清单。详细操作见[离线说明](kit/README.md)。

## 品牌、配置与升级

- 首次启动先显示预置品牌，后续优先显示该服务地址的有效缓存，再由服务端刷新。允许用户修改地址时优先沿用已保存的地址。服务端不可用时保留登录入口。图标限同源静态 PNG，最大 128 KiB，宽高均不超过 1024 像素。安装器优先使用独立软件图标，再尝试登录 Logo，最后使用工具目录的 `prism.ico`。
- 使用[离线发布工具](../../../release.ts)签署最终安装包的版本、通道、长度和 SHA-256。如有 Windows Authenticode 签名流程，先完成 Authenticode 签名再生成发布清单。只把公钥交给打包脚本和服务端，私钥留在受控签名机。轮换公钥时，可在过渡版本里嵌入新公钥，用旧私钥签署该版本并完成分发，再在服务端切换到新公钥。
- 登录页保留「下载并安装」，手动确认后开始下载，可取消。管理员关闭更新检查时，手动检查会显示提示。2.6.9 首次升级到 2.6.10 仍走旧版安装向导，安装后需要重新登录。
- 从 2.6.10 起，已登记安装且带发布公钥的品牌包连接预置站点后，会在进入工作区时检查更新，此后每 5 分钟检查一次。2.6.11 起，左击通知区域图标唤回工作区，右击可查看版本、打开工作区、管理登录设备、检查更新或退出客户端。通用包可在登录页检查。
- 客户端只接收同一通道的更高版本，先验证清单签名，再从同源地址下载最多 1 GiB 的安装包，核对长度、SHA-256、品牌标识、版本和通道。工作区在后台完成下载与验证后提示「重启更新」。选「稍后」可继续工作，之后从通知区域重新打开提示。
- 保存工作后点「重启更新」，客户端会再次查询发布状态。若已撤回或暂停分发，则停止安装。若版本或哈希变化，则需重新下载验证和确认。确认仍匹配后，客户端请求工作区正常退出。若工作区未能及时退出，请处理未保存内容后重试。
- 从 2.6.10 的登录页或工作区发起更新时，已登记安装的客户端使用 `/S /PRISMUPDATE`。安装器核对原目录、安装标记、品牌、通道和版本，最多等待 30 秒让启动器及工作区服务释放文件。安装成功后运行原目录的新版主程序并传入 `--resume-update`。未登记安装的副本（如直接运行 `stage` 中的程序）仅支持登录页更新，下载后走安装向导。
- 重启更新时，`launcher/src/session.rs` 使用当前 Windows 用户的 DPAPI 保护一次性的会话交接数据，绑定服务源、品牌、通道和目标版本，交接有效期为 10 分钟。新客户端须经服务端验证才能恢复登录，2.6.10 的旧会话仍按原期限到期。已记住设备的客户端使用设备凭据恢复。未记住时正常退出仍会注销，账号配置和历史保留。
- 浏览器授权的本机回调页使用本次登录服务的品牌快照，显示名称、副标题、主题色、标志与图标。无有效品牌时使用通用文案。工作区窗口标题在启动时读取品牌，新对话页和关于页可在运行中读取最新快照。
- 新版服务端签发 2 小时的访问令牌。「记住此设备」默认勾选，公用电脑请取消勾选。手动取消后，编辑地址和刷新服务能力都不会重新勾选。勾选时，`launcher/src/session.rs` 用当前用户的 DPAPI 加密已轮换的刷新凭据和工作区选择，绑定服务地址、品牌与通道。连续 7 天未续期或授权满 30 天需重新登录。退出登录时会清除本机凭据并请求服务端撤销授权。
- 工作区任务栏与启动器托盘优先使用后台的独立图标，缺少时回退到登录 Logo 或应用图标。「关闭到托盘」使用当前工作区品牌，启动时使用工作区的内嵌图标。更换内嵌图标后需重建工作区、启动器和打包工具。用户已有的固定项可能保留 Windows 缓存图标。
- 通用包保留 `prism-windows-x64-v1/<通道>`。品牌包在安装器 `Comments` 中记录 `prism-windows-x64-v3/<通道>/<品牌标识>`，签名也包含品牌标识。首次从通用包切换到品牌包请手动安装。以后更改同一品牌的名称或图标时保持其标识稳定，更新安装程序时按标识匹配，避免跨品牌覆盖。
- 安装后，同一品牌的在线配置可修改桌面和开始菜单的受管快捷方式、窗口图标及已安装应用的展示信息。安装程序与 EXE 内嵌图标在下次打包后变化。安装目录、卸载登记键和本地会话目录始终使用稳定标识。升级前请保留上一版安装包和工作区备份。

## 从零准备上游 2.6.7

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

运行打包命令，保持 `$tools` 指向刚准备好的目录。NSIS 自身输出的 `x86-unicode` 指安装向导，`SmartHuanghuai.exe` 和随包分发的程序是 x64。

## 安装与验收

- 在没有浏览器引擎缓存的测试工作区，选用足够长的本机数据目录，确保解包时 CEF 的文件路径达到 260 个字符以上。等引擎自动下载并验证后，在内置浏览器打开本地测试页、读取按钮、点击一次并确认页面变化。已有缓存会跳过首次解包，需单独验证从旧版升级后能续用缓存。
- 首次安装 `SmartHuanghuai.exe` 时默认使用 `%LOCALAPPDATA%\Programs\SmartHuanghuai`，用户可选其他空目录。旧版和自定义安装升级时沿用已登记的目录，包括 `%LOCALAPPDATA%\Programs\OpenCode Prism`。退出正在运行的客户端及后台任务后再升级。
- 静默安装用下方命令。`/D=` 必须是最后一个参数，使用绝对路径，即使路径有空格也不要再给目录加内层引号。常规 `/S` 安装完成后不启动客户端。`/S /PRISMUPDATE` 由客户端更新流程调用，不能用 `/D=` 改到其他目录。
- 从桌面或开始菜单打开客户端，检查首屏的服务地址、「在浏览器中登录」和客户端版本。在服务地址中填写与 `PLATFORM_ORIGIN` 一致的地址。确认「重新打开浏览器」「复制授权链接」和「取消登录」可用，取消或拒绝后能从客户端重试。
- 验证品牌名、配色、公告和图标，切换地址后检查不串用旧品牌。分别验证关闭检查、无可用版本、取消登录页下载和拒绝错误签名。从 2.6.9 通过登录页升级到 2.6.10，完成向导后重新登录并检查历史。
- 在隔离通道安装带发布公钥的 2.6.10 品牌包，再发布同品牌、同通道、同签名密钥的更高版本。进入工作区验证后台下载、选择「稍后」、从通知区域再次打开、确认重启及重开后的版本、登录状态、偏好和历史。另测下载后撤回发布，确认不会退出工作区或安装已撤回的版本。
- 在本机浏览器核对平台和账号，点击「允许授权」。返回启动器检查工作区、模型和用量。升级安装时，用相同的平台地址、平台邮箱和工作区核对原有对话。旧版 HTTP 控制台首次使用需重新登录。
- 内部模式可直接进入已加入的工作区。输入 `/prism` 核对使用模式、Token 和成本，输入 `/prism-models` 配置个人模型。测试个人模型的新增、切换和删除，核对共享模型统计没有混入个人请求。商业计费模式检查套餐、余额和次数，个人模型应停用。确认退出登录后返回启动器。实际问答可能产生费用。
- 按[项目与工作模式](../../README.md#项目与工作模式)验证两个项目下的历史对话、底部项目切换和模式切换。点模板检查只填草稿，切换模式应保留文字。确认设置中的精简布局、图标颜色和任务模板开关生效，重启后保持选择。
- 通过 Windows“已安装的应用”卸载，或关闭客户端后执行安装目录内的 `Uninstall.exe /S`。核对两处快捷方式已移除，`%LOCALAPPDATA%\OpenCode Prism\User Data` 与用户项目保留。不要将用户目录或数据库交付给其他人。

```powershell
$install = Start-Process -FilePath $out -ArgumentList '/S' -WindowStyle Hidden -Wait -PassThru
if ($install.ExitCode -ne 0) { throw "安装失败，退出码 $($install.ExitCode)" }
```

## 同步上游后

先按 [上游同步说明](../../../UPSTREAM.md) 核对所用提交和根版本号。为新版本新建工具目录。优先使用同版本官方已校验的 Windows x64 便携归档，直接解压至 `desktop`。若改从安装器提取，参考 [上游打包脚本](../../../../packages/desktop/apps/installer/scripts/package.ps1) 重新确认内嵌归档的边界和校验值，不复用 2.6.7 的偏移。同步核对 Bun 版本、许可证、CLI 参数、桌面插件接口及 `$sources`。打包后至少复验全新安装、浏览器授权、原目录升级后恢复历史和保留数据卸载。
