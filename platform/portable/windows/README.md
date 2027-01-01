# 数智黄淮（Smart Huanghuai）本机服务端（Windows x64）

## 客户端登录与快捷登录

本版支持[校园 CAS 登录](CAS.md)、[独立品牌、远程策略和 Windows 版本发布](CLIENT_MANAGEMENT.md)。从「平台管理 → 客户端管理」设置。便携服务默认只在本机回环地址提供服务，供独立验证。学校部署和移动端访问请使用有 HTTPS 入口的服务器。便携包不含发布私钥和学校凭据。带 `Start-Builder.cmd` 的版本附带可离线使用的 Windows 客户端工具包。

请使用支持浏览器授权的新版数智黄淮客户端。填入本机服务地址，点击「在浏览器中登录」，核对账号和权限后允许授权，返回客户端选择工作区。旧客户端的密码登录接口已停用。

管理员可在「个人设置 → 平台登录方式」新增 GitHub 或通用 OAuth 2.0 应用。将页面显示的固定回调地址登记到应用，填写 Client ID 和 Client Secret，启用并保存。通用服务还需支持 HTTPS、PKCE S256、表单提交密钥和 Bearer 用户信息接口。成员先用原账号登录，在「我的快捷登录」绑定。隔离网络可继续使用邮箱密码，或接入可达的企业授权服务。更换服务端口后须同步更新第三方应用的回调地址。

## 首次运行

1. 将 ZIP 完整解压到自己可写的本机 NTFS 目录，例如个人文档下的 `PrismServer`。不要在 ZIP 内运行，不要放在共享目录、网盘同步目录或可被他人修改程序文件的位置。
2. 双击 `Start.cmd`，保留控制台窗口。无需安装 Bun、数据库或申请管理员权限。首次运行会生成管理员账号和随机密码，仅在这个窗口显示一次。复制到密码管理器，登录后在个人设置中修改。不要重定向启动输出、保存终端记录或分享窗口截图。
3. 默认打开 http://127.0.0.1:8788 。如果未自动打开，手动访问这个地址。客户端填写相同的地址，不添加 /v1。首次启动使用空数据库，没有预置供应商、演示模型或成员。请在控制台录入供应商地址并选择鉴权方式，创建工作区、套餐和模型，授权并为工作区开通套餐、充值。
4. 停止前等待在途调用完成，在窗口按 Ctrl+C。确认进程退出后再备份、升级或迁移。再次运行沿用原账号，启动器不会重置密码。

端口被占用时，可在解压目录打开 PowerShell，运行下面的命令更换端口并跳过浏览器。换端口后，客户端也要修改地址。

    .\Start.cmd -Port 8790 -NoBrowser

仅监听 IPv4 本机回环地址，不能直接供其他电脑访问。启动器使用系统自带的 Windows PowerShell 5.1，脚本执行策略参数仅作用于本次进程。服务进程不加载 .env，也不继承系统里的管理员、主密钥、代理或供应商变量。迁移依赖环境变量的旧供应商时，请先改用控制台保存的连接。

## 本机试用客户端打包

1. 先从可信渠道核对便携包的 SHA-256，再完整解压到自己的本机短路径。构建机需要 64 位 Windows 和至少 3 GB 可用磁盘空间。
2. 启动 `Start.cmd` 后，另行双击 `Start-Builder.cmd`，保持两个窗口打开。启动器校验附带工具包的 SHA-256，解压至当前用户专用的临时目录。首次运行会生成独立的测试发布密钥和节点令牌。后续启动沿用这些凭据。无需安装 PowerShell 7 或联网下载依赖。
3. 在「客户端管理」保存品牌，打开「客户端打包」，使用与便携服务相同的本机地址。节点在线后单击打包，完成后下载安装程序，按需在「版本发布」审批。使用默认前缀和正式通道时，1.0.0 版的安装包名为 `SmartHuanghuai-1.0.0-stable-windows-x64.exe`。预置本机回环地址的安装包仅适用于同一台电脑。更换服务端口时两个启动器都要带上同一 `-Port`。
4. 需要在另一台离线电脑上打包时，下载工具包（默认名为 `SmartHuanghuai-windows-x64-kit.zip`）和配置。解压工具包，将配置命名为 `preset.json`，放到 `Build.cmd` 旁，再双击 `Build.cmd`。无需启动本机构建节点。默认生成手动安装版，签名发布见包内 README。

构建节点默认使用 `%LOCALAPPDATA%\PrismBuilder-<服务目录摘要>`。需要切换磁盘时，请在首次启动前指定一个独立的新目录，之后始终使用相同路径。以下命令只检查一次队列，最多处理一个任务后退出。持续运行时去掉 `-Once`。

    .\Start-Builder.cmd -Port 8790 -BuilderDirectory D:\PrismDemoBuilder -Once

私钥只保存在构建节点的 `keys` 目录。服务端只收到 `data\platform.sqlite.release.pub` 和 `data\platform.sqlite.worker.token`。请分别安全备份，勿分享目录或上传凭据。遇到已配置的其他密钥、缺失文件或令牌不一致时，启动器会停止，请恢复配套备份。迁移服务目录后请显式指定原构建目录。此同机配置仅用于本机试用，正式发布请按[客户端管理说明](CLIENT_MANAGEMENT.md)部署独立受控的签名节点。

## 连接内网模型

若上游只提供内网 HTTP，在 `Start.cmd` 同级新建 `http-upstreams.txt`，每行填写一个可信的完整基础地址，如 `http://<PRIVATE_IPV4>:8000/alpha/v1`。请把占位符替换为实际地址，保存后重新启动服务。仅允许私有 IPv4 地址，端口和路径必须逐条匹配。HTTP 会明文传输对话和密钥，优先使用 HTTPS。该文件是本机部署设置，迁移到其他机器时需重新核准地址。

在「供应商与模型」选择「无鉴权」可省略认证头。若需要发送 `Bearer empty`，选择「API 密钥（Bearer）」并填 `empty`。上游没有模型列表时，保存供应商后点「手动录入模型」，再到「模型访问」授权。

## 切换 SQLite 和 PostgreSQL

首次运行使用 SQLite。已有 PostgreSQL 实例时，可将本机服务接到该实例。便携包不包含 PostgreSQL 服务器，请提前准备可连接的数据库、专用账号和在库内创建 schema 及表的权限。

1. 新包先运行一次 `Start.cmd`，保存管理员信息并确认能登录。等待调用全部结算，按 Ctrl+C 停服。迁移前建议先双击 `Backup.cmd` 备份。迁移期间请关闭连接同一份数据的其他服务。
2. 双击 `Use-PostgreSQL.cmd`。首次按提示输入 `postgres://user:pass@host:port/db` 形式的连接串，输入内容隐藏。密码中的特殊字符应按 URL 编码。不要将连接串作为命令行参数，也不要放进 .env。远程连接请按照数据库服务方要求配置 TLS。
3. 迁移会复制账号、工作区和成员、授权、供应商、模型、套餐、密钥、余额、流水及审计记录。完成迁移后，程序自动更新 `data\platform.sqlite.engine`。看到切换成功提示后，重新双击 `Start.cmd`，确认当前引擎，使用原账号重新登录并核对数据。
4. 需要回到本机数据库时，先停服并备份，再双击 `Use-SQLite.cmd`。它从当前 PostgreSQL 复制最新数据，不能通过删除引擎文件来切换。重复选择当前引擎会跳过迁移。

连接串保存在当前 Windows 账号专用的 `data\platform.sqlite.postgres` 文件中，文件内容为明文。后续启动和切换自动复用。需要修改时先停服，在受保护的本机环境中用 UTF-8 无 BOM 编辑该文件。若正在使用 SQLite，也可将旧连接文件移至安全位置，再运行 `Use-PostgreSQL.cmd` 重新输入。

切换失败时请保留源数据库、主密钥和引擎文件。核对连接地址、账号权限、网络和剩余磁盘空间，按窗口提示排除故障后重试。首次切换未完成且仍在使用 SQLite 时，会清除本次新输入的连接串。不要手改引擎文件或用遗留的 SQLite 文件覆盖现有数据。

## 备份和迁移

- `app` 存放业务代码，`runtime` 存放运行时和启动辅助程序。`data` 下的 `platform.sqlite` 是数据库，`platform.sqlite.key` 是供应商加密主密钥。启动前将数据目录和数据库相关文件限制为当前 Windows 用户可访问。
- 停止服务后双击 `Backup.cmd`，备份生成于 `backups\年月日-时分秒`。也可以在 PowerShell 中指定全新目录。两种引擎都导出为 SQLite 快照和配套主密钥，不含 PostgreSQL 连接串、引擎选择文件和临时登录会话。备份拒绝覆盖。若中断，请勿使用名称以 `.partial-` 开头的目录。
- 数据库和主密钥一同泄露可导致上游密钥泄露。请将备份视为敏感数据，在受控的加密介质中传输和保存。不要把 data、backups 或含有它们的整个目录当作安装包分发。
- **迁移到新电脑**。停服后备份，将同版本 ZIP 解压到新目录，再把一次完整备份复制为 `data`。两个文件应直接放在 data 下。恢复后默认运行 SQLite，如需 PostgreSQL 可再次切换。若要继续使用原 PostgreSQL 库，可停服后安全复制整个程序目录，保留原连接文件、引擎选择文件和主密钥。不要让两台机器同时写入同一份数据。使用目标 Windows 用户复制，不保留旧机器的文件权限。
- **升级**。先停止并备份。整体替换 app，配套更新 runtime、脚本和许可文件，保留 data 与 backups。若要保持当前 PostgreSQL 连接，不要用 SQLite 备份目录替换 data。回退时使用旧程序及升级前的备份。
- **恢复**。停服后将原 data 改名保留，再把完整备份目录复制为 data。仅恢复主文件可能漏掉尚未写回的 WAL 数据。文件不齐时启动器会停止，不会生成替代密钥。密码遗失时只能使用仍掌握账号密码的完整备份恢复。

    .\Backup.cmd -Destination "D:\Prism-Backups\before-upgrade"

## 离线构建

在源码仓库根目录运行下列命令。提供已核验的 Windows x64 Bun（测试版本 1.4.4）及其对应的 BUN-LICENSE.md。如许可文件不在同目录，可用 -BunLicensePath 指定。输出必须是尚不存在的 ZIP。构建仅取列明的应用文件、启动器、运行时及许可，没有依赖下载步骤。

    powershell.exe -NoProfile -ExecutionPolicy Bypass -File .\platform\portable\windows\build.ps1 -BunPath D:\tools\bun.exe -Output D:\dist\SmartHuanghuai-Server.zip

默认只打包服务端。若需附带本机打包功能，先使用配套源码的 `platform/client/native/windows/New-OfflineKit.ps1` 和 `-PowerShellHome` 创建完整工具包，核对 SHA-256 后再用下列命令打包。不要提供他人修改过的 ZIP。脚本会核验工具包结构和关键脚本版本，并原样嵌入工具包及其摘要。

    powershell.exe -NoProfile -File .\platform\portable\windows\build.ps1 -BunPath D:\tools\bun.exe -Output D:\dist\SmartHuanghuai-Server-WithBuilder.zip -OfflineKit D:\dist\SmartHuanghuai-windows-x64-kit.zip

便携服务端 ZIP 内仍使用 `runtime/prism-windows-x64-kit.zip` 存放工具包。升级时保留原构建目录和凭据。

程序许可见根目录 LICENSE，运行时及其第三方组件说明见 runtime/BUN-LICENSE.md。SQLite 支持离线启动，使用 PostgreSQL 或访问远程模型时需要可连接对应服务。
