#Requires -Version 7.2
# Build the private stdio sidecar from the same upstream revision as the desktop.
# A separate index also works with a sparse checkout. Do not change its HEAD,
# index, working files, dependencies or the user's global config.
param(
    [Parameter(Mandatory)][string]$Tools,
    [Parameter(Mandatory)][string]$Output,
    [Parameter(Mandatory)][string]$WorkDirectory
)

$ErrorActionPreference = 'Stop'
. "$PSScriptRoot\preset.ps1"
$root = [IO.Path]::GetFullPath("$PSScriptRoot\..\..\..\..")
$Tools = (Get-Item -LiteralPath $Tools).FullName
$bun = Join-Path $Tools 'bun.exe'
$pkg = Get-Content -LiteralPath "$root\package.json" -Raw | ConvertFrom-Json
$Output = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
$work = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($WorkDirectory)
if (!$IsWindows -or [Runtime.InteropServices.RuntimeInformation]::OSArchitecture -ne 'X64' -or
    (Test-Path -LiteralPath $Output)) {
    throw '请选择新输出文件、匹配仓库版本的 Bun 和 Windows x64 环境。'
}
$id = [guid]::NewGuid().ToString('N')
$src = Join-Path $work "sidecar-$id"
New-Item -ItemType Directory -Path $src -Force | Out-Null
# These upstream overrides can embed local executables, a private catalog or
# release notes in an otherwise identical build. Always use the pinned inputs.
$clear = @('BUN_COMPILE_RELEASE','BUN_OPTIONS','NODE_OPTIONS','OPENCODE_MODELS_SNAPSHOT',
    'OPENCODE_PTY_BIN','OPENCODE_SIGNED_HELPERS_DIR','OPENCODE_RELEASE_NOTES','PRISM_PROJECT_CONFIG_NAME')
$names = $clear + @('GIT_INDEX_FILE','OPENCODE_VERSION','OPENCODE_CHANNEL','OPENCODE_TARGET','Path','BUN_INSTALL_CACHE_DIR')
$saved = @{}
foreach ($key in $names) { $saved[$key] = [Environment]::GetEnvironmentVariable($key) }

Push-Location -LiteralPath $root
try {
    foreach ($key in $clear) { Remove-Item -LiteralPath "Env:\$key" -ErrorAction SilentlyContinue }
    if ($pkg.packageManager -cne "bun@$(& $bun --no-env-file --version)" -or $LASTEXITCODE) {
        throw "请使用仓库指定的 Bun 版本 $($pkg.packageManager)。"
    }
    $env:GIT_INDEX_FILE = Join-Path $work "$id.index"
    # Include the manifests for the other workspaces to keep the lock frozen.
    $paths = @('package.json','bun.lock','bunfig.toml','tsconfig.json','patches','script','.github/TEAM_MEMBERS',
        'services/*/package.json','packages/*/package.json','packages/ai','packages/cli','packages/client',
        'packages/codemode','packages/core','packages/data','packages/http-recorder','packages/httpapi-codegen',
        'packages/latex','packages/locale','packages/merman','packages/nav-menus','packages/plugin','packages/plugin-browser',
        'packages/plugins','packages/process-daemon','packages/protocol','packages/schema','packages/script','packages/sdk',
        'packages/server','packages/simulation','packages/theme','packages/tui','packages/ui','packages/util')
    & git -c core.sparseCheckout=false "--work-tree=$src" checkout HEAD -- @paths
    if ($LASTEXITCODE) { throw '无法检出 CLI 构建副本。请检查 Git 源码与上游目录结构。' }
    Remove-Item -LiteralPath Env:\GIT_INDEX_FILE
    Set-Location -LiteralPath $src
    $pinned = Get-Content ./package.json -Raw | ConvertFrom-Json
    if ($pinned.version -cne $pkg.version -or $pinned.packageManager -cne $pkg.packageManager) {
        throw 'CLI 和工作区的仓库版本或构建工具版本不一致。'
    }
    $env:Path = "$Tools;$env:Path"
    $env:OPENCODE_VERSION = $pkg.version
    $env:OPENCODE_CHANNEL = 'latest'
    $env:OPENCODE_TARGET = 'windows-x64'
    if (!$env:BUN_INSTALL_CACHE_DIR) { $env:BUN_INSTALL_CACHE_DIR = Join-Path $work 'bun-cache' }
    & $bun --no-env-file install --frozen-lockfile --ignore-scripts --filter '@opencode/cli' --filter '@opencode/script'
    if ($LASTEXITCODE) { throw '安装 CLI 锁定依赖失败。' }
    & $bun --no-env-file "$PSScriptRoot\workspace\project.ts" $src
    if ($LASTEXITCODE) { throw '上游项目配置接口已变更。' }
    Set-Location -LiteralPath "$src\packages\cli"
    & $bun --no-env-file ./script/build.ts --single --skip-web-ui --skip-install
    if ($LASTEXITCODE) { throw '构建工作区 CLI 失败。' }
    $binary = Join-Path $src 'packages\cli\dist\cli-windows-x64\bin\opencode.exe'
    Assert-PrismWorkspaceCli -Cli $binary -Version $pkg.version -WorkDirectory $work
    $null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Output))
    [IO.File]::Copy($binary,$Output)
    Write-Host "PRISM_CLI=$Output"
} finally {
    Pop-Location
    foreach ($key in $names) {
        if ($null -eq $saved[$key]) { Remove-Item -LiteralPath "Env:\$key" -ErrorAction SilentlyContinue }
        else { [Environment]::SetEnvironmentVariable($key, $saved[$key]) }
    }
}
