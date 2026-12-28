#Requires -Version 7.2
# Run once as the Windows build account, outside both the published assets and the source tree.
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Directory,
    [string]$PrivateKey
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows) { throw '请在 Windows 构建节点上运行。' }
$target = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Directory)
if (Test-Path -LiteralPath $target) { throw '请选择全新的凭据目录，已有签名材料不会被覆盖。' }
if ($PrivateKey) { $PrivateKey = (Get-Item -LiteralPath $PrivateKey).FullName }
$account = [System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value
$null = New-Item -ItemType Directory -Path $target
& icacls.exe $target /inheritance:r /grant:r "*$($account):(OI)(CI)F" '*S-1-5-18:(OI)(CI)F' | Out-Null
if ($LASTEXITCODE) { throw '无法设置凭据目录权限，已停止。' }

function Write-PrismMaterial([string]$Name, [string]$Data) {
    $stream = [IO.File]::Open((Join-Path $target $Name), [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try { $stream.Write([Text.Encoding]::ASCII.GetBytes($Data)) } finally { $stream.Dispose() }
}

$rsa = [Security.Cryptography.RSA]::Create(3072)
try {
    if ($PrivateKey) {
        $rsa.ImportFromPem([IO.File]::ReadAllText($PrivateKey))
        if ($rsa.KeySize -lt 2048 -or $rsa.KeySize -gt 4096) { throw '发布签名需要 2048 至 4096 位的 RSA 私钥。' }
        $null = $rsa.SignData([byte[]]@(1), [Security.Cryptography.HashAlgorithmName]::SHA256, [Security.Cryptography.RSASignaturePadding]::Pkcs1)
    } else {
        $body = [Convert]::ToBase64String($rsa.ExportPkcs8PrivateKey(), [Base64FormattingOptions]::InsertLineBreaks)
        Write-PrismMaterial 'release-private.pem' ("-----BEGIN PRIVATE KEY-----" + [Environment]::NewLine + $body + [Environment]::NewLine + "-----END PRIVATE KEY-----")
    }
    $public = [Convert]::ToBase64String($rsa.ExportSubjectPublicKeyInfo(), [Base64FormattingOptions]::InsertLineBreaks)
    Write-PrismMaterial 'platform.sqlite.release.pub' ("-----BEGIN PUBLIC KEY-----" + [Environment]::NewLine + $public + [Environment]::NewLine + "-----END PUBLIC KEY-----")
    Write-PrismMaterial 'platform.sqlite.worker.token' ([Convert]::ToHexString([Security.Cryptography.RandomNumberGenerator]::GetBytes(32)).ToLowerInvariant())
} finally {
    $body = $null
    $rsa.Dispose()
}
Write-Output '已创建构建节点凭据。只向平台安全传送 platform.sqlite.release.pub 和 platform.sqlite.worker.token，私钥仅由构建机保管。'
