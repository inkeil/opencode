#Requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Tools,
    [Parameter(Mandatory)][string]$ClientVersion,
    [Parameter(Mandatory)][string]$PrivateKey,
    [Parameter(Mandatory)][string]$ReleaseDirectory,
    [ValidateSet('stable', 'beta')][string]$Channel = 'stable',
    [string]$Notes,
    [switch]$AutoPublish
)
$ErrorActionPreference = 'Stop'
$Channel = $Channel.ToLowerInvariant()
$target = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($ReleaseDirectory)
$key = (Get-Item -LiteralPath $PrivateKey).FullName
$toolsRoot = (Get-Item -LiteralPath $Tools).FullName
$relative = [IO.Path]::GetRelativePath($target, $key)
if (!$relative.StartsWith('..\') -and ![IO.Path]::IsPathRooted($relative)) {
    throw '私钥必须存放在发布目录之外。'
}
if ($Notes) { $Notes = (Get-Item -LiteralPath $Notes).FullName }
if ($ClientVersion -notmatch '\A(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2}\z') { throw '版本格式错误。' }
if (Test-Path -LiteralPath (Join-Path $target "$Channel-$ClientVersion.json")) {
    throw '该通道版本已存在，请递增版本号。'
}

# Only the public key enters the compiler. Keep the signed feed outside the build and key directories.
$work = Join-Path $toolsRoot ('release-' + [guid]::NewGuid().ToString('N'))
$null = [IO.Directory]::CreateDirectory($work)
$public = Join-Path $work 'release-public.pem'
$setup = Join-Path $work "Prism-$ClientVersion-$Channel.exe"
$rsa = [Security.Cryptography.RSA]::Create()
try {
    $pem = [IO.File]::ReadAllText($key)
    if ($pem -cnotmatch '-----BEGIN (RSA )?PRIVATE KEY-----') { throw '请提供发布私钥。' }
    $rsa.ImportFromPem($pem)
    $body = [Convert]::ToBase64String($rsa.ExportSubjectPublicKeyInfo(), [Base64FormattingOptions]::InsertLineBreaks)
    [IO.File]::WriteAllText($public, "-----BEGIN PUBLIC KEY-----`n$body`n-----END PUBLIC KEY-----`n", [Text.Encoding]::ASCII)
} finally {
    $pem = $null
    $rsa.Dispose()
}
& "$PSScriptRoot\package.ps1" -Tools $toolsRoot -Output $setup -Channel $Channel -ClientVersion $ClientVersion -ReleasePublicKey $public
$pe = [Diagnostics.FileVersionInfo]::GetVersionInfo($setup)
if ($pe.ProductName -cne 'OpenCode Prism' -or $pe.ProductVersion -cne $ClientVersion -or $pe.Comments -cne "prism-windows-x64-v1/$Channel") {
    throw '安装包标识、版本或通道与发布请求不符。'
}
$release = [IO.Path]::GetFullPath("$PSScriptRoot\..\..\..\release.ts")
$options = @('--file', $setup, '--key', $key, '--version', $ClientVersion, '--channel', $Channel, '--dir', $target)
if ($Notes) { $options += @('--notes', $Notes) }
if ($AutoPublish) { $options += '--publish' }
& "$toolsRoot\bun.exe" --no-env-file $release @options
if ($LASTEXITCODE -ne 0) { throw '签名或发布失败，请核对私钥、说明文件和目标目录。' }
Write-Output "PUBLIC_KEY=$public"
