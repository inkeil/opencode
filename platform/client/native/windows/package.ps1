#Requires -Version 7.2
param(
    [Parameter(Mandatory)][string]$Tools,
    [Parameter(Mandatory)][string]$Output,
    [string]$ClientVersion = '2.6.8',
    [ValidateSet('stable', 'beta')][string]$Channel = 'stable',
    [string]$ReleasePublicKey
)

$ErrorActionPreference = 'Stop'
if (-not $IsWindows -or -not [Environment]::Is64BitOperatingSystem) {
    throw '请在 Windows x64 上运行打包脚本。'
}

$Tools = (Get-Item -LiteralPath $Tools).FullName
$Output = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
$platform = [IO.Path]::GetFullPath("$PSScriptRoot\..\..\..")
$desktop = Join-Path $Tools 'desktop'
$csc = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319\csc.exe"
$nsis = Join-Path $Tools 'nsis\makensis.exe'
$icon = Join-Path $Tools 'prism.ico'
$bun = Join-Path $Tools 'bun.exe'
$license = Join-Path $Tools 'BUN-LICENSE.md'
$launcher = Join-Path $PSScriptRoot 'Prism.cs'
$login = Join-Path $PSScriptRoot 'Login.cs'
$managed = Join-Path $PSScriptRoot 'Managed.cs'
$xaml = Join-Path $PSScriptRoot 'Login.xaml'
$setup = Join-Path $PSScriptRoot 'setup.nsi'
$sources = @(
    'client\account.ts', 'client\oauth.ts', 'client\opencode.ts', 'client\variants\index.js', 'client\office\index.js'
    'client\native\main.ts', 'client\native\layout.ts'
    'client\native\rune\init.js', 'client\native\rune\layout.js', 'client\native\rune\plugin.toml'
)

if ([IO.Path]::GetExtension($Output) -ne '.exe' -or
    $Output.StartsWith("$desktop\", [StringComparison]::OrdinalIgnoreCase) -or
    $Output -in @($bun, $nsis, $csc)) {
    throw '请在桌面端源文件夹之外指定独立的 .exe 输出文件。'
}
$inputs = @(
    $csc, $nsis, $icon, $bun, $license, $launcher, $login, $managed, $xaml, $setup
    "$desktop\opencode-desktop.exe", "$desktop\opencode-desktop.dll", "$desktop\opencode-cli.exe"
    "$desktop\opencode-cli.version", "$desktop\LICENSE", "$desktop\THIRD_PARTY_NOTICES.md"
    foreach ($path in $sources) { Join-Path $platform $path }
)
foreach ($path in $inputs) {
    if (-not (Test-Path -LiteralPath $path -PathType Leaf)) { throw "缺少打包文件 $path" }
}
foreach ($item in Get-ChildItem -LiteralPath $desktop -Force -Recurse) {
    if ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) {
        throw "桌面端目录中包含链接，请重新解压到空目录 $($item.FullName)"
    }
}

$version = (Get-Content -LiteralPath "$desktop\opencode-cli.version" -Raw -Encoding utf8).Trim()
if ($version -notmatch '^\d+\.\d+\.\d+$') { throw "不支持的 OpenCode 版本号 $version" }
$package = Get-Content -LiteralPath "$platform\..\package.json" -Raw -Encoding utf8 | ConvertFrom-Json
if ($package.version -and $package.version -ne $version) {
    throw "仓库版本 $($package.version) 和桌面包版本 $version 不一致。"
}

# Keep the distribution version and update trust anchor independent of the bundled OpenCode CLI.
$Channel = $Channel.ToLowerInvariant()
if ($ClientVersion -notmatch '\A(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2}\z' -or
    ($ClientVersion.Split('.') | Where-Object { [int]$_ -gt 65534 })) {
    throw '客户端版本必须是三段数字，例如 2.6.8，每段最大 65534。'
}
$modulus = ''
$exponent = ''
if ($ReleasePublicKey) {
    $pem = (Get-Content -LiteralPath $ReleasePublicKey -Raw -Encoding ascii).Trim()
    if ($pem -cnotmatch '\A-----BEGIN PUBLIC KEY-----\s+[A-Za-z0-9+/=\s]+-----END PUBLIC KEY-----\z') {
        throw 'ReleasePublicKey 只接受 PEM 格式的 RSA 公钥（SubjectPublicKeyInfo）。请勿将私钥交给客户端打包脚本。'
    }
    $rsa = [Security.Cryptography.RSA]::Create()
    try {
        $rsa.ImportFromPem($pem)
        if ($rsa.KeySize -lt 2048 -or $rsa.KeySize -gt 4096) { throw '请使用 2048 至 4096 位 RSA 发布公钥。' }
        $public = $rsa.ExportParameters($false)
        $modulus = [Convert]::ToBase64String($public.Modulus)
        $exponent = [Convert]::ToBase64String($public.Exponent)
    } finally {
        $rsa.Dispose()
    }
} else {
    Write-Warning '未指定发布公钥。客户端仍可获取品牌与更新提示，不能下载安装更新。'
}

# The CLI writes a log even for --version. Keep that state outside the payload.
$build = Join-Path $Tools ('build-' + [guid]::NewGuid().ToString('N'))
$stage = Join-Path $build 'stage'
$null = [IO.Directory]::CreateDirectory($stage)
Write-Host "STAGE=$stage"
function Get-PrismToolVersion([string]$Path) {
    $start = [Diagnostics.ProcessStartInfo]::new($Path, '--version')
    $start.UseShellExecute = $false
    $start.CreateNoWindow = $true
    $start.RedirectStandardOutput = $true
    $start.WorkingDirectory = $build
    foreach ($key in @($start.Environment.Keys)) {
        if ($key -match '^(OPENCODE_|PRISM_|RUNE_|BUN_OPTIONS$|NODE_OPTIONS$)') {
            $null = $start.Environment.Remove($key)
        }
    }
    foreach ($name in 'CONFIG', 'DATA', 'STATE', 'CACHE') {
        $start.Environment["XDG_" + $name + "_HOME"] = Join-Path $build "verify\$name"
    }
    $process = [Diagnostics.Process]::Start($start)
    try {
        $text = $process.StandardOutput.ReadToEnd().Trim()
        $process.WaitForExit()
        if ($process.ExitCode -ne 0) { throw "无法读取 $Path 的版本号，退出码 $($process.ExitCode)" }
        return $text
    } finally {
        $process.Dispose()
    }
}

$cliVersion = (Get-PrismToolVersion "$desktop\opencode-cli.exe") -replace '^opencode v',''
if ($cliVersion -ne $version) { throw "CLI 版本 $cliVersion 和桌面包版本 $version 不一致。" }
$bunVersion = Get-PrismToolVersion $bun
if ($package.packageManager -match '^bun@(\d+\.\d+\.\d+)' -and $bunVersion -ne $Matches[1]) {
    throw "Bun 版本 $bunVersion 与仓库指定的 $($package.packageManager) 不一致。"
}

Write-Host "Prism $ClientVersion ($Channel) / OpenCode $version / Bun $bunVersion"
$metadata = Join-Path $build 'Build.cs'
@"
[assembly: System.Reflection.AssemblyFileVersion("$ClientVersion.0")]
[assembly: System.Reflection.AssemblyInformationalVersion("$ClientVersion")]
static class Build {
    public const string Version = "$ClientVersion";
    public const string Channel = "$Channel";
    public const string Modulus = "$modulus";
    public const string Exponent = "$exponent";
}
"@ | Set-Content -LiteralPath $metadata -Encoding utf8
$framework = "$env:WINDIR\Microsoft.NET\Framework64\v4.0.30319"
$references = @('/r:System.Xaml.dll','/r:System.Web.Extensions.dll',"/r:$framework\WPF\WindowsBase.dll", "/r:$framework\WPF\PresentationCore.dll", "/r:$framework\WPF\PresentationFramework.dll")
& $csc /nologo /target:winexe /platform:x64 /optimize+ /codepage:65001 @references "/resource:$xaml,Login.xaml" "/win32icon:$icon" "/out:$stage\Prism.exe" $launcher $login $managed $metadata
if ($LASTEXITCODE -ne 0) { throw "启动器编译失败，退出码 $LASTEXITCODE" }
Copy-Item -LiteralPath $desktop -Destination "$stage\desktop" -Recurse -Force
$null = [IO.Directory]::CreateDirectory("$stage\runtime")
Copy-Item -LiteralPath $bun, $license -Destination "$stage\runtime"
foreach ($path in $sources) {
    $target = Join-Path "$stage\platform" $path
    $null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($target))
    Copy-Item -LiteralPath (Join-Path $platform $path) -Destination $target
}

# Pin the uninstaller to this payload. Nonempty folders may contain user files.
$entries = Get-ChildItem -LiteralPath $stage -Recurse -Force
$manifest = @(
    foreach ($file in $entries | Where-Object { -not $_.PSIsContainer } | Sort-Object FullName) {
        $relative = [IO.Path]::GetRelativePath($stage, $file.FullName)
        if ($relative.Contains('$')) { throw "不支持此 NSIS 清单路径 $relative" }
        'Delete "$INSTDIR\' + $relative + '"'
    }
    'IfErrors failed'
    foreach ($dir in $entries | Where-Object PSIsContainer | Sort-Object FullName -Descending) {
        $relative = [IO.Path]::GetRelativePath($stage, $dir.FullName)
        if ($relative.Contains('$')) { throw "不支持此 NSIS 清单路径 $relative" }
        'RMDir "$INSTDIR\' + $relative + '"'
    }
)
Set-Content -LiteralPath "$build\files.nsh" -Value $manifest -Encoding utf8BOM
$null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Output))
& $nsis /V3 /INPUTCHARSET UTF8 "/DSTAGE=$stage" "/DOUT=$Output" "/DVERSION=$ClientVersion" "/DCHANNEL=$Channel" "/DICON=$icon" $setup
if ($LASTEXITCODE -ne 0) { throw "安装包编译失败，退出码 $LASTEXITCODE" }
Write-Host "OUTPUT=$Output"
Write-Host "SHA256=$((Get-FileHash -LiteralPath $Output -Algorithm SHA256).Hash)"
