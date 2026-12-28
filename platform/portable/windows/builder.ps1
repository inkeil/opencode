#Requires -Version 7.2
param(
    [Parameter(Mandatory)][int]$Port,
    [Parameter(Mandatory)][string]$Kit,
    [Parameter(Mandatory)][string]$PrivateDirectory,
    [switch]$Once
)
$ErrorActionPreference = 'Stop'
$win = Join-Path $Kit 'platform\client\native\windows'
$data = [IO.Path]::GetFullPath("$PSScriptRoot\..\data")
$keys = Join-Path $PrivateDirectory 'keys'
$private = Join-Path $keys 'release-private.pem'
$public = 'platform.sqlite.release.pub'
$token = 'platform.sqlite.worker.token'
$first = !(Test-Path -LiteralPath $keys)
if ($first) {
    if ((Test-Path -LiteralPath "$data\$public") -or (Test-Path -LiteralPath "$data\$token")) {
        throw '服务端已有签名公钥或节点令牌。请指定原构建目录，不会替换原密钥。'
    }
    & "$win\Initialize-Worker.ps1" -Directory $keys
}
foreach ($path in @($keys,$private,"$keys\$public","$keys\$token")) {
    $file = Get-Item -LiteralPath $path -Force
    if ($file.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw '签名文件或目录不能使用链接。' }
}
$rsa = [Security.Cryptography.RSA]::Create()
try {
    $rsa.ImportFromPem([IO.File]::ReadAllText($private))
    $null = $rsa.ExportParameters($true)
    $body = [IO.File]::ReadAllText("$keys\$public").Replace('-----BEGIN PUBLIC KEY-----','').Replace('-----END PUBLIC KEY-----','') -replace '\s',''
    if ($body -cne [Convert]::ToBase64String($rsa.ExportSubjectPublicKeyInfo())) { throw '节点签名材料不匹配。' }
} finally { $rsa.Dispose() }
if ([IO.File]::ReadAllText("$keys\$token") -cnotmatch '\A[a-f0-9]{64}\z') { throw '构建节点令牌格式无效。' }
foreach ($name in $public,$token) {
    if ($first) { [IO.File]::Copy("$keys\$name", "$data\$name", $false) }
    if (!(Test-Path -LiteralPath "$data\$name" -PathType Leaf) -or
        ((Get-Item -LiteralPath "$data\$name" -Force).Attributes -band [IO.FileAttributes]::ReparsePoint) -or
        (Get-FileHash -LiteralPath "$keys\$name").Hash -ne (Get-FileHash -LiteralPath "$data\$name").Hash) {
        throw '服务端和构建节点凭据不匹配。请核对构建目录和配套备份，不会重新生成或覆盖文件。'
    }
}
& "$win\worker.ps1" -Origin "http://127.0.0.1:$Port" -Tools "$Kit\tools" -PrivateKey $private -TokenFile "$keys\$token" -WorkDirectory $PrivateDirectory -Once:$Once
