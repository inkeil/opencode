#Requires -Version 7.2
# Build the reusable desktop/ payload once per upstream or translation change.
# -Tools supplies Bun and the reference upstream version. Use -Cli to reuse
# an already built, matching private sidecar when rebuilding only the desktop.
param(
    [Parameter(Mandatory)][string]$Tools,
    [Parameter(Mandatory)][string]$Output,
    [string]$WorkDirectory,
    [string]$Cli,
    [ValidateSet('release-thin', 'release')][string]$Profile = 'release-thin',
    [ValidateRange(0, 256)][int]$Jobs = 0,
    [switch]$Offline,
    [switch]$PrepareOnly
)

$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64') {
    throw '请在 Windows x64 上构建工作区。'
}
. "$PSScriptRoot\preset.ps1"
$root = [IO.Path]::GetFullPath("$PSScriptRoot\..\..\..\..")
$source = Join-Path $root 'packages\desktop'
$overlay = Join-Path $PSScriptRoot 'locales\apply.ts'
$Tools = (Get-Item -LiteralPath $Tools).FullName
$bun = Join-Path $Tools 'bun.exe'
$versionFile = Join-Path $Tools 'desktop\opencode-cli.version'
$Output = [IO.Path]::TrimEndingDirectorySeparator($ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output))
$parent = [IO.Path]::GetDirectoryName($Output)
if (-not $WorkDirectory) { $WorkDirectory = Join-Path $parent '.prism-workspace' }
$work = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($WorkDirectory)
foreach ($path in $Output, $work) {
    if ($path -eq $source -or $path.StartsWith("$source\", [StringComparison]::OrdinalIgnoreCase)) {
        throw '请将构建目录和产物放在 packages/desktop 之外。'
    }
}
if (Test-Path -LiteralPath $Output) { throw "请选择未使用的输出目录，保留现有桌面包 $Output" }
foreach ($path in $bun, $versionFile, $overlay, "$source\Cargo.lock", "$source\apps\installer\scripts\package.ps1") {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "缺少构建文件 $path" }
}
$version = (Get-Content -LiteralPath $versionFile -Raw -Encoding utf8).Trim()
$repo = Get-Content -LiteralPath "$root\package.json" -Raw -Encoding utf8 | ConvertFrom-Json
$repoVersion = $repo.version
if ($version -notmatch '^\d+\.\d+\.\d+$' -or $version -cne $repoVersion) {
    throw "仓库版本 $repoVersion 与 OpenCode CLI 版本 $version 不一致。请使用配套的桌面工具包。"
}

# Never patch the live checkout or reuse a previously translated source tree.
$id = [guid]::NewGuid().ToString('N')
$build = Join-Path $work "build-$id"
$desktop = Join-Path $build 'packages\desktop'
$dist = Join-Path $build 'dist'
New-Item -ItemType Directory -Path $desktop -Force | Out-Null
Write-Host "PRISM_WORKSPACE_SOURCE=$desktop"
$PSNativeCommandUseErrorActionPreference = $false
& "$env:SystemRoot\System32\robocopy.exe" $source $desktop /E /XJ /R:2 /W:1 /NFL /NDL /NJH /NJS /NP /XD target node_modules .git
if ($LASTEXITCODE -ge 8) { throw "复制工作区失败，robocopy 退出码 $LASTEXITCODE" }
if (!$PrepareOnly) {
    $selected = Join-Path $build 'opencode-cli.exe'
    if ($Cli) {
        # Verify a private copy. The caller's file can be replaced during a
        # long desktop build, even by a different CLI with the same version.
        [IO.File]::Copy((Get-Item -LiteralPath $Cli).FullName, $selected)
        Assert-PrismWorkspaceCli -Cli $selected -Version $version -WorkDirectory $work
    } else {
        if ($Offline) { throw '离线重建工作区请用 -Cli 指定先前构建的品牌版 CLI。' }
        & "$PSScriptRoot\Build-Cli.ps1" -Tools $Tools -Output $selected -WorkDirectory $work
    }
    $Cli = $selected
}
Push-Location -LiteralPath $desktop
try {
    if ($repo.packageManager -cne "bun@$(& $bun --no-env-file --version)" -or $LASTEXITCODE) {
        throw "请使用仓库指定的 Bun 版本 $($repo.packageManager)。"
    }
    & $bun --no-env-file $overlay $desktop
    if ($LASTEXITCODE -ne 0) { throw '合并工作区中文资源失败。' }
    if ($PrepareOnly) { return }

    # Delegate the thin loader, DLL, locale tables, licenses and --version
    # smoke check to upstream. Its StageOnly mode skips the upstream installer.
    $job = [Diagnostics.ProcessStartInfo]::new()
    $job.FileName = Join-Path $PSHOME 'pwsh.exe'
    $job.UseShellExecute = $false
    $job.CreateNoWindow = $true
    $job.WindowStyle = [Diagnostics.ProcessWindowStyle]::Hidden
    $job.WorkingDirectory = $desktop
    # CI branch names and local PGO overrides must not change the DLL layout.
    foreach ($key in 'GITHUB_HEAD_REF','OPENCODE_RUNE_PGO_GENERATE','OPENCODE_RUNE_PGO_TRAIN_LAYOUT') {
        $null = $job.Environment.Remove($key)
    }
    $job.Environment['CARGO_TARGET_DIR'] = Join-Path $work 'target'
    if ($Jobs) { $job.Environment['CARGO_BUILD_JOBS'] = $Jobs.ToString() }
    if ($Offline) { $job.Environment['CARGO_NET_OFFLINE'] = 'true' }
    $job.Environment['OPENCODE_RUNE_VERSION'] = $version
    $job.Environment['OPENCODE_RUNE_BUILD_CHANNEL'] = 'stable'
    $job.Environment['OPENCODE_RUNE_BUNDLE_CLI'] = '0'
    $job.Environment['OPENCODE_RUNE_ONE_FILE'] = '0'
    foreach ($arg in @(
        '-NoProfile', '-File', "$desktop\apps\installer\scripts\package.ps1",
        '-StageOnly', '-NoPgo', '-Profile', $Profile, '-Arch', 'x64',
        '-Cargo', 'cargo --locked', '-Out', $dist
    )) {
        $job.ArgumentList.Add($arg)
    }
    $process = [Diagnostics.Process]::Start($job)
    try {
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw "工作区构建失败，退出码 $($process.ExitCode)" }
    } finally { $process.Dispose() }
} finally { Pop-Location }

$stage = Join-Path $dist 'stage'
Copy-Item -LiteralPath $Cli -Destination "$stage\opencode-cli.exe"
Copy-Item -LiteralPath $versionFile -Destination $stage
$files = @(Get-PrismDesktopFiles $stage)
foreach ($path in @($files) + @('i18n\zh.txt', 'i18n\zh.spans')) {
    $item = Get-Item -LiteralPath (Join-Path $stage $path)
    if ($item -isnot [IO.FileInfo] -or ($item.Extension -ne '.txt' -and $item.Length -eq 0)) {
        throw "工作区产物无效 $path"
    }
}

# Stage only the files consumed by both packaging paths, even across drives.
# Publish the complete directory under its final name without replacing anything.
$pending = Join-Path $parent ".prism-desktop-$id"
New-Item -ItemType Directory -Path "$pending\i18n" -Force | Out-Null
foreach ($path in $files) {
    Copy-Item -LiteralPath (Join-Path $stage $path) -Destination (Join-Path $pending $path)
}
if ((Get-FileHash -LiteralPath $cli).Hash -cne (Get-FileHash -LiteralPath "$pending\opencode-cli.exe").Hash) {
    throw 'OpenCode CLI 复制校验失败。'
}
Write-PrismWorkspaceManifest $pending
[IO.Directory]::Move($pending, $Output)
Write-Host "PRISM_WORKSPACE_DESKTOP=$Output"
