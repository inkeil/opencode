# 网关品牌、Windows 打包和版本发布

新部署默认使用「数智黄淮」（Smart Huanghuai），副标题为「黄淮学院智能体工作台」，厂商为「黄淮学院」。英文产品名含空格，文件名前缀为 `SmartHuanghuai`。升级已有部署时保留原品牌配置。平台管理员可在「客户端管理 → 品牌设置」点击「应用数智黄淮」并确认，统一替换名称、副标题、主题色、厂商、版权、图标和打包前缀。原有品牌标识、站点地址、认证方式和远程策略保持不变。

## 从开发版切换到 1.0.0

正式版的客户端、安装程序、Windows 应用列表、签名清单和发布记录使用同一个版本号。从 `1.0.0` 开始，下一次修复用 `1.0.1`。上游 CLI 版本单独管理。

已安装的开发版 `2.6.18` 只接受更高版本的签名安装器。需要保留自动更新时，先用新版 Docker 构建节点打包并发布 `1.0.0`，再用同一份品牌配置、更新公钥和节点，通过「创建打包任务」显式传入 `migration: true`、`channel: "stable"`、`version: "2.6.19"` 和当前配置的 `revision`。核验过渡包后发布。旧版仅在这次更新时提示 `2.6.19`，安装后是 `1.0.0`。过渡包仅接受已登记的同品牌、同通道 `2.6.18` 自动更新。手动安装、首次安装和后续更新都使用普通正式包。

新版品牌客户端使用 v3 签名和独立的更新请求标记。网关保留旧版发布记录，分开匹配两代签名，避免新客户端收到开发版安装器。请一同升级网关、节点和启动器模板。新对话页默认使用内置应用图标，上传品牌图标后优先使用上传的图片。

## 管理员从哪里开始

打开「平台管理 → 客户端管理」。一套部署对应一个品牌。工作区管理员可以管理自己的成员和模型，只有平台管理员能修改全局品牌、导出配置、提交任务、下载构建产物或批准发布。

1. 在「品牌设置」填写名称、副标题、主题色、厂商和版权。应用名称支持中文。可选的「文件名前缀」用于安装包、Windows 程序和项目配置。品牌图标用于页面，软件图标用于快捷方式、窗口和浏览器标签页。软件图标留空时沿用品牌图标。两张图都使用静态 PNG，每张最大 128 KiB，边长不超过 1024 像素。
2. 在「远程策略」设置公告、彩色图标、任务模板、快捷操作和更新分发。关闭功能会保留用户自己的偏好。公告在登录前也可见，不要填写任何凭据。
3. 在「客户端打包」确认默认服务地址和是否允许用户修改，保存。首次保存生成固定的品牌标识。名称、Logo、颜色以后都可以改，标识保持不变。请备份数据库，重建空库会生成不同标识。
4. 选择正式或测试通道。首次正式发布可填 `1.0.0`，后续填写高于已分发版本的三段版本号。在线和离线使用同一份已保存配置。已有相同通道和版本的任务或制品时，必须更换版本号。失败或取消的任务可以重试。打包期间修改配置只影响下一次任务。
5. 点「一键打包」后可以离开页面。回到打包记录查看最近 50 个任务的进度、结果、安装包和 SHA-256。取消后不能再上传或发布该任务的文件，节点上已经开始的编译可能继续到当前步骤结束。任务连续三分钟没有心跳，刷新记录或节点再次连接时标记为失败。

## 哪些改动需要重新打包

| 项目 | 运行时行为 |
| --- | --- |
| 网关后台、登录、授权 | 网关返回的首页已带当前标题、颜色、图标和公开显示配置。已打开的页面可见时定期刷新，切回页面时重新检查。账号、会话、模型权限和密钥不进入显示配置。 |
| Windows 首屏和工作区 | 使用当前服务端配置。启动时先显示对应站点最近一次有效配置，缓存缺失或损坏时使用预置品牌。登录窗口和工作区每 60 秒独立刷新，不触发模型同步。 |
| 任务栏和系统托盘 | 桌面窗口与启动器托盘优先使用软件图标，留空时沿用品牌图标。工作区关闭到托盘时复用工作区品牌。启动时的内置图标和桌面通知图标需要重建工作区并重新打包。 |
| 桌面与开始菜单 | 品牌包在安装时建立快捷方式。连接预置站点且品牌标识匹配时更新名称、图标、窗口及卸载展示信息。保留被改动或删除的快捷方式，不覆盖同名第三方快捷方式。Windows 固定到任务栏的独立副本可能仍使用旧图标。 |
| 关于页 | 新版工作区跟随网关刷新品牌名称、Logo、副标题、厂商、主题色和版权。版本号与通道来自本机安装包，保留上游版本和开源声明。 |
| 文件名前缀 | 保存后对新打包的 Windows 客户端生效。旧客户端须安装或升级。不会在线重命名程序、改写项目文件或迁移用户数据。 |
| 安装器、程序文件属性、内嵌图标 | 更新资源需要重新打包。安装标识和用户数据目录固定，改显示名不会迁移账号或历史。安装包之外的独立 OpenCode 不受影响。 |
| 默认地址和地址锁定 | 面向其他电脑须填可访问的 HTTPS 根地址。本机 HTTP 回环地址只连接用户自己的电脑。可编辑包优先使用保存的站点。原站点可动态锁定或重新开放地址，其他站点不能修改本机快捷方式或施加全局锁定。打包时禁止修改的地址只能重新打包解锁。不同站点的历史按原机制隔离。 |
| 签名与版本 | 通道、版本和发布验签公钥随包固定。品牌包另校验品牌标识，只接受预置站点的匹配更新。通用包沿用旧签名协议。首次切换到品牌包需手动安装，退出旧版后在原位置升级。不同品牌不能互相覆盖。 |

### 文件命名与兼容性

文件名前缀只填一个英文名称，例如 `SmartHuanghuai`，不带扩展名和点号。首位须为英文字母，其余字符允许英文字母、数字、短横线和下划线，总长不超过 32 个字符。请勿使用系统保留名和常用配置名。保存前查看文件名预览。

- 使用默认前缀时，正式通道的 Windows x64 安装包名为 `SmartHuanghuai-1.0.0-stable-windows-x64.exe`（以 1.0.0 版为例）。下载名由网关通过 `Content-Disposition` 指定，未保存前缀的旧版打包记录沿用历史名称。
- 安装后的入口为 `SmartHuanghuai.exe`，工作区和命令行程序为 `SmartHuanghuai-desktop.exe`、`SmartHuanghuai-cli.exe`。前缀留空时分别为 `Prism.exe`、`opencode-desktop.exe`、`opencode-cli.exe`。
- 项目支持 `SmartHuanghuai.json`、`SmartHuanghuai.jsonc` 和 `.SmartHuanghuai/`，继续读取 `opencode.json`、`opencode.jsonc` 和 `.opencode/`。同层同类配置优先采用品牌名。插件、主题等目录也可沿用旧名。用户全局目录和数据库路径不变。
- 更换自定义前缀前，先检查已有项目。客户端只认当前前缀和原始名称，不会自动重命名之前的自定义文件。项目目录可能包含插件，只打开可信项目。

登录方式、模型、工作区、配额等按账号权限查询。校方接入见[校园统一身份认证](CAS.md)。控制台品牌无需编译服务端或重启。公开配置不分发服务端私有地址配置、任意脚本或密钥。导出的 `preset.json` 和品牌安装包本身包含默认服务地址，请只在预期范围内分发。

## 在线打包

构建节点可运行在 [Docker](deploy/README.md#一键部署-windows-客户端构建节点) 或独立 Windows 电脑上。外部节点通过 HTTPS 主动领取任务，Docker 节点通过内部服务名访问网关。签名私钥由构建节点保管。服务器保存公钥与节点认证令牌，按通道验证签名并分块接收安装包。

发布新版客户端前，先用新版源码重新构建 Docker 节点，或更新 Windows 节点和离线工具包。保留原品牌标识、通道和签名密钥。只修改版本号会继续分发旧模板。请同步更新启动器、工作区和语言包，并检查登录页默认勾选记住设备、授权回调和工作区的品牌显示。

### 查看节点、进度和日志

「在线打包」显示节点类型、匿名编号、最近心跳和当前任务。节点空闲时每 5 秒查询一次队列，构建时每 15 秒发送心跳。60 秒没有收到有效请求会显示离线。网关重启后，列表随节点重新连接恢复。

「打包记录」在任务进行时约每 2.5 秒刷新。总进度按实际完成的步骤估算，压缩较大的文件时可能停留在同一百分比。上传阶段另显示已收到的字节占比。点击「打包日志」可查看各阶段的时间、文件上传、网关验签、完成或中止原因。页面关闭后任务继续，刷新后可以重新展开历史记录。

网关保存经过校验的阶段码对应的事件和上传里程碑，每个任务最多 31 行。原始工具输出仅供本机运维排查。旧任务没有明细，旧版节点仍能打包，更新节点后才能看到完整编译阶段。

### 同一台电脑试用

使用含完整工具包的 Windows 便携版，在空目录解压，运行 `Start.cmd` 并保存初始账号。接着运行 `Start-Builder.cmd`，保持两个窗口开启。默认端口 8788。若启动服务选择了其他端口，启动节点时传相同的 `-Port`。在本机试用时默认服务地址保持与该后台一致。已有 Docker 服务和本机便携服务的数据库相互独立。

### 独立部署

首次搭建需准备受信任的 Windows x64 构建机。可直接解压配套离线 ZIP，在解压根目录运行下列 PowerShell 7.2+ 命令。也可从源码使用[Windows 打包说明](client/native/windows/WINDOWS.md)准备相同工具。以下路径和域名仅作示例。

```powershell
$win = '.\platform\client\native\windows'
$credentials = 'D:\PrismSigning'
& "$win\Initialize-Worker.ps1" -Directory $credentials
```

目录须全新且位于受保护的本地磁盘，不能放在工具包、源码或公开目录中。如果已经签发过更新，请给初始化脚本加 `-PrivateKey` 指向原有私钥，保留原信任关系。此时不会复制旧私钥，启动节点时也要改用其实际路径。

| 文件 | 放置位置 |
| --- | --- |
| `release-private.pem` | 仅在构建机离线备份和使用 |
| `platform.sqlite.release.pub` | 复制到服务端数据库旁。原有自定义 `PLATFORM_RELEASE_PUBLIC_KEY_FILE` 优先 |
| `platform.sqlite.worker.token` | 同时放在构建机和服务端数据库旁。只授予运行账号访问权，不记录请求头 |
| `prism-windows-x64-kit.zip` | 可选，放到服务端数据库旁或便携集成包的 `runtime` 目录。保留这个内部文件名。使用默认前缀时，管理员下载得到 `SmartHuanghuai-windows-x64-kit.zip` |

服务端数据库目录在 Docker 内默认为 `/data`，便携服务默认为 `data`。若自定义了 `PLATFORM_DB` 文件名，公钥和令牌按实际文件路径追加 `.release.pub`、`.worker.token`。PostgreSQL 也沿用本地数据库配置文件目录。请使用安全渠道传输，核对现有公钥后再安装。Docker 示例在 Compose 目录执行，容器内的 bun 用户须可读。

```powershell
docker compose cp D:\PrismSigning\platform.sqlite.release.pub server:/data/platform.sqlite.release.pub
docker compose cp D:\PrismSigning\platform.sqlite.worker.token server:/data/platform.sqlite.worker.token
docker compose cp D:\PrismBuild\prism-windows-x64-kit.zip server:/data/prism-windows-x64-kit.zip
docker compose exec -T --user root server chown bun:bun /data/platform.sqlite.release.pub /data/platform.sqlite.worker.token
docker compose exec -T --user root server chmod 600 /data/platform.sqlite.worker.token
```

在构建机运行。默认只签发与连接站点相同的服务地址。若反向代理入口和客户端默认地址确实不同，由构建机管理员通过 `-ClientOrigin` 指定客户端允许的唯一地址。不要直接接受未知平台的构建任务。

```powershell
$node = @{
  Origin = 'https://portal.example.org'
  Tools = '.\tools'
  PrivateKey = "$credentials\release-private.pem"
  TokenFile = "$credentials\platform.sqlite.worker.token"
  WorkDirectory = 'D:\PrismWork'
}
& "$win\worker.ps1" @node
```

工作目录须事先存在且只有构建账号可写，至少预留 3 GB。节点运行时约每 5 秒领取任务，`-Once` 只领取一次。状态超过一分钟未更新会显示离线。反向代理允许 `/api/worker/` 的请求头、分块和大文件传输。显示离线时核对节点进程、公钥、令牌、平台域名和证书。私钥与认证令牌不得写入环境模板或 Git。

## 离线打包

1. 先在后台保存配置并「导出打包配置」，另下载「离线工具包」。工具包可复用，不包含客户配置或签名材料。离线机器需要 Windows x64。完整工具包带 PowerShell 7，精简包要求已安装 64 位 PowerShell 7.2+。
2. 核对可信渠道提供的 ZIP 哈希，解压到可写短路径。把导出的文件命名为 `preset.json`，放在 `Build.cmd` 旁。双击该脚本，离线完成构建，在 `output\通道-版本\` 读取安装包和校验值。此方式无需连接后台或登录。没有预置验签公钥的安装包只能提示更新。
3. 需要离线签名时，从解压目录使用下面命令替代双击。复制生成的 `releases` 内的安装包和清单到服务端发布目录。在线任务已自动完成这一环节。客户端内置公钥只用于校验更新清单，不替代 Windows Authenticode 签名。

```powershell
.\Build.ps1 -Preset .\preset.json -PrivateKey D:\PrismSigning\release-private.pem
```

## 兼容已有通用包与自动发布

以下示例保留无预置品牌参数的通用包。若制作品牌版本，每次都要向发布脚本传入对应版本和通道的 `-Preset` 文件。手动运行 `release.ts` 为品牌包签名时必须传入 `--brand` 和预置文件中的品牌标识。上游运行时、应用版本、机密和安装资源单独维护。

## 构建与自动发布

在仓库根目录用 PowerShell 7.2 以上运行。下列路径是发布机示例。首次构建的 `OUTPUT` 是安装器，`PUBLIC_KEY` 是其公钥文件。

```powershell
$publish = @{
  Tools = 'D:\PrismBuild\tools'
  PrivateKey = 'D:\PrismSigning\release-private.pem'
  ReleaseDirectory = 'D:\PrismFeed'
  Channel = 'stable'
}
& .\platform\client\native\windows\publish.ps1 @publish -ClientVersion 2.6.11
```

以下用后续版本 `2.6.13` 举例。可在受信的发布任务中自动签署发布授权。加入 `-Notes` 时使用最多 2000 字的 UTF-8 文本。

```powershell
& .\platform\client\native\windows\publish.ps1 @publish -ClientVersion 2.6.13 -Notes .\changes.txt -AutoPublish
```

只向服务端发布目录同步 `<sha256>.exe` 和 `<通道>-<版本>.json`，先放安装包，再原子替换清单。可以把发布机与服务端的发布目录接到同一受控文件存储。不要同步构建目录或私钥。默认目录为数据库文件同级的 `releases`，也可用 `PLATFORM_RELEASE_DIR` 指定。配置目录或密钥路径时需要重启进程，向已设置的目录投放新版本无需重启。

| 运行方式 | 默认信任公钥 | 默认版本目录 |
| --- | --- | --- |
| Docker | `/data/platform.sqlite.release.pub` | `/data/releases/` |
| Windows 便携服务 | `data\platform.sqlite.release.pub` | `data\releases\` |
| Bun 直接启动 | 由 `PLATFORM_DB` 路径决定 | 数据库同级的 `releases/` |

Docker 部署可在 `platform/deploy` 执行以下命令，按实际公钥和已签名目录替换路径。确保容器内的 bun 用户可读。公网入口需在 `.env` 配置 `PRISM_PUBLIC_ORIGIN` 并由反向代理提供 HTTPS，见[部署说明](deploy/README.md)。

```powershell
docker compose exec -T server mkdir -p /data/releases
docker compose cp .\release-public.pem server:/data/platform.sqlite.release.pub
docker compose cp D:\PrismFeed\. server:/data/releases/
```

需要在企业流程中先做 Authenticode 签名时，使用 `package.ps1 -ReleasePublicKey` 构建，完成企业签名后再对最终字节执行下列命令。也可用这一命令替代自动打包步骤。省略 `--publish` 时清单只进入待发布列表。

```powershell
bun --no-env-file platform/release.ts --file .\PrismSetup.exe --key D:\PrismSigning\release-private.pem --version 2.6.13 --channel stable --dir D:\PrismFeed --publish
```

## 发布、检查与恢复

- **手动发布**。在「版本发布」刷新并核对版本、通道、大小、哈希与说明。点击发布并确认。相同通道的同一版本绑定首次发布的文件哈希。修正文件须使用新版本号。
- **自动发布**。服务启动及每 60 秒扫描签名清单。只有包含签名发布授权的新版本会自动上线。撤回后记录继续保留，重复扫描不会重新发布。管理员可以手动恢复同一制品。
- **检查更新**。客户端请求同源 `GET /api/client/bootstrap?platform=windows&arch=x64&channel=stable&version=2.6.10`，品牌包另传 `brand` 标识。服务端只返回当前通道内高于本机版本的最高可用版本。客户端核验清单签名、安装包长度、SHA-256、版本、通道和品牌标识。
- **首次升级**。从 2.6.9 升到 2.6.10 时，在登录页选择「下载并安装」，确认后开始下载，下载过程中可取消。校验成功后按安装向导在原目录升级。首次升级需要重新登录，使用原站点、账号和工作区即可查看原有配置和历史。
- **登录页更新**。从 2.6.10 起，在登录页确认下载后，校验成功的安装包会在原目录静默安装并重启客户端。未在 Windows 登记安装的副本仍会打开安装向导。
- **工作区更新**。从 2.6.10 起，已登记安装且带发布公钥的品牌包连接预置站点后，进入工作区时检查一次，此后每 5 分钟检查一次。发现新版会在后台下载，验证通过后提示「重启更新」。选择「稍后」可继续工作，2.6.11 起右击 Windows 任务栏通知区域的客户端图标可手动检查、查看进度或重新打开提示。
- **重启与恢复**。保存工作再点「重启更新」。客户端会再次核实发布状态，仅在版本和哈希仍匹配时请求工作区正常退出，安装成功后自动重开。客户端可在 10 分钟内交接一次登录会话，须通过服务端验证。2.6.10 的原登录仍按原 12 小时期限到期。2.6.11 登录时可勾选「记住此设备」，跨启动保留登录，最长 30 天，连续 7 天未续期需重新授权。未勾选时普通退出会注销。
- **撤回或暂停**。撤回单个版本后停止提供对应下载，客户端可能收到其他仍高于本机的版本。关闭更新分发可暂停整个部署的分发。客户端重新检查时会放弃已撤回或暂停分发的更新。若发现替代版本，需要重新下载验证和确认重启。已安装的版本不会自动降级。发生问题时发布更高版本的修复包。
- **备份与密钥轮换**。数据库备份保留品牌、策略和发布状态，登录会话不随备份恢复。应另行保管发布公钥、签名制品和清单，并独立备份离线私钥。轮换信任公钥时须另行交付固定新公钥的安装器。生产发布前应在隔离通道验证升级、取消、失败恢复和程序签名。
