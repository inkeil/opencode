[CmdletBinding()]
param(
    [Parameter(Mandatory=$true)][string] $BunPath,
    [Parameter(Mandatory=$true)][string] $Output,
    [string] $BunLicensePath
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
foreach ($name in @(
    'server.ts','oauth.ts','identity.ts','cas.ts','management.ts','release.ts','store.ts','gateway.ts','device.ts','provider.ts','catalog.ts','directory.ts','billing.ts',
    'database.ts','migrate.ts','schema.ts','profile.ts','models-dev.json','model-test.ts',
    'web/app.js','web/console.css','web/prism.svg','web/index.html'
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
