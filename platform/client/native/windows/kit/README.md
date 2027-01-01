# 数智黄淮（Smart Huanghuai）Windows x64 客户端离线打包

## 快速开始

1. 从平台管理员取得受信任的工具包和打包配置。比对管理员另行提供的 ZIP 文件 SHA-256，确认版本正确后解压到本机可写的短路径。不要直接在压缩包内运行。
2. 在管理后台「客户端管理 → 客户端打包」核对应用名称、「品牌设置」中的文件名前缀、Logo、服务端地址、是否允许修改地址、版本号和通道，导出 JSON。将文件放在本工具包根目录并命名为 `preset.json`。请勿把密钥写进配置。
3. 双击 `Build.cmd`。在本机写入品牌资源，制作并校验安装程序。不会打开安装向导或连接平台。如果包内没有 powershell 文件夹，请先在本机安装 64 位 PowerShell 7.2 或更高版本。构建机需要 Windows x64 和至少 3 GB 可用空间。
4. 在 `output` 的通道版本目录取出安装程序，校验同目录 SHA256SUMS.txt。再次构建同一版本时先移走旧的产物，已发布的安装程序应递增版本。确认安装向导、登录页品牌和服务地址均正确再分发。

数智黄淮的安装包名形如 `SmartHuanghuai-1.0.0-stable-windows-x64.exe`。安装后主程序为 `SmartHuanghuai.exe`，安装向导和快捷方式显示「数智黄淮」。自定义品牌使用各自的文件名前缀。未设置前缀的旧配置继续用显示名命名安装包。

## 签名和发布

直接双击生成的安装包可用于首次手动安装与测试。默认不内置发布公钥，只提示更新。需要接收有签名的更新时，可在工具包根目录打开 PowerShell 7.2 以上版本运行以下命令。

```powershell
.\Build.ps1 -ReleasePublicKey D:\Signing\release-public.pem
```

在授权的离线发布机上可改用私钥签名构建。以下方式只生成待审核版本，需要另行手动发布。

```powershell
.\Build.ps1 -Preset D:\Exports\preset.json -PrivateKey D:\Signing\release-private.pem
```

保留输出目录内的 release-public.pem，将公钥通过受控渠道交给管理员。只将 releases 内的哈希命名安装包和 JSON 清单同步到平台发布目录，先复制安装包，再复制清单。签名私钥只由发布机保管。在线节点的认证令牌仅由指定的节点和平台管理员保管。二者都不能放入工具包、预置配置或发布目录。

工具包还包含 platform\client\native\windows\worker.ps1，授权的 Windows 节点可以用它连接平台，按后台任务自动打包。双击本地 Build.cmd 无需启动节点。
