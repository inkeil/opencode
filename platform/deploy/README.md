# 数智黄淮 Docker 部署

管理员在「平台管理 → 客户端管理」维护网关和桌面品牌，使用 Docker 或 Windows 节点自动构建或下载离线工具。详细步骤见[品牌、打包与版本发布](../CLIENT_MANAGEMENT.md)。Docker 服务端保存构建队列和已签名制品，构建节点主动领取任务，网关容器无需访问签名私钥。反向代理要允许 `/api/worker/` 的 4 MiB 分块和 Authorization 请求头，并为大文件下载预留足够时间。

校内访问时在本目录的 `.env` 设置 `PRISM_PUBLIC_ORIGIN=https://prism.example.edu`，替换为实际外部站点的根地址。在前置代理上配置证书并转发到本机回环端口。浏览器和 Windows 客户端均填写外部站点。默认仍是本机测试地址。更改外部站点会改变回调地址和客户端本地历史分区，须提前规划并重新登记。见[校园登录](../CAS.md)及[客户端管理与发布](../CLIENT_MANAGEMENT.md)。

升级到浏览器授权版时，请同步更新客户端，旧客户端的密码登录接口已停用。平台管理员在「个人设置 → 平台登录方式」添加 GitHub 或通用 OAuth 2.0 应用，复制页面上的固定回调地址到第三方应用。成员先用原账号登录，在「我的快捷登录」绑定。客户端临时监听的本机端口无需映射。详见[登录与授权](../README.md#登录与授权)。

在 Linux 使用 Docker Engine 和 Compose v2，在 Windows 使用 Docker Desktop 的 Linux 容器模式。需要支持 `docker compose up --wait` 的版本。运行目录为仓库中的 `platform/deploy`，请保留上级 `platform` 的服务源码。首次构建会使用 `oven/bun:1.4.4-slim`。切换 PostgreSQL 时还需要 `postgres:17-alpine`。

## 一键部署 Windows 客户端构建节点

保留完整的 Git 仓库，在 `platform/deploy` 目录执行以下任一命令。首次部署会启动网关、初始化账号并启动一个独立的 Linux 构建容器。请保存首次显示的管理员信息。已有部署会沿用所选数据库和网关配置。

| 宿主环境 | 部署命令 |
| --- | --- |
| Windows，Docker Desktop 使用 Linux 容器 | `.\prism.cmd builder` |
| Linux，Docker Compose v2 | `sh prism.sh builder` |

- 首次创建构建节点前，按 [Windows 模板构建说明](../client/native/windows/WINDOWS.md) 生成通用启动器和中文工作区。请在含有这些产物的仓库根目录构建，只有源码的 Linux 主机可从可信的 Windows 构建机复制对应的 `platform/client/native/windows/prebuilt/`。模板不含私钥或安装配置。首次构建镜像会从 Debian、GitHub 和 npm 获取 NSIS、Bun 运行时及许可证。后续后台一键打包直接使用镜像内的模板，变更品牌、版本或发布公钥时无需编译 Rust。服务端离线工具包下载仍需单独提供 ZIP。
- 新部署把签名私钥和节点令牌保存在 `builder_keys` 卷。临时的 `builder-init` 没有网络，只向网关数据卷写入公钥与节点令牌。常驻节点只读挂载签名目录，不挂载网关数据卷或 Docker 套接字。单独备份签名卷，常规数据库备份不含它。切勿将私钥放进代码仓库或网关数据目录。
- **已有 Windows 节点**先等打包结束，停掉旧节点。在本目录未跟踪的 `.env` 里设置 `PRISM_BUILDER_KEYS` 为原节点密钥目录的绝对路径。该目录须提供 `release-private.pem` 与 `platform.sqlite.worker.token`，容器内的 bun 用户须能只读访问。脚本核对已有公钥与令牌，冲突会停止并保留原文件。切换时不要重新生成密钥，否则已安装的客户端将无法信任新版本。
- 节点通过 Compose 内网访问 `http://server:8787`，只允许向客户端写入 `PRISM_PUBLIC_ORIGIN` 指定的外部地址，默认是本机回环地址。外部部署请配置 HTTPS 并保持后台预置地址一致。修改外部地址后再次运行 `builder`。节点不需要对外开放端口。
- 在「平台管理 → 客户端管理 → 客户端打包」确认显示 Docker 节点和最近心跳。首次保存品牌与预置地址后，选择未使用的版本号，点击「一键打包」。完成后先下载测试，审批发布是单独的操作。
- 默认每个 Compose 项目运行一个节点，容器重建后保持相同的匿名编号。同一网关使用多个 Docker 节点时，为每个独立服务指定不同的 `PRISM_NODE_SLOT`，避免多个副本共用编号。
- `docker compose --profile builder ps` 查看容器状态，`docker compose logs --tail 80 builder` 在本机排查编译器错误。只暂停节点可用 `docker compose stop builder`。原有 `start` 继续支持仅启动网关。执行 `stop` 也会停止节点，重启整套服务请用 `builder`。迁移数据库或关机前请先让构建队列空闲。


## 第一次启动

如需连接可信内网中的 HTTP 模型服务，在本目录 `.env` 中设置 `PLATFORM_HTTP_UPSTREAMS=http://<PRIVATE_IPV4>:8000/alpha/v1,http://<PRIVATE_IPV4>:8000/beta/v1`，换成实际的完整基础地址。仅接受私有 IPv4 地址，按地址、端口和路径逐条放行。调整后再次执行启动命令。HTTP 会明文传输对话和密钥，尽量使用 HTTPS。无需鉴权的上游请在后台选择「无鉴权」。

Windows 可双击 `prism.cmd`。也可以在 PowerShell 运行以下命令。

```powershell
cd platform\deploy
.\prism.cmd start
```

Linux 在仓库根目录执行以下命令。

```sh
cd platform/deploy
sh prism.sh start
```

打开 [本机控制台](http://127.0.0.1:8787)。首次空库会产生管理员 `admin@smarthuanghuai.local` 和随机密码。密码只在当前终端显示一次。请立即保存，登录后在「个人设置」修改密码。不要把首次启动输出转发到日志、聊天或自动化系统。初始管理员由短生命周期的工具容器创建，工具容器已关闭日志记录，服务容器不会收到这个明文密码。已有数据再次启动时不会重置密码。

默认引擎是 SQLite。宿主机只在 `127.0.0.1` 发布控制台与 API 端口。配置供应商时，容器中的 `127.0.0.1` 指向容器自身。外部供应商请使用可从容器访问的 HTTPS 基础地址。

## 日常操作

执行位置始终为 `platform/deploy`。项目名和端口要与第一次启动一致。脚本会调用 Compose 构建本地镜像并检查服务状态。日常部署请使用脚本以完成初始化并按需启动数据库。

| 目标 | Windows PowerShell | Linux |
| --- | --- | --- |
| 启动或更新服务 | `.\prism.cmd start` | `sh prism.sh start` |
| 查看当前引擎和容器 | `.\prism.cmd status` | `sh prism.sh status` |
| 迁移到 PostgreSQL | `.\prism.cmd postgres` | `sh prism.sh postgres` |
| 迁回 SQLite | `.\prism.cmd sqlite` | `sh prism.sh sqlite` |
| 生成可移植备份 | `.\prism.cmd backup` | `sh prism.sh backup` |
| 停止服务，保留数据 | `.\prism.cmd stop` | `sh prism.sh stop` |

### 切换数据库

先暂停新请求和后台修改，等账单中的预占请求完成。建议先运行一次 `backup`。不要同时运行多个管理命令。切换和备份会短暂停止服务，结束后重新启动。如果仍有预占，迁移会中止并尝试恢复服务。等旧服务完成结算后重试。

选择 `postgres` 时会自动生成随机数据库密码和连接文件，启动私有网络中的 PostgreSQL 17 并等待就绪。它没有宿主机端口。服务读取 `/run/prism/postgres.url`，PostgreSQL 读取 `/run/prism/postgres.password`。切换使用 `migrate.ts` 在独立目标中复制并逐表校验，完成后才更新引擎选择文件。切回 SQLite 后会停止 PostgreSQL 容器，保留原卷。重复选择当前引擎不会重复复制数据。

若命令异常终止，先用 `status` 确认引擎，再用 `start` 恢复服务。若引擎已切换但健康检查超时，检查 `docker compose logs --tail 60 server`。不要手动修改引擎选择文件、覆盖旧数据库或删除卷。

### 数据和备份

项目隔离三个命名卷。默认项目名为 `prism-local`。

| 卷 | 用途 |
| --- | --- |
| `data` | SQLite 文件、数据库选择文件、供应商主密钥 `/data/platform.sqlite.key` 和卷内备份 |
| `pg_config` | 随机 PostgreSQL 密码和连接文件 |
| `pg_data` | PostgreSQL 数据及迁移创建的数据库结构 |

不要使用 `docker compose down -v` 清理日常部署。即使启用 PostgreSQL，仍须保留 `data` 和 `pg_config`。每次切换会保留旧副本，请留足磁盘空间。

`backup` 为任一引擎生成一致的 SQLite 副本，移除登录会话与客户端临时通行凭据，保留个人 API 密钥记录、模型授权和历史账单。备份先写入数据卷的 `/data/backups/<编号>/`，随后复制到宿主机的 `platform/deploy/backups/<编号>/`。Windows 导出目录须位于本机 NTFS 固定盘。若宿主机复制失败，卷内备份仍保留。可以用 `docker compose cp server:/data/backups/<编号> <新的私有目录>` 另行取回。

**每份备份中的 `platform.sqlite` 和 `platform.sqlite.key` 必须配套保管。** 其中的主密钥可以解密托管供应商凭据。备份应另存到受保护的位置，避免随仓库、构建上下文或安装包分发。恢复到 Windows 便携版时，先停止服务，将同一快照的这两个文件放入新安装的空 `data` 目录，再启动并重新登录。环境变量供应商需要单独配置。

## 与现有实例并行测试

在同一终端中设置唯一的项目名和空闲端口，再运行以上命令。两个实例将使用不同的卷、网络和应用镜像。无需设置 `PLATFORM_DATABASE`、连接串、管理员密码或手动创建 PostgreSQL 数据库。

```powershell
$env:COMPOSE_PROJECT_NAME = 'prism-test-01'
$env:PRISM_PORT = '18987'
.\prism.cmd start
```

```sh
export COMPOSE_PROJECT_NAME=prism-test-01 PRISM_PORT=18987
sh prism.sh start
```

此时访问 [测试控制台](http://127.0.0.1:18987)。用同一项目名执行 `postgres`、`backup`、`sqlite`、`stop` 即可独立测试切换与备份。
