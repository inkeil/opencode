#requires -Version 5.1
param(
    [ValidateSet('start', 'builder', 'sqlite', 'postgres', 'backup', 'status', 'stop')]
    [string] $Mode = 'start'
)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$Mode = $Mode.ToLowerInvariant()

function Invoke-PrismCompose {
    & docker.exe compose -f compose.yaml @args
    if ($LASTEXITCODE -ne 0) { throw "Docker Compose 操作失败，退出码 $LASTEXITCODE。" }
}
function Invoke-PrismTool {
    Invoke-PrismCompose run --rm --no-deps -T tools deploy/manage.ts @args
}
function Start-PrismServer {
    Invoke-PrismCompose up -d --no-build --wait --wait-timeout 100 server
}
function Copy-PrismBackup([string] $Id) {
    Write-Host "卷内备份  /data/backups/$Id"
    $root = Join-Path $PSScriptRoot 'backups'
    $drive = [IO.DriveInfo]::new([IO.Path]::GetPathRoot($root))
    if ($drive.DriveFormat -ne 'NTFS' -or $drive.DriveType -ne 'Fixed') {
        throw '卷内备份已完成。请在本机 NTFS 固定磁盘上运行脚本以导出私有副本。'
    }
    $folder = [IO.Directory]::CreateDirectory($root)
    if ($folder.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw '请勿将 backups 设为目录联接。' }
    $temp = Join-Path $root ".$Id"
    $final = Join-Path $root $Id
    if ((Test-Path -LiteralPath $temp) -or (Test-Path -LiteralPath $final)) { throw '备份路径已存在，未覆盖。' }
    $user = [Security.Principal.WindowsIdentity]::GetCurrent().User
    $acl = [Security.AccessControl.DirectorySecurity]::new()
    $acl.SetAccessRuleProtection($true, $false)
    $acl.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
        $user, 'FullControl', 'ContainerInherit, ObjectInherit', 'None', 'Allow'
    ))
    $private = [IO.DirectoryInfo]::new($temp)
    if ($PSVersionTable.PSVersion.Major -lt 6) { $private.Create($acl) }
    else { [IO.FileSystemAclExtensions]::Create($private, $acl) }
    foreach ($name in 'platform.sqlite', 'platform.sqlite.key') {
        Invoke-PrismCompose cp "server:/data/backups/$Id/$name" (Join-Path $temp $name)
    }
    [IO.Directory]::Move($temp, $final)
    Write-Host "本机备份已完成  $final  请一并保护数据库和主密钥。"
}

if ($Mode -eq 'stop') {
    Invoke-PrismCompose --profile postgres --profile builder stop
    exit 0
}
if ($Mode -eq 'builder') {
    Invoke-PrismCompose build server builder
} else {
    Invoke-PrismCompose build server
}
if ($Mode -in 'start', 'builder', 'postgres', 'sqlite') { Invoke-PrismTool init }
$engine = Invoke-PrismTool status
if ($engine -notin 'postgres', 'sqlite') { throw '无法确认当前数据库。' }
if ($Mode -eq 'status') {
    Write-Host "当前数据库为 $engine"
    Invoke-PrismCompose --profile postgres --profile builder ps -a
    exit 0
}
if ($engine -eq 'postgres' -or $Mode -eq 'postgres') {
    Invoke-PrismTool pg-init
    Invoke-PrismCompose up -d --wait --wait-timeout 120 postgres
}
$backup = $null
if ($Mode -eq 'builder') {
    Invoke-PrismCompose run --rm --no-deps -T builder-init
}
if (($Mode -notin 'start', 'builder') -and $Mode -ne $engine) {
    try {
        Invoke-PrismCompose stop server
        if ($Mode -eq 'backup') {
            $backup = Invoke-PrismTool backup
            if ($backup -cnotmatch '^prism-[a-zA-Z0-9-]+$') { throw '未收到有效备份编号。' }
        } else {
            Invoke-PrismCompose run --rm --no-deps -T tools migrate.ts $Mode
            $engine = $Mode
        }
    } catch {
        Write-Warning '操作中止，正在按原有数据库选择恢复服务。'
        Start-PrismServer
        throw
    }
}
Start-PrismServer
if ($engine -eq 'sqlite') { Invoke-PrismCompose --profile postgres stop postgres }
if ($Mode -eq 'builder') {
    Invoke-PrismCompose up -d --no-build --wait --wait-timeout 100 builder
}
$site = Invoke-PrismCompose exec -T server printenv PLATFORM_ORIGIN
Write-Host "服务已就绪  $site  ($engine)"
if ($backup) { Copy-PrismBackup $backup }
