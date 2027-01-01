# 数智黄淮 Windows x64 兼容启动器

用于构建机缺少配套 Rust 启动器和中文工作区模板时的独立试用包。保留标准打包脚本与模板校验。此目录不参与原生版构建。

- 使用与仓库版本相同、经过发布摘要核验的 Windows x64 桌面、配套 DLL、CLI、语言文件和许可证。桌面 EXE 与 DLL 要同名前缀，主程序以 `SmartHuanghuai.exe` 运行。保留上游文件内容和签名。
- 由平台管理后台导出 `preset.json`，按 `preset.ps1` 或 `docker-package.ts` 的规则校验。仅支持文件名前缀为 `SmartHuanghuai`、带 PNG 标志和 HTTPS 根地址的「数智黄淮」配置。打包时把这份公开配置作为 `campus.json` 嵌入。不要把校内地址、证书、用户数据或私钥提交到仓库。
- 在 Windows 上使用 .NET Framework 4.8 的 C# 编译器，或在 Linux 上使用兼容的 Mono 编译器。构建时可另加程序集版本资源。以下命令在本目录执行，假设已经准备校验过的预置文件。

```powershell
& "$env:windir\Microsoft.NET\Framework64\v4.0.30319\csc.exe" /nologo /target:winexe /platform:x64 /optimize+ /r:System.Web.Extensions.dll /r:System.Drawing.dll /r:System.Windows.Forms.dll /r:Microsoft.CSharp.dll /out:SmartHuanghuai.exe /win32icon:..\resources\SmartHuanghuai.ico /resource:preset.json,campus.json Campus.cs Landing.cs
```

安装目录和文件布局参照上一级的 `package.ps1`。将启动器放在安装根目录，按 `Get-PrismClientFiles` 的清单配齐平台脚本和插件，连同 `runtime` 和 `desktop` 两个目录一起交给 NSIS。启动器支持现有 `setup.nsi` 的快捷方式注册与清理参数。兼容版不要接入自动发布或覆盖现有原生安装。自签站点需在构建时另行配置仅限该网关的证书信任。浏览器有独立的证书信任设置。

启动器固定连接包内站点，用系统浏览器完成授权。账号和令牌由 Bun 子进程管理，退出后需重新登录。此版不支持设备记忆、后台品牌热更新和自动升级。未加载定制 Rust 工作区补丁，部分上游界面保留原品牌及语言。
