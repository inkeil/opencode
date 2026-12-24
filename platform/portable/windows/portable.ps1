[CmdletBinding()]
param(
    [ValidateSet('Start','Backup','postgres','sqlite')][string] $Mode = 'Start',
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

function Get-PrismEngine([string] $Path) {
    if (!(Test-Path -LiteralPath $Path)) {
        if (Test-Path -LiteralPath ($Path + '.required')) { throw '数据库选择文件缺失，请恢复配套的 platform.sqlite.engine。' }
        return 'sqlite'
    }
    try {
        $state = ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($Path))
        if ($state.engine -cin 'sqlite','postgres' -and $state.schema -cmatch '^prism(_[a-f0-9]{24})?$') {
            return $state.engine
        }
    } catch {}
    throw '数据库选择文件无效，请恢复配套的 platform.sqlite.engine，切勿手工改写。'
}

function New-PrismConnectionFile([string] $Path) {
    Write-Host '请输入 PostgreSQL 连接串，格式为 postgres://user:pass@host:port/db 。输入内容隐藏，密码中的特殊字符请使用 URL 编码。'
    $secret = Read-Host -Prompt '连接串' -AsSecureString
    if (!$secret -or !$secret.Length) { throw '已取消，未更改数据库。' }
    $ptr = [IntPtr]::Zero
    $temp = $Path + '.' + [guid]::NewGuid().ToString('N') + '.tmp'
    try {
        $ptr = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($secret)
        $value = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($ptr)
        $uri = $null
        if (![Uri]::TryCreate($value, [UriKind]::Absolute, [ref]$uri) -or
            $uri.Scheme -notin 'postgres','postgresql' -or !$uri.Host -or !$uri.UserInfo -or
            !$uri.AbsolutePath.Trim('/') -or $uri.Fragment -or $value -match '\s') {
            throw 'Invalid connection string'
        }
        # The data directory already has a protected DACL. Publish only a complete private file.
        [IO.File]::WriteAllText($temp, $value, [Text.UTF8Encoding]::new($false))
        Set-PrismPrivateAccess $temp
        [IO.File]::Move($temp, $Path)
    } catch {
        throw '无法保存连接串。请检查格式与 data 写入权限后重试。'
    } finally {
        if ($ptr -ne [IntPtr]::Zero) { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($ptr) }
        $secret.Dispose()
        $value = $null
        $uri = $null
        if ([IO.File]::Exists($temp)) { [IO.File]::Delete($temp) }
    }
}

function Invoke-PrismRuntime([string] $Data, [string] $Engine, [string] $Backup) {
    $start = [Diagnostics.ProcessStartInfo]::new()
    $start.FileName = Join-Path $PSScriptRoot 'runtime\bun.exe'
    if ($Mode -eq 'Backup') {
        $start.Arguments = '--no-env-file app\migrate.ts backup "' + (Join-Path $Backup 'platform.sqlite') + '"'
    } elseif ($Mode -eq 'Start') {
        $start.Arguments = '--no-env-file runtime\portable.ts'
        if ($Engine -eq 'postgres') { $start.Arguments += ' --postgres' }
    } else {
        $start.Arguments = '--no-env-file app\migrate.ts ' + $Mode.ToLowerInvariant()
    }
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
    $upstreams = Join-Path $PSScriptRoot 'http-upstreams.txt'
    if ([IO.File]::Exists($upstreams)) {
        Assert-PrismLocation $upstreams
        $vars['PLATFORM_HTTP_UPSTREAMS'] = [IO.File]::ReadAllLines($upstreams) -join ','
    }
    $vars['PLATFORM_MASTER_KEY_FILE'] = $vars['PLATFORM_DB'] + '.key'
    $vars['PLATFORM_POSTGRES_URL_FILE'] = $vars['PLATFORM_DB'] + '.postgres'
    $vars['PLATFORM_ORIGIN'] = "http://127.0.0.1:$Port"
    $vars['PORT'] = [string]$Port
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
        foreach ($name in 'platform.sqlite','platform.sqlite.key','platform.sqlite-wal','platform.sqlite-shm',
                'platform.sqlite-journal','platform.sqlite.engine','platform.sqlite.postgres') {
            $file = Join-Path $data $name
            if ([IO.File]::Exists($file)) { Set-PrismPrivateAccess $file }
        }
        $db = Join-Path $data 'platform.sqlite'
        $marker = $db + '.engine'
        $connection = $db + '.postgres'
        $engine = Get-PrismEngine $marker
        if ($engine -eq 'postgres' -and ![IO.File]::Exists($connection)) {
            throw '当前使用 PostgreSQL。请先恢复 data\platform.sqlite.postgres。'
        }
        $fresh = $Mode -eq 'Start' -and ![IO.File]::Exists($marker) -and ![IO.File]::Exists($connection)
        if (!$fresh -and (![IO.File]::Exists($db + '.key') -or
                ($engine -eq 'sqlite' -and ![IO.File]::Exists($db)))) {
            throw '数据未初始化或缺少配套文件。空包请先运行 Start.cmd 初始化 SQLite。'
        }
        if ($Mode -eq 'Start') {
            Write-Host "本机服务使用 $engine。首次启动请立即复制管理员信息，按 Ctrl+C 停止服务。"
            Invoke-PrismRuntime $data $engine ''
        } elseif ($Mode -eq 'Backup') {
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
            Invoke-PrismRuntime $data $engine $temp
            if (![IO.File]::Exists((Join-Path $temp 'platform.sqlite'))) { throw '未生成 SQLite 备份。' }
            [IO.File]::Copy($db + '.key', (Join-Path $temp 'platform.sqlite.key'), $false)
            [IO.Directory]::Move($temp, $target)
            Write-Host "已备份为 SQLite，不含临时登录会话。请妥善保管数据库及密钥。$target"
        } elseif ($engine -eq $Mode) {
            Write-Host "当前已使用 $engine，未重复迁移。可直接运行 Start.cmd。"
        } else {
            Write-Host "将从 $engine 迁移到 $Mode。包括账号、工作区、供应商、模型、套餐、流水和审计。迁移后请重新登录。"
            Write-Host '请保持停服。若未切换成功，可在排除故障后重新执行，勿删除原库或手改引擎文件。'
            $created = $Mode -eq 'postgres' -and ![IO.File]::Exists($connection)
            if ($created) { New-PrismConnectionFile $connection }
            try {
                Invoke-PrismRuntime $data $engine ''
                if ((Get-PrismEngine $marker) -ne $Mode) { throw '尚未切换到目标数据库，请检查迁移结果。' }
            } finally {
                if ($created -and (Get-PrismEngine $marker) -eq 'sqlite') {
                    [IO.File]::Delete($connection)
                    Write-Host '本次未切换，已清除新输入的连接串。重试时请重新输入。'
                }
            }
            Write-Host "已切换到 $Mode。请运行 Start.cmd，并登录核验数据。"
        }
    } finally {
        $lock.Dispose()
    }
} catch {
    Write-Host $_.Exception.Message -ForegroundColor Red
    exit 1
}
