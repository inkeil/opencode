#Requires -Version 7.2
# Run once per source/toolchain update. Never give the compiler a signing key.
param(
    [Parameter(Mandatory)][string]$Tools,
    [string]$TargetDirectory,
    [ValidateRange(1,256)][int]$Jobs = 4,
    [switch]$SyncRune
)
$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') {
    throw '请使用 Windows x64 构建启动器。'
}
$Tools = (Get-Item -LiteralPath $Tools).FullName
$bun = Join-Path $Tools 'bun.exe'
$root = [IO.Path]::GetFullPath("$PSScriptRoot\..\..\..\..")
$desktop = Join-Path $root 'packages\desktop'
$manifest = Join-Path $PSScriptRoot 'launcher\Cargo.toml'
$resources = Join-Path $PSScriptRoot 'resources'
$output = Join-Path $PSScriptRoot 'prebuilt'
if (!$TargetDirectory) { $TargetDirectory = if ($env:CARGO_TARGET_DIR) { $env:CARGO_TARGET_DIR } else { "$PSScriptRoot\launcher\target" } }
$target = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($TargetDirectory)
$assets = Join-Path $target 'prism-resources'
foreach ($path in $assets,$output) { [void][IO.Directory]::CreateDirectory($path) }

# Keep one Rune type identity across this crate and opencode-ui. Updating the
# pinned revision is explicit and never writes to the upstream workspace.
$upstream = Get-Content -LiteralPath "$desktop\Cargo.toml" -Raw
if ($upstream -cnotmatch '(?m)^rune = \{ git = "https://github.com/anomalyco/rune", rev = "([0-9a-f]{40})"') {
    throw '无法识别上游 Rune 版本，请核对 packages/desktop/Cargo.toml。'
}
$pin = $Matches[1]
$contents = Get-Content -LiteralPath $manifest -Raw
$updated = $contents -creplace '(?<=git = "https://github.com/anomalyco/rune", rev = ")[0-9a-f]{40}', $pin
if ($updated -cne $contents) {
    if (!$SyncRune) { throw '上游 Rune 版本已变更，请用 -SyncRune 同步并验证启动器。' }
    [IO.File]::WriteAllText($manifest,$updated)
}
Push-Location -LiteralPath $desktop
try {
    if ($SyncRune) {
        & cargo metadata --manifest-path $manifest --format-version 1 | Out-Null
        if ($LASTEXITCODE -ne 0) { throw '更新启动器依赖锁失败。' }
    }
    & cargo build --manifest-path $manifest --locked --release --target-dir $target --jobs $Jobs
    if ($LASTEXITCODE -ne 0) { throw 'Rust 启动器编译失败。' }
} finally { Pop-Location }

# Isolate the packaging dependencies from the upstream Bun workspace and lock.
foreach ($file in 'package.json','bun.lock','stamp.ts') {
    Copy-Item -LiteralPath "$resources\$file" -Destination $assets
}
Push-Location -LiteralPath $assets
try {
    & $bun install --frozen-lockfile --ignore-scripts
    if ($LASTEXITCODE -ne 0) { throw '安装资源编辑工具依赖失败。' }
    & $bun build ./stamp.ts --target=bun --outfile ./stamp.js
    if ($LASTEXITCODE -ne 0) { throw '资源编辑工具构建失败。' }
} finally { Pop-Location }
foreach ($dir in $output,$Tools) {
    Copy-Item -LiteralPath "$target\release\prism-launcher.exe", "$assets\stamp.js" -Destination $dir
}
Write-Host "PRISM_RUNE=$pin"
Write-Host "PRISM_TEMPLATES=$output"
