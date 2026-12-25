# 棱镜 · 自托管 Agent 控制台

独立进程，使用 Bun 1.4.4 和 TypeScript，支持 SQLite 与 PostgreSQL。控制台和 OpenAI 兼容网关共用一个端口。运行时无需安装 npm 依赖，也无需编译父仓库。上游同步见 [UPSTREAM.md](UPSTREAM.md)。

## 控制台与前端开发

平台管理员从「概览」创建工作区，在「供应商与模型」测试连接并导入或手动添加模型，再到「模型访问」授权。在「套餐与充值」开通套餐并分配点数后，成员可使用桌面客户端或个人 API 密钥。工作区管理员可以管理成员、预算和审计。概览按 UTC 展示最近 7 天已结算的调用和消耗，普通成员只查看自己的用量。

前端位于 `platform/console`，使用 React 19、Tailwind CSS 4 和 Vite 7。依赖与上游工作区隔离。修改前端时在该目录使用 Bun 1.4.4 和 Node.js 24，执行以下命令。

```sh
bun install --frozen-lockfile
bun run build
```

将源码和 `platform/web` 下的四个构建文件一起提交。Windows 和 Docker 打包直接使用这些静态资源，不需要在目标机安装 Node.js、访问 CDN 或执行前端编译。不要将其他文件存入构建目录，重建会清空该目录。

热更新开发时请使用独立的测试数据库。按下方源码部署说明启动后端，使用端口 8787，并仅为这个后端进程设置 `PLATFORM_ORIGIN=http://127.0.0.1:5173`。在 console 目录另开终端运行 `bun run dev`，从 <http://127.0.0.1:5173> 登录。Vite 将 /api 转发到后端，页面来源必须匹配。发布版请恢复实际访问地址。

## Windows 便携版

Windows x64 可使用[便携版服务端](portable/windows/README.md)。解压到个人可写的 NTFS 目录后双击 `Start.cmd`，默认使用 <http://127.0.0.1:8788>。首次启动在窗口内显示管理员账号和随机密码。运行时已随包提供，无需 Docker。便携版仅供本机使用，关闭服务窗口会停止服务。

迁移前等待调用完成，停止服务，双击 `Backup.cmd`。将新程序解压到空目录，把备份复制为程序旁的 `data` 文件夹，其中须包含 `platform.sqlite` 和同一快照的 `platform.sqlite.key`。不要把含数据和密钥的目录作为安装包分发。

## 数据库切换与迁移

管理员在「个人设置」查看当前数据库。SQLite 默认启用。可选以下任一部署方式。

| 部署方式 | 迁入 PostgreSQL | 迁回 SQLite |
| --- | --- | --- |
| [Docker Compose](deploy/README.md) | 在 deploy 目录运行 `prism.cmd postgres` 或 `sh prism.sh postgres`，自动准备 PostgreSQL | `prism.cmd sqlite` 或 `sh prism.sh sqlite` |
| [Windows 便携版](portable/windows/README.md) | 停服，双击 `Use-PostgreSQL.cmd`，首次输入已有数据库连接串 | 停服，双击 `Use-SQLite.cmd` |
| Bun 源码 | `bun --no-env-file migrate.ts postgres` | `bun --no-env-file migrate.ts sqlite` |

源码方式请先进入 platform 目录。复用原安装的绝对路径 PLATFORM_DB、供应商主密钥和相应环境。设置 PLATFORM_POSTGRES_URL_FILE 指向仅服务账号可读、内容为 PostgreSQL URL 的 UTF-8 文件。请使用专用数据库及有建 schema 权限的账号，远程连接请配置 TLS。已有平台先运行升级后的服务完成表结构更新，然后等待请求结算并停止所有实例。使用 `bun --no-env-file migrate.ts status` 确认当前引擎，执行迁移成功后重启。任一方式均应先备份，单个安装同一时刻只运行一个写入服务。

切换总是从**当前库**复制数据，含账号、授权、会话、套餐、流水、审计与加密凭据。迁移按表核对字段、行数和内容摘要，检查外键、主密钥及编号，再替换 `PLATFORM_DB.engine`。有预占、主密钥不匹配或连接失败时不会切换。重复选择当前库不会复制。新 PostgreSQL 数据写入独立的 `prism_<随机值>` schema，原 schema 保留。回迁 SQLite 时原本机文件以 `.before-...` 保存。旧副本不会同步后续写入，请勿手动改引擎文件或直接切回历史文件。确认备份和保留范围后再管理旧副本。

停服后可用 `bun --no-env-file migrate.ts backup /安全目录/platform.sqlite` 将当前业务数据导出为新的 SQLite 文件，省略登录会话和客户端临时凭证。此命令只生成数据库，另需保管配套主密钥。恢复到空目录后默认使用 SQLite，再按需迁入 PostgreSQL。直接搬迁原安装时还须保留 `.engine`、`.engine.required`、连接配置与数据库服务本身。把原 PostgreSQL 地址带到另一台机器不会复制远端数据库。

## 本地启动

在仓库根目录执行以下 Bash 命令。供应商和模型可以在启动后通过浏览器添加。

```bash
cd platform
bun --version
export ADMIN_EMAIL=admin@example.org
read -rsp '首次管理员密码（12 至 256 位） ' ADMIN_PASSWORD
export ADMIN_PASSWORD
bun run start
```

打开 <http://127.0.0.1:8787>，使用上面的邮箱和密码登录。首次启动自动建表，默认数据库为当前目录的 platform.sqlite。管理员只在空库初始化一次，后续从启动环境移除 ADMIN_PASSWORD。重设环境变量不会改密码。个人设置可修改密码并注销全部控制台会话，API 密钥单独撤销。

| 环境变量 | 说明 |
| --- | --- |
| PORT | 默认 8787，仅监听 127.0.0.1 |
| PLATFORM_ORIGIN | 默认 http://127.0.0.1:8787，须与浏览器地址的协议、主机及端口一致，更改端口时一并设置 |
| PLATFORM_DB | 建议使用持久卷中的绝对文件路径，父目录需提前创建并仅允许服务用户读写 |
| PLATFORM_DATABASE | 可选，空安装可指定 postgres 或 sqlite。首次成功连接后持久化选择。用切换脚本前移除此固定值，避免与切换选择冲突 |
| PLATFORM_POSTGRES_URL_FILE | PostgreSQL 连接串文件，优先于直接配置的 PLATFORM_POSTGRES_URL。格式为 `postgresql://user:password@host:5432/database`，不要提交真实值 |
| PLATFORM_MASTER_KEY_FILE | 推荐使用独立、只读、持久化的密钥文件，包含 32 个随机字节编码成的 64 位十六进制文本。也可通过 PLATFORM_MASTER_KEY 注入同格式的值，后者优先 |
| UPSTREAM_DEV_URL、UPSTREAM_DEV_KEY | 兼容原有的服务端配置。代号 DEV 可替换为大写字母、数字和下划线组合。仅修改环境变量的方式需要重启 |

## 管理供应商

平台管理员在「供应商与模型」中填写名称、OpenAI Chat Completions 兼容的 API 基础地址，选择鉴权方式。按供应商文档决定是否保留 `/v1`。地址不要带 `/chat/completions`、`/models`、查询参数或登录信息。不同的基础路径应分别建供应商。上游请求不跟随重定向。

- 默认选择「API 密钥（Bearer）」。若上游需要 `Bearer empty`，密钥填写字面值 `empty`。若上游不要求认证，选择「无鉴权」，拉取目录和问答都不会发送 Authorization 请求头。客户端仍须正常登录并取得模型授权。
- 公网使用 HTTPS。默认仅允许本机回环使用 HTTP。对可信内网，可由部署方设置 `PLATFORM_HTTP_UPSTREAMS`，用逗号分隔完整的 HTTP 基础地址，如 `http://<PRIVATE_IPV4>:8000/alpha/v1,http://<PRIVATE_IPV4>:8000/beta/v1`。把占位符替换为实际地址。仅允许 RFC 1918 定义的私有 IPv4 地址，端口和路径必须逐条匹配。请确认服务端容器能访问这些地址。HTTP 会明文传输输入、输出和密钥，优先选择 HTTPS。更改名单后重启服务，Docker 需按新配置重建容器。普通模型增删不需重启。
- 「测试连接」和保存后的自动拉取仅请求 `GET {基础地址}/models`，不会发送对话或扣工作区点数。目录请求失败时，可在保存供应商后点「手动录入模型」，填写真实上游模型 ID，核对客户端别名和单价。拉取不会自动创建模型、修改计价或开放工作区访问。

沿用密钥鉴权时 Key 留空可保留原值。更换地址或从无鉴权切回密钥鉴权时必须重新输入 Key。保存无鉴权会清除原托管密钥。已有环境变量供应商可通过填入新 Key 或选择无鉴权转为后台托管。保存后从下一次请求起生效，已发出的请求仍使用原配置。启停供应商和修改同名模型会影响所有已授权的工作区。

后台托管的 Key 使用 AES-256-GCM 加密，绑定供应商名称和基础地址。控制台只显示配置状态。若没有显式配置主密钥，文件数据库在第一次保存供应商凭据时会在数据库路径后加 `.key` 生成独立密钥文件。容器请将它持久化，或单独挂载 PLATFORM_MASTER_KEY_FILE。**数据库和主密钥应分别备份并限制读取权限**。丢失主密钥将无法解密原凭据。不要将密钥放进源码、构建目录或请求日志。

## 模型能力

在「供应商与模型」添加、编辑或批量导入模型时，后台按**上游模型 ID** 匹配内置的 OpenCode 模型库。匹配只读本地目录，不请求供应商，不改写基础地址、上游 ID、平台别名、计价或授权。相同 ID 可能对应多个部署，优先使用供应商域名、名称和带供应商前缀的 ID。未指定命名空间时也会比较末段 ID，不猜测量化后缀或未知版本。旧版来源有提示。

1. 核对上下文、最大输入与输出、输入类型、工具、温度、推理开关和强度。内网部署可能配置了不同的上限。未知型号沿用文本输入、工具、32,000 上下文、4,096 输出的默认声明。默认声明不会给外部 API 调用强加 4,096 输出限制。
2. 选择「能力来源」可指定某个供应商的同名条目，仅复用其能力。自动模式随服务端内置目录升级，指定条目消失时保留选择时的快照。点「手动调整」可按部署设置数值、推理字段和输出长度字段。手动值随数据库备份与迁移保留，点「恢复自动匹配」并保存可重新跟随目录。
3. 保存后可按需测试文本、工具、流式、图片及推理。每次点击发送一条固定测试请求，可能消耗上游额度，写入平台审计，不扣工作区点数。测试不执行模型建议的工具，也不自动修改能力。推理测试检查默认模式下返回的独立推理字段。
4. 到「模型访问」授权工作区。新版 Prism 客户端每 15 秒检查一次，空闲时更新。网关会过滤禁用的工具定义和温度，并按配置处理输出上限。工具历史和图片消息仍须上游支持。旧客户端请先升级一次。

能力库是参考值。网关仍使用 OpenAI Chat Completions 兼容接口，指定参考来源不会切换协议。更新目录及同步父仓库见 [UPSTREAM.md](UPSTREAM.md)。

## 目录、权限和账务

- 在「供应商与模型」勾选上游模型，批量核对别名和单价，每批最多 100 个。遇到冲突整批回滚。新模型默认启用，需另到「模型访问」逐区授权。停用保留原授权。删除模型会撤销所有工作区的授权，保留历史流水。同名重建不会自动恢复权限。删除供应商前先转移或删除关联模型。
- 「工作区与账号」支持查找、重命名工作区、重置普通账号密码、停用、删除和恢复。删除会保留历史记录与成员关系，在已删除列表中恢复后直接启用。停用或删除会撤销相关密钥和客户端凭证，恢复后需重新生成。修改或重置密码会退出该账号的所有登录会话，不影响独立 API 密钥。
- 在「成员管理」添加已有账号、调整角色或移除。只有平台管理员能任免工作区管理员。移除成员立即撤销本区密钥，重新加入仍计入当月用量。API 密钥只展示一次，撤销后才能从列表删除，历史流水保留。
- 在「套餐与充值」编辑或下架套餐，已发放的权益保留到期。有效期内续订会追加次数并顺延期限，过期后续订会重新计算。切换或终止套餐会清空剩余次数，余额保留。有预占时暂不能改变订阅。
- 「账单流水」支持查询、按日期和状态筛选及导出 CSV。充值记错时由平台管理员在原记录上全额冲正，需可用余额充足，保留原记录并新增一笔反向流水。普通成员仅能查看本人流水，工作区管理员可查看本区流水与操作审计。平台管理员还可按全局范围查看操作。
- 「个人设置」可查看登录会话、退出其他会话或修改密码。

## 从空库完成第一笔调用

1. 进入「工作区与账号」创建工作区，左上角确认当前工作区。需要多人使用时创建普通账号，通过安全渠道交付初始密码并要求首次登录后改密。在「成员管理」输入已有邮箱、选择角色并保存。
2. 在「供应商与模型」添加并启用供应商。保存后从拉取的列表选择上游模型或手动填写 ID，将模型别名设为 demo，每次 3 点，启用并保存。
3. 在「模型访问」给当前工作区授权 demo。新模型默认无授权。停用供应商、停用模型或取消授权都会阻止后续调用。
4. 在「套餐与充值」保存套餐，例如 30 天 100 次。在当前工作区开通，输入已核实的收款流水号人工充值，例如 500 点。每个工作区内相同流水号只接受一次。充值时可用余额和预占合计不能超过 9 万亿点，以免影响失败退款。系统不发起支付。
5. 在「用量预算」按需设置工作区和成员月预算，例如 300 点和 60 点。0 表示该层不限。账户余额、订阅次数和两层预算同时生效。
6. 在「API 密钥」生成个人密钥，立即安全保存。只返回一次，丢失时撤销后重新生成。另开终端验证。

```bash
read -rsp '工作区 API 密钥 ' PRISM_API_KEY
export PRISM_API_KEY
base=http://127.0.0.1:8787/v1
curl -fsS "$base/models" -H "Authorization: Bearer $PRISM_API_KEY"
curl -N "$base/chat/completions" \
  -H "Authorization: Bearer $PRISM_API_KEY" \
  -H 'Content-Type: application/json' \
  -H "Idempotency-Key: $(bun -e 'console.log(crypto.randomUUID())')" \
  -d '{"model":"demo","stream":true,"messages":[{"role":"user","content":"你好"}]}'
```

非流式将 stream 改为 false。支持单候选、工具定义、tool_choice、并行工具调用及增量 tool_calls，工具执行由客户端负责。上游需要支持 store=false，返回 usage.total_tokens，流式还需支持 stream_options.include_usage、finish_reason 和 [DONE]。按 OpenCode v2 支持的结束原因结算。缺少用量、非法或缺失结束原因、上游报告 error 或 network_error、流不完整均按失败处理。400、413、422 检查调用参数与上下文长度，401 检查密钥，403 检查订阅和授权，409 检查幂等标识，429 且错误码为 insufficient_quota 时检查余额、次数和预算，502 检查上游配置及协议。

## OpenCode v2

推荐使用[棱镜客户端](client/README.md)。Windows x64 安装版从桌面打开 OpenCode Prism，直接登录或选择「一键体验」，详见[打包与更新说明](client/native/windows/WINDOWS.md)。从源码启动时，在 platform 目录运行 `bun run desktop` 打开登录窗口，或运行 `bun run client login me@example.org` 登录 CLI。客户端自动同步工作区、模型、余额和套餐用量，使用客户端时可以跳过上面的个人密钥创建步骤。

### 手动配置已有 API Key

将 [opencode.json.example](opencode.json.example) 内容放入目标项目的 opencode.json，已有配置时合并 providers 和 model。按真实模型调整能力和上下文限制。远程部署时将 baseURL 换成控制台 HTTPS 地址加 /v1。确认启动 CLI 的终端已导出 PRISM_API_KEY，配置保留环境变量占位符。

```bash
opencode run --standalone -m prism/demo '回复 OK'
```

在本仓库已安装开发依赖时，也可以从仓库根目录使用源码 CLI。

```bash
config_dir=$(mktemp -d)
cp platform/opencode.json.example "$config_dir/opencode.json"
export OPENCODE_CONFIG="$config_dir/opencode.json"
cd packages/cli
bun run src/index.ts run --standalone -m prism/demo '回复 OK'
```

一次 Agent 任务可能产生多次模型请求，每次单独计费。网关不会保存对话。客户端和上游服务的数据保留策略需另行核实。

## 权限和账务规则

| 角色 | 范围 |
| --- | --- |
| 平台管理员 | 全局账号、工作区、工作区管理员任免、供应商、模型授权、套餐、充值、工作区和成员预算、全局与当前区审计 |
| 工作区管理员 | 当前区普通成员的添加、移除和预算、全区密钥撤销、流水和审计 |
| 成员 | 已加入工作区的订阅、余额、总预算和授权模型，自己的密钥、个人预算与调用流水 |

密码由 Bun.password 哈希，12 小时会话使用 HttpOnly、SameSite=Strict Cookie，HTTPS 下启用 Secure。管理写入要求同源 JSON 请求。密钥绑定账号和工作区，数据库留前缀和摘要。移除成员会永久撤销该区个人密钥。撤销和权限变更在新请求准入时生效。

- 费用按模型固定整数点数计算，token 总量作为用量记录。SQLite 立即事务串行检查权限、订阅、两层预算、余额及次数，扣减可用余额并预占一次。网络请求在事务外执行。每笔只有预占状态可以进入结算或释放，失败释放会返还点数与次数。
- 月预算按请求开始时间归入 UTC 自然月，每月 1 日 00:00 自动切换统计窗口，统计已结算及预占。历史流水保留。移除后重新添加同一邮箱会恢复该区的成员月预算和本月用量，之前的密钥保持撤销。套餐按开通时刻起每个有效日 24 小时，到期停止准入。重新开通立即替换并重置次数，保留余额与月用量，有预占时禁止替换。
- 客户端应为每次逻辑请求生成唯一 Idempotency-Key，网络重试复用同一个值。范围为单个 API 密钥，重复请求返回 409，包括已释放的记录。不会回放对话。未提供标识时每个 HTTP 请求独立计费，无法自动识别客户端重发。账单展开流水号可见密钥编号与标识摘要，平台管理员还能查看路由快照。
- 请求超时 180 秒。上游失败、结算前客户端中断或流不完整时释放预占。启动时及每分钟回收超过 4 分钟的遗留预占。以收到有效完整上游结果为结算点，结算后下游掉线不退款。部分流已送达但最终失败时平台承担上游成本。
- 审计支持按操作者、动作和对象搜索。控制台不返回供应商密钥，网关不透传上游错误正文或响应头。账本与审计存于同一数据库，未提供独立防篡改存档。

## 自托管部署

推荐单机单实例、本地持久盘、非特权用户和服务管理器。将工作目录设为 platform，启动命令使用 Bun 的绝对路径加 server.ts，密钥由服务管理器注入。设置 PLATFORM_ORIGIN 为外部 HTTPS 源，例如 https://agent.example.org，在同一主机用反向代理终止 TLS。Nginx 的 HTTPS server 块内可使用以下配置。

```nginx
location / {
    proxy_pass http://127.0.0.1:8787;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header Connection "";
    proxy_buffering off;
    proxy_read_timeout 210s;
    client_max_body_size 8m;
}
```

仅允许可信网络或 VPN 访问，在入口限制登录频率和并发。应用按邮箱和直连地址每分钟各限制 20 次登录尝试，反代后的用户共享直连地址。禁用请求体、Authorization 和 Cookie 日志。不要将数据库或环境文件作为静态文件发布。定期使用 SQLite 在线备份或停服后备份数据库及 WAL，升级前验证恢复。未实现多机调度、自动续费、真实支付、密码找回或上游成本对账。

## 历史参考与取舍

参考本仓库 MIT 历史提交 [5caf1f9f](https://github.com/inkeil/opencode/tree/5caf1f9f6f5f30e13fc50a788ad953d97ae3748f/packages/console/core/src) 的业务规则，在 platform 内独立实现。

- user.ts 和 key.ts 提供成员角色、月限额、个人归属和管理员撤销的参考，新增密钥仅展示一次。
- model.ts 的工作区禁用机制改为默认拒绝、逐区显式授权。
- billing.ts 的充值、用量记录和月预算改用 SQLite 点数流水，区分预占、释放和结算。
- subscription.ts 包含滚动、周和按订阅日计算的月窗口。本版采用固定套餐有效期与独立 UTC 自然月预算，方便人工对账。未移植旧凭据、Stripe、云资源或旧数据库。
