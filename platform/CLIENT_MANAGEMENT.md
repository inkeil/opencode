# Prism 客户端管理与版本发布

## 先确定交付范围

一套平台部署对应一套品牌、策略和发布记录。不同单位使用各自的域名、数据卷、管理员和发布密钥。工作区只管理自己的成员和模型。换品牌不会改变 Windows 安装标识、快捷方式、账号、工作区或本地对话路径。切换平台域名会切换本地历史分区，请在交付前定好域名。

平台管理员打开「平台管理 → 客户端管理」。普通账号不能读取发布清单、修改品牌或发布安装包。变更写入审计日志，支持 SQLite 与 PostgreSQL。

| 入口 | 可配置内容 | 生效位置 |
| --- | --- | --- |
| 品牌设置 | 应用名称、副标题、主题色、静态 PNG 标志，最大 128 KiB、边长不超过 1024 像素 | 控制台登录、桌面授权页、控制台侧栏和 Windows 登录器。原生工作区使用品牌名称和图标强调色 |
| 远程策略 | 公告、彩色图标、任务模板、快捷操作、更新分发 | 管理员关闭某项后，用户的本地偏好仍保留，恢复开放后继续使用原偏好 |
| 版本发布 | 查看待发布版本，发布、撤回、重新发布，核对哈希 | Windows x64 的稳定通道 stable 或测试通道 beta |

浏览器页面可见时和原生工作区每 60 秒独立检查显示配置，失败时保留当前窗口最后一次有效的结果。Windows 启动器在启动、确认地址或手动检查时读取。网络失败仍可尝试登录。只分发允许公开的显示字段，不要在公告中填写密钥或内部凭据。配置端点不能改变平台地址、注入脚本、接管模型授权或改写工具权限。

校园登录另见[校园统一身份认证](CAS.md)。先用原账号完成绑定。若在移动端或其他电脑登录，平台必须有浏览器能访问的 HTTPS 入口。同一台电脑上使用的便携服务仅用于本机验证。

## 初次启用升级

1. 在有权限的发布机准备独立的 RSA 私钥，2048 至 4096 位，PEM 格式。用专用签名凭据，限制文件访问。私钥只供发布机读取，不要使用校园 JWT 公钥对应的密钥、数据库主密钥或登录凭据。发布目录中只能放签名后的清单与安装包。
2. 按[Windows 打包说明](client/native/windows/WINDOWS.md)准备桌面程序、CLI、Bun 和 NSIS。首次使用下方脚本时，选择一个全新的输出目录，先不传 `-AutoPublish`。
3. 将脚本输出的 `PUBLIC_KEY` 文件通过受控渠道交给管理员。服务端默认读取 `<PLATFORM_DB>.release.pub`，也可以由部署者设置 `PLATFORM_RELEASE_PUBLIC_KEY_FILE`。公钥与可写的发布目录分开保存。不要接受安装包清单提供的新公钥。
4. 将 `OUTPUT` 对应的首个安装包交给用户手动安装。它已固定信任同一把发布公钥。没有固定公钥的试用包只能显示版本提示。已有的旧客户端也需要先手动升级一次。
5. 后续版本号按三段数字递增，每段 0 到 65534。上游 OpenCode 核心、Bun 和 Prism 分别管理版本，升级 Prism 不要求修改上游版本。不同通道独立发布，安装器的版本、产品名和通道必须与签名清单一致。

## 构建与自动发布

在仓库根目录用 PowerShell 7.2 以上运行。下列路径是发布机示例。首次构建的 `OUTPUT` 是安装器，`PUBLIC_KEY` 是其公钥文件。

```powershell
$publish = @{
  Tools = 'D:\PrismBuild\tools'
  PrivateKey = 'D:\PrismSigning\release-private.pem'
  ReleaseDirectory = 'D:\PrismFeed'
  Channel = 'stable'
}
& .\platform\client\native\windows\publish.ps1 @publish -ClientVersion 2.6.8
```

下一次可在受信的发布任务中自动签署发布授权。加入 `-Notes` 时使用最多 2000 字的 UTF-8 文本。

```powershell
& .\platform\client\native\windows\publish.ps1 @publish -ClientVersion 2.6.9 -Notes .\changes.txt -AutoPublish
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
bun --no-env-file platform/release.ts --file .\PrismSetup.exe --key D:\PrismSigning\release-private.pem --version 2.6.9 --channel stable --dir D:\PrismFeed --publish
```

## 发布、检查与恢复

- **手动发布**。在「版本发布」刷新并核对版本、通道、大小、哈希与说明。点击发布并确认。相同通道的同一版本绑定首次发布的文件哈希。修正文件须使用新版本号。
- **自动发布**。服务启动及每 60 秒扫描签名清单。只有包含签名发布授权的新版本会自动上线。撤回后记录继续保留，重复扫描不会重新发布。管理员可以手动恢复同一制品。
- **检查更新**。Windows 在登录器读取同源 `GET /api/client/bootstrap?platform=windows&arch=x64&channel=stable&version=2.6.8`。只返回当前通道高于本机版本的最高可用版本。清单和安装文件分别验签、验哈希。用户确认后才下载并启动安装向导，取消或验证失败保留当前版本。请在安装前保存工作。
- **撤回或暂停**。撤回单个版本后停止提供对应下载，客户端可能收到其他仍高于本机的版本。关闭更新分发可暂停整个部署的分发。不会强制降级已经安装的版本，也不会追回已下载的文件。发生问题时发布更高版本的修复包。
- **备份与密钥轮换**。数据库备份保留品牌、策略和发布状态，登录会话不随备份恢复。应另行保管发布公钥、签名制品和清单，并独立备份离线私钥。轮换信任公钥时须另行交付固定新公钥的安装器。生产发布前应在隔离通道验证升级、取消、失败恢复和程序签名。
