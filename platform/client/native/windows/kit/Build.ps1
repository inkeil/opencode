#Requires -Version 7.2
param(
    [string]$Preset = (Join-Path $PSScriptRoot 'preset.json'),
    [string]$PrivateKey,
    [string]$ReleasePublicKey,
    [string]$Notes
)

$ErrorActionPreference = 'Stop'
if ($PrivateKey -and $ReleasePublicKey) { throw '提供签名私钥时，会自动导出公钥。请勿同时指定两把密钥。' }
if ($Notes -and !$PrivateKey) { throw '签名发布时才需要指定更新说明。' }
if (!(Test-Path -LiteralPath $Preset -PathType Leaf)) {
    throw '请从管理后台导出 Windows 打包配置，保存为工具包根目录的 preset.json，再双击 Build.cmd。'
}
$win = Join-Path $PSScriptRoot 'platform\client\native\windows'
. "$win\preset.ps1"
$settings = Read-PrismPreset $Preset
$displayVersion = Get-PrismDisplayVersion "$PSScriptRoot\tools\bun.exe" $settings.version
# Release paths and signed manifests are keyed by the original upgrade version.
$tag = "$($settings.channel)-$($settings.version)"
$base = Join-Path $PSScriptRoot 'output'
$destination = Join-Path $base $tag
if (Test-Path -LiteralPath $destination) { throw "此版本已打包。请递增版本号，或先移走 $destination" }
$null = [IO.Directory]::CreateDirectory($base)
$work = Join-Path $base ('work-' + [Guid]::NewGuid().ToString('N'))
$null = New-Item -ItemType Directory -Path $work
try {
    $result = Join-Path $work 'result'
    $null = [IO.Directory]::CreateDirectory($result)
    $name = "$($settings.brand.name)-$displayVersion-$($settings.channel).exe"
    $exe = Join-Path $result $name
    $options = @{
        Tools = Join-Path $PSScriptRoot 'tools'
        WorkDirectory = $work
        ClientVersion = $settings.version
        Channel = $settings.channel
        Preset = $Preset
    }
    if ($PrivateKey) {
        $feed = Join-Path $result 'releases'
        & "$win\publish.ps1" @options -PrivateKey $PrivateKey -ReleaseDirectory $feed -Notes $Notes
        $manifest = Get-Content -LiteralPath "$feed\$tag.json" -Raw | ConvertFrom-Json
        if ($manifest.sha256 -cnotmatch '^[a-f0-9]{64}$') { throw '缺少安装包签名结果。' }
        Copy-Item -LiteralPath "$feed\$($manifest.sha256).exe" -Destination $exe
        $public = Get-ChildItem -LiteralPath $work -Directory -Filter 'release-*' | Select-Object -First 1
        Copy-Item -LiteralPath "$($public.FullName)\release-public.pem" -Destination $result
    } else {
        & "$win\package.ps1" @options -Output $exe -ReleasePublicKey $ReleasePublicKey
    }
    $hash = (Get-FileHash -LiteralPath $exe -Algorithm SHA256).Hash
    if ($PrivateKey -and $hash -ne $manifest.sha256) { throw '打包结果与签名不匹配。' }
    [IO.File]::WriteAllText("$result\SHA256SUMS.txt", "$hash  $name" + [Environment]::NewLine)
    [IO.Directory]::Move($result, $destination)
    Write-Host "离线打包完成。安装包位于 $destination\$name"
} finally {
    $temporary = Get-Item -LiteralPath $work -Force
    if ($temporary.Parent.FullName -eq [IO.Path]::GetFullPath($base) -and $temporary.Name -match '^work-[a-f0-9]{32}$' -and
        !($temporary.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
        Remove-Item -LiteralPath $temporary.FullName -Force -Recurse
    }
}
