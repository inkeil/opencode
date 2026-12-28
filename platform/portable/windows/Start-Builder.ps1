[CmdletBinding()]
param(
    [ValidateRange(1,65535)][int]$Port = 8788,
    [string]$BuilderDirectory,
    [switch]$Once
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
Add-Type -AssemblyName System.IO.Compression.FileSystem
$data = Join-Path $PSScriptRoot 'data'
$runtime = Join-Path $PSScriptRoot 'runtime'
$kit = Join-Path $runtime 'prism-windows-x64-kit.zip'
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().User

# Do not hand this installation's token to an unrelated local process.
function Assert-PrismServer {
    $owner = 0
    foreach ($line in & "$env:WINDIR\System32\netstat.exe" -ano -p tcp) {
        if ($line -match "^\s*TCP\s+127\.0\.0\.1:$Port\s+0\.0\.0\.0:0\s+\S+\s+([0-9]+)\s*$") { $owner = [int]$Matches[1] }
    }
    if (!$owner -or (Get-Process -Id $owner).Path -ne (Join-Path $runtime 'bun.exe') -or
        ![IO.Directory]::Exists($data)) { throw "请先运行本目录的 Start.cmd，并确认服务端口为 $Port。" }
}
function Assert-PrismPrivateDirectory([string]$Directory) {
    $info = Get-Item -LiteralPath $Directory -Force
    if (!$info.PSIsContainer -or ($info.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw '请选择普通的本机 NTFS 目录。' }
    $acl = Get-Acl -LiteralPath $Directory
    $list = $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
    if (!$acl.AreAccessRulesProtected -or $list.Count -ne 1 -or $list[0].IdentityReference -ne $identity -or
        $list[0].AccessControlType -ne 'Allow' -or $list[0].FileSystemRights -ne 'FullControl') {
        throw "请输入仅当前 Windows 用户可访问的专用目录。$Directory"
    }
}

Assert-PrismServer
Assert-PrismPrivateDirectory $data
if (!$BuilderDirectory) {
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $id = [BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($PSScriptRoot.ToUpperInvariant()))).Replace('-','').Substring(0,16) }
    finally { $sha.Dispose() }
    $BuilderDirectory = Join-Path $env:LOCALAPPDATA "PrismBuilder-$id"
}
$private = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($BuilderDirectory).TrimEnd('\')
if ($private -notmatch '^[A-Za-z]:\\.+' -or [IO.DriveInfo]::new($private.Substring(0,3)).DriveFormat -ne 'NTFS' -or
    "$private\".StartsWith("$PSScriptRoot\", [StringComparison]::OrdinalIgnoreCase) -or
    "$PSScriptRoot\".StartsWith("$private\", [StringComparison]::OrdinalIgnoreCase)) {
    throw '构建目录必须位于本机 NTFS 磁盘，不能和服务端目录相互包含。'
}
for ($dir = [IO.DirectoryInfo]::new($private); $dir; $dir = $dir.Parent) {
    if ($dir.Exists -and ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw '构建目录不能包含链接或联接点。' }
}
if (![IO.Directory]::Exists($private)) {
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true, $false)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
        $identity, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'))
    $info = [IO.DirectoryInfo]::new($private)
    if ($PSVersionTable.PSEdition -eq 'Desktop') { $info.Create($acl) }
    else { [IO.FileSystemAclExtensions]::Create($info, $acl) }
}
Assert-PrismPrivateDirectory $private
$lock = [IO.FileStream]::new((Join-Path $private 'builder.lock'), 'CreateNew', 'ReadWrite', 'None', 4096, 'DeleteOnClose')
$tools = Join-Path $private ('tools-' + [Guid]::NewGuid().ToString('N'))
try {
    Write-Host "正在校验和解压工具包，构建节点专用目录为 $private"
    $expected = [IO.File]::ReadAllText("$kit.sha256").Trim()
    $source = [IO.File]::OpenRead($kit)
    try {
        if ($expected -notmatch '^[a-f0-9]{64}$' -or (Get-FileHash -InputStream $source -Algorithm SHA256).Hash -ne $expected) {
            throw '工具包哈希不匹配，已停止。请重新解压可信的便携服务端。'
        }
        $null = New-Item -ItemType Directory -Path $tools
        [IO.Compression.ZipFile]::ExtractToDirectory($kit, $tools)
    } finally { $source.Dispose() }
    Assert-PrismServer
    foreach ($key in 'HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','BUN_OPTIONS','NODE_OPTIONS','NODE_PATH') {
        [Environment]::SetEnvironmentVariable($key, $null, 'Process')
    }
    $env:NO_PROXY = '127.0.0.1,localhost'
    $parameters = @('-Port', $Port, '-Kit', $tools, '-PrivateDirectory', $private)
    if ($Once) { $parameters += '-Once' }
    & "$tools\powershell\pwsh.exe" -NoLogo -NoProfile -NonInteractive -File "$runtime\builder.ps1" @parameters
    if ($LASTEXITCODE -ne 0) { throw '构建节点已停止，请检查上方提示。' }
} finally {
    $lock.Dispose()
    if ([IO.Directory]::Exists($tools)) {
        $temporary = Get-Item -LiteralPath $tools -Force
        if ($temporary.Parent.FullName -eq $private -and $temporary.Name -match '^tools-[a-f0-9]{32}$' -and
            !($temporary.Attributes -band [IO.FileAttributes]::ReparsePoint)) {
            Remove-Item -LiteralPath $temporary.FullName -Recurse -Force
        }
    }
}
