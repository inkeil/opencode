# 同步 OpenCode 上游

`inkeil/opencode` 的 `dev` 只镜像 `anomalyco/opencode:dev`。产品开发在 `agent-platform`，独立扩展放在 `platform/`，产品改动不要合回镜像分支。

## 本地同步

使用 Git 2.38 或更新版本，在 Linux Bash 或 Windows Git Bash 中从仓库根目录执行。需要完整历史、干净的工作区和已有的远程 `agent-platform` 分支。

```bash
git switch agent-platform
bash platform/sync-upstream.sh
```

默认只下载缺少的 Git 对象、核对分支关系并预演合并。确认来源提交和本地待发布数量后，选择以下操作。

- 先合并到本地，便于检查和测试，执行 `bash platform/sync-upstream.sh --apply`。
- 一次合并并发布，执行 `bash platform/sync-upstream.sh --apply --push`。它会重新检查最新上游，按需将镜像和工作分支原子推送到 `origin`，包括该分支本地尚未发布的提交。不会切换或更新本地 `dev`。

`origin` 必须指向 `inkeil/opencode`。若已有 `upstream`，它必须指向 `anomalyco/opencode`。未配置时直接使用上游公开 HTTPS 地址。脚本接受标准 GitHub HTTPS 和 SSH 仓库地址。

## 更新模型库

模型库来源是父项目随版本提交的 `packages/core/src/models-dev/snapshot.txt`，扩展只维护 `platform/`。上游快照变化时，预检会提示，执行 `--apply` 需要 Bun。脚本先合并到索引，再从索引读取快照，生成 `platform/models-dev.json` 并纳入同一个合并提交。无需联网拉取另一个模型库。若生成失败会暂停在未提交的合并状态，此时先检查上游格式变更，或按下文说明退出合并。

手动合并后在仓库根目录运行以下命令。第一条生成目录，第二条校验生成结果与当前快照是否一致。稀疏检出时会读取 Git 索引。

```bash
bun --no-env-file platform/sync-models.ts
bun --no-env-file platform/sync-models.ts --check
```

发布时重新打包服务端。已支持模型同步的 Prism 客户端可直接接收新目录。更新 OpenCode 大版本时，复核 `packages/core/src/models-dev.ts`、`variant.ts` 及 CLI 的 provider 配置格式，验证同名模型、手动覆盖、流式请求、工具调用和工作区撤权。新协议或新的推理字段需单独适配。

客户端通过 [Prism 档位插件](client/variants/index.js) 接入上游 `experimental.model.resolve`。升级 CLI 时核对该钩子和 `ctx.model.list()` 的返回结构，并确认 Windows 安装包包含插件目录。验收时先用有明确推理档位的模型建立会话，再移除该档位。原会话重开及目录热更新后，下一轮均应使用默认档位，其他有效档位和撤权结果应保持不变。

## 复核桌面布局和工作模式

Prism 的 Windows 发布版本由 `client/native/windows/package.ps1` 的 `ClientVersion` 管理，与 OpenCode 核心版本分别递增。同步时保留上游桌面、CLI 与 Bun 的版本核验，同时更新 `deploy/Builder.Dockerfile` 的下载校验值和截取范围，保持 Docker 与原生节点的客户端文件清单一致。检查 [发布签名约定](CLIENT_MANAGEMENT.md)、[校园登录](CAS.md)、数据库迁移表清单及 Docker、便携服务端打包清单。用同一发布公钥构建隔离的新旧版本，验证签名拒绝、版本撤回和原工作区保留。

这些扩展都在 `platform/client/`。同步上游时保留原桌面程序，按下列顺序核对边界。

1. 对照 `packages/desktop/plugins/opencode.d.ts` 和实际打包版本，检查 [Rune 布局插件](client/native/rune/layout.js) 使用的 `sidebar.footer`、`composer.before`、`composer.toolbar`、`new-session.composer.after` 及设置页。确认原生 `select-project` 仍在新草稿中选项目，取消选择不会搬动历史。
2. [首次布局](client/native/layout.ts) 只在 Prism 的 `RUNE_DIRS_ROOT` 生效。新工作区走 Rune 首次导入，旧工作区按已知存储版本合并导航设置并写入一次性标记。升级 Rune 时核对 `settings.v3`、`layout`、存储迁移版本和 `opencode-storage` 的 `boot_record.rs::unstamp`。遇到未知版本或锁定时跳过。复测新旧配置、已打开的标签和草稿、手动改回列表后重启，避免覆盖个人偏好。
3. [办公助手](client/office/index.js) 使用 `agent.transform` 提供指令，桌面启动配置声明主智能体。检查 `Composer.Agent/SetAgent` 与 CLI 智能体目录一致，在同一对话按 Build → 办公 → Build 切换，验证办公指令激活、撤销以及新对话隔离。保留模型和权限规则。核对 [Windows 打包清单](client/native/windows/package.ps1) 包含档位、办公、代码、历史检索插件及布局文件。
4. [历史对话检索](client/history/index.js) 通过 `tool.transform` 限制原生 `opencode_session_search` 与 `opencode_session_read` 的范围。升级后用两个项目复测直接工具和 Code Mode，确认显式目录、会话 ID 和 `scope: "all"` 都不能越过项目设置。核对核心 `session/search-index.ts` 的索引版本和 SQL 哈希，确保分词变化会触发已有索引重建。重建工作区 CLI 后验证中文短词及中英混排。
5. 核对 Rune 发送的 `@session:ses_…`、`prompt` 和 `context` 钩子中的用户消息元数据。连续排队两次不同会话选择，再发送普通问题，检查检索范围逐轮切换。[回答来源](client/native/rune/history.js) 依赖 `session.message.footer` 提供首条助手消息 ID 和步数，从原生消息分页读取工具元数据 `prismHistory`，包括 Code Mode 内层的 `toolCalls`。复测多步问答、重启后来源定位和切换项目范围。

## 复核登录与打包

Prism 的浏览器授权逻辑位于 `platform/`。服务端 `oauth.ts` 处理客户端授权码，`identity.ts` 处理第三方登录和账号绑定。Windows 启动器、源码桌面和 CLI 复用 `client/oauth.ts`。这些功能独立于上游模型供应商的 OAuth 登录。

1. 若更新了控制台，请在 `platform/console` 重建 `platform/web`。核对 Docker 和 Windows 便携版服务端都包含这两份服务端模块及新版静态资源。[Windows 客户端打包脚本](client/native/windows/package.ps1) 应包含 `client/oauth.ts` 和插件，保持服务端代码、数据库及应用密钥在安装包之外。
2. 先升级[平台服务](README.md#登录与授权)，再升级[客户端](client/README.md)。验证浏览器拒绝、取消、超时后可以重试，授权成功才显示工作区，退出后可以切换账号。对启用的快捷登录方式，检查已有绑定能登录、未绑定账号得到提示。
3. 核对上游 `--server`、`--plugin-dir` 及 Rune 插件接口。进入工作区后查看 `/prism`，确认同一平台、账号、工作区的升级前对话仍可见，其他账号或工作区不能从当前窗口访问。按[安装与验收说明](client/native/windows/WINDOWS.md#安装与验收)复测安装包。

## 复核远程项目

- 对照 Rune 的 `Servers`、`Server`、`Layout.OpenProject` 和原生添加服务器对话框。用两个独立服务检查密码错误、连接取消、瞬时错误重试和切换项目，确认原会话、草稿不会改变归属。检查 `/api/info` 的响应与健康缓存是否对应同一地址和凭据。
- [远端插件](client/remote/index.js) 使用项目级 RPC、`provider.transform`、`provider.reload` 和 `http.request`。升级后用空项目验证首次安装的 `fs.write` 收到原始文件内容，并检查预装插件、工作区和个人模型的流式响应、取消、停止授权及断线过期。检查原有远端模型仍可用，本机密钥不进入远端项目。
- 重建 Rune 工作区和 Windows 客户端，核对 PowerShell、Docker 打包及 Docker 构建上下文中的插件清单。旧版 Rune 的 `Server.RequestAsync` 会把文件内容编码成 JSON，无法正确安装项目插件。

## 复核模型选择与错误处理

- 对照上游 `packages/core/src/models-dev/snapshot.txt` 核实站点 ID、接口地址和协议。桌面排序与中文检索由 `client/native/windows/locales/providers.ts` 在构建副本上应用。保留收藏、最近使用、明确选择和搜索结果。网关及个人模型预设共用 `client/model-order.ts`。
- 复测 `/prism-models` 的列表、手填、移除与账号隔离。客户端只向模型服务进程开放 `prism` 和 `prism-personal` 两个本机通道。两者使用不同的临时凭据，个人密钥不进入项目、进程参数或网关数据库。核对 Windows 和 Docker 的打包清单是否一致。
- 检查上游 Chat Completions 解析器和错误重试判定。用临时服务模拟输出中断、限流和内容过滤，核对主请求次数、标题请求、已显示文本和结算状态。出现部分输出后不能因为错误码变化重放请求。客户端中文提示由 `locales/model-errors.rs` 应用于对话、重试和通知，需要重建工作区模板。

## Codex Cloud 只能读取自己的 fork 时

先在 GitHub 的 `inkeil/opencode` 仓库切换到 `dev`，用 **Sync fork → Update branch** 快进同步。若提示分叉或丢弃提交，停止操作并检查差异。

```bash
bash platform/sync-upstream.sh --from-origin
bash platform/sync-upstream.sh --from-origin --apply
```

此模式直接信任 `origin/dev`，无法核实它与上游是否一致。若环境允许推送，可在第二条命令末尾加 `--push`，仅更新 `agent-platform`。云端若处于临时分支、浅克隆或无法访问标准 GitHub 远端，请在完整的本地克隆中运行。

## 同步后复核品牌和打包

同步前后对照 `packages/core/src/flag/resolve.ts` 的发布版模型匹配规则与 `platform/client/model-order.ts`。正式版应测试自定义别名、工具能力关闭、开启与关闭 Code Mode 时的结构化搜索。桌面编译前先运行 `bun --no-env-file platform/client/native/windows/locales/apply.ts --check packages/desktop`，核对工作区账号和 Browse 适配。仅在独立副本应用这些改动。CLI 的独立构建副本另由 `workspace/project.ts` 校验项目配置与托管账号入口。

品牌和构建逻辑仅放在 `platform/`。上游 Rust 桌面程序、CLI、Bun 版本和 Prism 客户端版本独立管理。上游代码不携带厂商名称、服务地址、图标或签名材料。

1. 先用独立目录准备新版上游桌面运行时与 CLI。核对 [Windows 打包说明](client/native/windows/WINDOWS.md) 和 [文件清单](client/native/windows/preset.ps1)。新增依赖时更新清单，避免递归复制工具目录。核对桌面插件加载、主窗口图标和关闭流程。
2. 通过 `New-OfflineKit.ps1` 重新生成工具包。同步更新在线节点和后台供下载的 ZIP。检查导出的 `schema` 与节点的预置配置格式，保留原数据库、品牌标识、安装标识、用户目录和原签名私钥。
3. 在测试环境各构建一次通用包和品牌包。检查首屏、断网回退、品牌及快捷方式改名、会话目录、桌面授权、模型同步。对比网关首页、授权页和管理控制台的实时品牌。用测试通道打包并批准一个更高版本，确认错误品牌、通道和签名均不能更新。
4. 服务端新增模块时同步核对 `deploy/Dockerfile`、`deploy/Dockerfile.dockerignore`、`portable/windows/build.ps1`，前端源文件变动后重建 `web/`。安装包、工具 ZIP、预置 JSON、构建节点凭据与本机配置只保存在仓库外。

## 同步被阻止时

- 工作分支落后或分叉时，先执行 `git fetch origin`，再用 `git log --oneline --left-right HEAD...origin/agent-platform` 核对差异。仅落后时可用 `git merge --ff-only origin/agent-platform`。
- 上游改动触及 `platform/` 或预检出现冲突时，工作树保持不变。核对输出的来源 SHA 后，如决定手动合并，执行 `git merge --no-ff <来源SHA>`。解决冲突、检查差异并提交，或在合并中用 `git merge --abort` 退出。
- 镜像分叉、推送被拒或不支持原子推送时，检查远程历史和分支保护规则。推送失败会保留本地合并结果。不要强推。
