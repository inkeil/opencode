[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string] $BunPath,
    [Parameter(Mandatory=$true)][string] $Output,
    [string] $BunLicensePath,
    [string] $OfflineKit
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$platform = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..'))
$runtime = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($BunPath)
$target = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
if (!$BunLicensePath) { $BunLicensePath = Join-Path ([IO.Path]::GetDirectoryName($runtime)) 'BUN-LICENSE.md' }
if ([IO.Path]::GetFileName($runtime) -ine 'bun.exe') { throw '请为 -BunPath 指定 Windows x64 bun.exe。' }
if ([IO.Path]::GetExtension($target) -ine '.zip') { throw '输出文件名必须以 .zip 结尾。' }
if (Test-Path -LiteralPath $target) { throw '输出已存在，请指定新的 ZIP 文件名。' }

function Test-PrismKit([IO.Stream] $InputStream) {
    $zip = [IO.Compression.ZipArchive]::new($InputStream, 'Read', $true)
    $names = [Collections.Generic.HashSet[string]]::new([StringComparer]::OrdinalIgnoreCase)
    try {
        [long] $expanded = 0
        foreach ($file in $zip.Entries) {
            $path = $file.FullName
            $expanded += $file.Length
            if (!$names.Add($path) -or $path -match '(^|/)\.{0,2}(/|$)|[\\:\x00-\x1f]|[. ](/|$)' -or
                $path -notmatch '^(platform/|tools/|powershell/|package\.json$|Build\.(cmd|ps1)$|README\.md$)' -or
                $path -match '(?i)(^|/)(\.env[^/]*|preset\.json|credentials\.json)$|\.(key|pfx|p12|pem|pub|token|db|sqlite|log)$' -or
                $expanded -gt 2GB) { throw '离线包包含重复路径、未允许的内容或体积超出限制。' }
        }
        foreach ($name in 'powershell/pwsh.exe','powershell/powershell.config.json','tools/bun.exe','tools/nsis/makensis.exe','tools/prism-launcher.exe','tools/stamp.js',
            'tools/desktop/opencode-cli.exe','tools/desktop/opencode-desktop.exe','tools/desktop/opencode-desktop.dll',
            'tools/desktop/prism-workspace.json','tools/desktop/opencode-cli.version','tools/desktop/i18n/zh.txt','tools/desktop/i18n/zh.spans',
            'package.json','Build.cmd','Build.ps1') {
            $entry = $zip.GetEntry($name)
            if (!$entry -or !$entry.Length) { throw "请提供带便携 PowerShell 的完整 Windows 工具包，缺少 $name" }
        }
        foreach ($name in 'Initialize-Worker.ps1','worker.ps1','worker.ts','package.ps1','publish.ps1','preset.ps1','setup.nsi',
            '../../../release.ts') {
            $relative = if ($name -eq '../../../release.ts') { 'release.ts' } else { 'client/native/windows/' + $name }
            $entry = $zip.GetEntry("platform/$relative")
            if (!$entry) { throw "工具包缺少 $relative" }
            $stream = $entry.Open()
            try { $hash = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash }
            finally { $stream.Dispose() }
            if ($hash -ne (Get-FileHash -LiteralPath (Join-Path $platform $relative)).Hash) {
                throw "服务端和构建脚本版本不一致，请重新生成工具包。$relative"
            }
        }
    } finally { $zip.Dispose() }
}

# Only package known source files. Never enumerate the build machine's installation.
$files = [ordered]@{
    'CAS.md' = Join-Path $platform 'CAS.md'
    'CLIENT_MANAGEMENT.md' = Join-Path $platform 'CLIENT_MANAGEMENT.md'
    'runtime/bun.exe' = $runtime
    'runtime/BUN-LICENSE.md' = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($BunLicensePath)
    'runtime/portable.ts' = Join-Path $PSScriptRoot 'portable.ts'
    'LICENSE' = Join-Path $platform '..\LICENSE'
}
foreach ($name in 'Start.cmd','Backup.cmd','Use-PostgreSQL.cmd','Use-SQLite.cmd','portable.ps1','README.md') {
    $files[$name] = Join-Path $PSScriptRoot $name
}
if ($OfflineKit) {
    $kit = Get-Item -LiteralPath $OfflineKit -Force
    if ($kit.PSIsContainer -or $kit.Length -lt 1 -or $kit.Length -gt 1GB -or
        $kit.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw '需要不超过 1 GiB 的 Windows 离线工具包。' }
    foreach ($name in 'Start-Builder.cmd','Start-Builder.ps1','runtime/builder.ps1') {
        $files[$name] = Join-Path $PSScriptRoot ([IO.Path]::GetFileName($name))
    }
}
foreach ($name in @(
    'server.ts','oauth.ts','identity.ts','cas.ts','management.ts','builds.ts','release.ts','store.ts','gateway.ts','device.ts','skills.ts','provider.ts','catalog.ts','directory.ts','billing.ts',
    'database.ts','migrate.ts','schema.ts','profile.ts','models-dev.json','model-test.ts',
    'client/model-order.ts','client/model-response.ts',
    'web/app.js','web/console.css','web/huanghuai.png','web/huanghuai-university.png','web/index.html'
)) {
    $files["app/$name"] = Join-Path $platform $name
}
foreach ($entry in $files.GetEnumerator()) {
    $item = Get-Item -LiteralPath $entry.Value -Force
    if ($item.PSIsContainer -or !$item.Length -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        throw "打包文件必须为非空普通文件：$($entry.Key)"
    }
}
$folder = [IO.Path]::GetDirectoryName($target)
$null = [IO.Directory]::CreateDirectory($folder)
$temp = Join-Path $folder ('.prism-' + [guid]::NewGuid().ToString('N') + '.tmp')
$archive = [IO.Compression.ZipFile]::Open($temp, [IO.Compression.ZipArchiveMode]::Create)
try {
    try {
        if ($OfflineKit) {
            $source = [IO.File]::OpenRead($kit.FullName)
            try {
                Test-PrismKit $source
                $source.Position = 0
                $digest = (Get-FileHash -InputStream $source -Algorithm SHA256).Hash
                $source.Position = 0
                $path = 'runtime/prism-windows-x64-kit.zip'
                $stream = $archive.CreateEntry($path, [IO.Compression.CompressionLevel]::NoCompression).Open()
                try { $source.CopyTo($stream) } finally { $stream.Dispose() }
                $stream = $archive.CreateEntry("$path.sha256").Open()
                try { $stream.Write([Text.Encoding]::ASCII.GetBytes($digest), 0, 64) } finally { $stream.Dispose() }
                Write-Output "KIT_SHA256=$digest"
            } finally { $source.Dispose() }
        }
        foreach ($entry in $files.GetEnumerator()) {
            $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
                $archive, $entry.Value, $entry.Key, [IO.Compression.CompressionLevel]::Optimal)
        }
    } finally {
        $archive.Dispose()
    }
    [IO.File]::Move($temp, $target)
} finally {
    if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
}
Write-Output "OUTPUT=$target"
Write-Output "SHA256=$((Get-FileHash -LiteralPath $target -Algorithm SHA256).Hash)"
