[CmdletBinding()]
param(
    [ValidateSet('Start','Backup')][string] $Mode = 'Start',
    [ValidateRange(1,65535)][int] $Port = 8788,
    [switch] $NoBrowser,
    [string] $Destination
)
$ErrorActionPreference = 'Stop'
Set-StrictMode -Version Latest
$identity = [Security.Principal.WindowsIdentity]::GetCurrent().User

function Assert-PrismLocation([string] $Path) {
    $root = [IO.Path]::GetPathRoot($Path)
    if ($root -notmatch '^[A-Za-z]:\\$') { throw '请使用本机 NTFS 磁盘，不能在网络共享中运行。' }
    $drive = [IO.DriveInfo]::new($root)
    if ($drive.DriveFormat -ne 'NTFS' -or $drive.DriveType -eq 'Network') {
        throw '数据和备份仅支持本机 NTFS 磁盘。'
    }
    if ((Test-Path -LiteralPath $Path) -and ([IO.File]::GetAttributes($Path) -band [IO.FileAttributes]::ReparsePoint)) {
        throw "请使用普通文件或目录，不要使用链接或联接点。$Path"
    }
}

function Set-PrismPrivateAccess([string] $Path, [switch] $Directory) {
    Assert-PrismLocation $Path
    if ($Directory) {
        $security = [Security.AccessControl.DirectorySecurity]::new()
        $inherit = [Security.AccessControl.InheritanceFlags]'ContainerInherit, ObjectInherit'
    } else {
        $security = [Security.AccessControl.FileSecurity]::new()
        $inherit = [Security.AccessControl.InheritanceFlags]::None
    }
    # Do not inherit a broad Users/Everyone ACL even briefly on a newly created data folder.
    $security.SetAccessRuleProtection($true, $false)
    $security.AddAccessRule([Security.AccessControl.FileSystemAccessRule]::new(
        $identity, 'FullControl', $inherit, 'None', 'Allow'))
    if ($Directory -and ![IO.Directory]::Exists($Path)) {
        $info = [IO.DirectoryInfo]::new($Path)
        if ($PSVersionTable.PSEdition -eq 'Desktop') { $info.Create($security) }
        else { [IO.FileSystemAclExtensions]::Create($info, $security) }
    } else {
        # Change only the DACL. Set-Acl on a new descriptor can also try to set the audit
        # policy, which requires SeSecurityPrivilege on Windows PowerShell 5.1.
        if ($Directory) { $info = [IO.DirectoryInfo]::new($Path) }
        else { $info = [IO.FileInfo]::new($Path) }
        if ($PSVersionTable.PSEdition -eq 'Desktop') { $info.SetAccessControl($security) }
        else { [IO.FileSystemAclExtensions]::SetAccessControl($info, $security) }
    }
    $acl = Get-Acl -LiteralPath $Path
    $rules = $acl.GetAccessRules($true, $true, [Security.Principal.SecurityIdentifier])
    if (!$acl.AreAccessRulesProtected -or $rules.Count -ne 1 -or $rules[0].IdentityReference -ne $identity -or
        $rules[0].AccessControlType -ne 'Allow' -or $rules[0].FileSystemRights -ne 'FullControl') {
        throw '无法将数据权限限制为当前用户，请解压到自己拥有的本机目录。'
    }
}

function Invoke-PrismRuntime([string] $Data, [string] $Backup) {
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = Join-Path $PSScriptRoot 'runtime\bun.exe'
    $start.Arguments = '--no-env-file runtime\portable.ts'
    $start.WorkingDirectory = $PSScriptRoot
    $start.UseShellExecute = $false
    $vars = $start.EnvironmentVariables
    $vars.Clear()
    $vars['SystemRoot'] = [Environment]::GetFolderPath('Windows')
    $vars['WINDIR'] = $vars['SystemRoot']
    $vars['TEMP'] = $Data
    $vars['TMP'] = $Data
    $vars['NO_PROXY'] = '127.0.0.1,localhost,::1'
    $vars['PLATFORM_DB'] = Join-Path $Data 'platform.sqlite'
    $vars['PLATFORM_MASTER_KEY_FILE'] = $vars['PLATFORM_DB'] + '.key'
    $vars['PLATFORM_ORIGIN'] = "http://127.0.0.1:$Port"
    $vars['PORT'] = [string]$Port
    if ($Backup) { $vars['PRISM_BACKUP'] = $Backup }
    if ($NoBrowser) { $vars['PRISM_NO_BROWSER'] = '1' }
    $child = [Diagnostics.Process]::Start($start)
    try {
        while (!$child.WaitForExit(250)) {}
        if ($child.ExitCode -ne 0) { throw "操作未完成，请检查上方提示。退出码 $($child.ExitCode)" }
    } finally {
        if (!$child.HasExited) {
            $child.Kill()
            $child.WaitForExit()
        }
        $child.Dispose()
    }
}

try {
    $data = Join-Path $PSScriptRoot 'data'
    Assert-PrismLocation $PSScriptRoot
    if ($Mode -eq 'Start') {
        if ($Destination) { throw '启动时不支持指定备份目录。' }
        $listener = [Net.Sockets.TcpListener]::new([Net.IPAddress]::Loopback, $Port)
        try {
            $listener.ExclusiveAddressUse = $true
            $listener.Start()
        } catch {
            throw "本机端口 $Port 已占用或不可用，请关闭旧服务，或改用 Start.cmd -Port 8789"
        } finally {
            $listener.Stop()
        }
    } elseif (![IO.Directory]::Exists($data)) {
        throw '尚未初始化数据，请先运行 Start.cmd。'
    }
    Set-PrismPrivateAccess $data -Directory
    $guard = Join-Path $data 'portable.lock'
    Assert-PrismLocation $guard
    try {
        $lock = [IO.FileStream]::new($guard, 'OpenOrCreate', 'ReadWrite', 'None', 4096, 'DeleteOnClose')
    } catch {
        throw '数据目录已被使用或无法写入。请先在服务窗口按 Ctrl+C 停止，再重试。'
    }
    try {
        foreach ($name in 'platform.sqlite','platform.sqlite.key','platform.sqlite-wal','platform.sqlite-shm','platform.sqlite-journal') {
            $file = Join-Path $data $name
            if ([IO.File]::Exists($file)) { Set-PrismPrivateAccess $file }
        }
        if ($Mode -eq 'Start') {
            Write-Host '服务仅监听本机。首次启动请立即复制管理员信息，按 Ctrl+C 停止服务。'
            Invoke-PrismRuntime $data ''
        } else {
            if (!$Destination) {
                $Destination = Join-Path $PSScriptRoot ('backups\' + (Get-Date -Format 'yyyyMMdd-HHmmss'))
            }
            $target = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Destination).TrimEnd('\')
            Assert-PrismLocation $target
            if ((Test-Path -LiteralPath $target) -or $target.StartsWith($data + '\', [StringComparison]::OrdinalIgnoreCase)) {
                throw '请指定 data 以外的全新备份目录，不能覆盖已有文件或目录。'
            }
            $parent = [IO.Path]::GetDirectoryName($target)
            Assert-PrismLocation $parent
            $null = [IO.Directory]::CreateDirectory($parent)
            $temp = Join-Path $parent ('.partial-' + [guid]::NewGuid().ToString('N'))
            Set-PrismPrivateAccess $temp -Directory
            Invoke-PrismRuntime $data $temp
            [IO.Directory]::Move($temp, $target)
            Write-Host "备份已完成，请妥善保管数据库及密钥。$target"
        }
    } finally {
        $lock.Dispose()
    }
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
