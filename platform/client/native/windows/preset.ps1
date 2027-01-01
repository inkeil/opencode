# Validate the same exported format for the connected worker and offline builds.
# Only these fields may enter the installer. A preset is data, never a script.
function Read-PrismPreset([string]$Path) {
    $file = Get-Item -LiteralPath $Path -Force
    if ($file -isnot [IO.FileInfo] -or $file.Length -gt 524288) { throw '请选择不超过 512 KiB 的打包配置 JSON。' }
    $options = @{ AsHashtable = $true; Depth = 6 }
    if ($PSVersionTable.PSVersion -ge [version]'7.5') { $options.DateKind = 'String' }
    $data = [IO.File]::ReadAllText($file.FullName) | ConvertFrom-Json @options
    function Assert-PrismFields($Value, [string[]]$Names) {
        if ($Value -isnot [Collections.IDictionary] -or $Value.Count -ne $Names.Length -or
            @($Value.Keys | Where-Object { $_ -cnotin $Names }).Count) {
            throw '打包配置字段与工具包不匹配，请重新导出。'
        }
    }
    function Assert-PrismLabel($Value, [int]$Max) {
        if ($Value -isnot [string] -or $Value.Length -gt $Max -or $Value -match '[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]') {
            throw '品牌文字类型、长度或字符不符合要求。'
        }
    }
    Assert-PrismFields $data @('schema','platform','brand','logo','icon','origin','allowServerChange','version','channel','config')
    $brandFields = @('id','name','subtitle','accent','vendor','copyright')
    if ($data.brand -is [Collections.IDictionary] -and $data.brand.Contains('filePrefix')) {
        $brandFields += 'filePrefix'
        $value = $data.brand.filePrefix
        if ($value -isnot [string] -or ($value -and $value -cnotmatch '\A[A-Za-z][A-Za-z0-9_-]{0,31}\z') -or
            $value -match '^(con|prn|aux|nul|com[0-9]|lpt[0-9]|uninst|uninstall|setup|bun|update|installer|prism-launcher)$' -or
            $value -match '^(git|github|gitlab|vscode|idea|ssh|env|codex|claude|agents|package|tsconfig|jsconfig|composer|deno|node_modules|settings|config)$') {
            throw '文件名前缀须以英文字母开头，只能使用英文字母、数字、短横线或下划线，最多 32 个字符，不能使用保留名称。'
        }
    }
    Assert-PrismFields $data.brand $brandFields
    Assert-PrismFields $data.config @('colorIcons','showTemplates','showQuickStart')
    if ($data.schema -isnot [long] -or $data.schema -ne 1 -or $data.platform -isnot [string] -or $data.platform -cne 'windows-x64' -or
        $data.channel -isnot [string] -or $data.channel -cnotin @('stable','beta') -or
        $data.version -isnot [string] -or $data.version -cnotmatch '\A(?:0|[1-9][0-9]{0,4})(?:\.(?:0|[1-9][0-9]{0,4})){2}\z' -or
        @($data.version.Split('.') | Where-Object { [int]$_ -gt 65534 }).Count) { throw '不支持的配置格式、平台、通道或版本。' }
    $brand = $data.brand
    Assert-PrismLabel $brand.name 36
    Assert-PrismLabel $brand.subtitle 90
    Assert-PrismLabel $brand.vendor 64
    Assert-PrismLabel $brand.copyright 120
    if ($brand.id -isnot [string] -or $brand.id -cnotmatch '\A[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\z' -or
        $brand.accent -isnot [string] -or $brand.accent -notmatch '\A#[0-9a-f]{6}\z') { throw '品牌标识或主题色不正确。' }
    # These three fields also appear in the NSIS source and version resources.
    if (!$brand.name -or $brand.name -match '(^[. ]|[. ]$|[\\/:*?"<>|$!]|^(CON|PRN|AUX|NUL|COM[0-9¹²³]|LPT[0-9¹²³])(\.|$))' -or
        $brand.vendor -match '[$!"]' -or $brand.copyright -match '[$!"]') { throw '品牌名称、厂商或版权信息包含不支持的字符。' }
    if ($data.allowServerChange -isnot [bool] -or @($data.config.Values | Where-Object { $_ -isnot [bool] }).Count) {
        throw '客户端策略仅接受布尔值。'
    }
    $url = $null
    if ($data.origin -isnot [string] -or $data.origin.Length -gt 2048 -or
        ![Uri]::TryCreate($data.origin, [UriKind]::Absolute, [ref]$url) -or
        !$url.IsWellFormedOriginalString() -or $url.UserInfo -or
        $url.GetLeftPart([UriPartial]::Authority) -cne $data.origin -or
        !($url.Scheme -eq 'https' -or ($url.Scheme -eq 'http' -and $url.Host -in @('127.0.0.1','localhost','[::1]')))) {
        throw '请使用 HTTPS 服务端根地址。本机调试可使用 HTTP 回环地址。'
    }
    foreach ($image in $data.logo,$data.icon) {
        if ($image -isnot [string] -or $image.Length -gt 175000 -or
            ($image -and $image -cnotmatch '\Adata:image/png;base64,[A-Za-z0-9+/]+={0,2}\z')) {
            throw '请提供不超过 128 KiB 的静态 PNG 图标。'
        }
    }
    return $data
}

# Use only validated preset fields. Older presets retain their display-name filenames.
function Get-PrismInstallerName([Collections.IDictionary]$Settings) {
    if ($Settings.brand['filePrefix']) {
        return "$($Settings.brand.filePrefix)-$($Settings.version)-$($Settings.channel)-windows-x64.exe"
    }
    return "$($Settings.brand.name)-$($Settings.version)-$($Settings.channel).exe"
}

# A matching version alone is insufficient: the upstream CLI ignores the
# project alias. Run the exact binary selected for the workspace, with its
# local server, settings, database and logs isolated from user profiles.
function Assert-PrismWorkspaceCli([string]$Cli, [string]$Version, [string]$WorkDirectory) {
    $cliFile = (Get-Item -LiteralPath $Cli -ErrorAction Stop).FullName
    $probe = 'prism' + [guid]::NewGuid().ToString('N').Substring(0,16)
    $parent = $null
    foreach ($candidate in $WorkDirectory, [IO.Path]::GetTempPath(), [IO.Path]::GetDirectoryName($cliFile)) {
        if (!$candidate -or !(Test-Path -LiteralPath $candidate -PathType Container)) { continue }
        $base = Get-Item -LiteralPath $candidate -Force
        $current = $base
        while ($current) {
            $blocked = $false
            foreach ($name in '.git','.hg','.opencode','opencode.json','opencode.jsonc','.agents','.claude',".$probe","$probe.json","$probe.jsonc") {
                if (Test-Path -LiteralPath (Join-Path $current.FullName $name) -ErrorAction Stop) { $blocked = $true; break }
            }
            if ($blocked) { break }
            $current = $current.Parent
        }
        if (!$current) { $parent = [IO.Path]::TrimEndingDirectorySeparator($base.FullName); break }
    }
    if (!$parent) { throw '请指定上级目录不含项目配置的独立 CLI 验证目录。' }
    $sandbox = Join-Path $parent $probe
    $project = Join-Path $sandbox 'project'
    $profileDir = Join-Path $sandbox 'home'
    $fixture = Join-Path $project "$probe.jsonc"
    function Invoke-PrismCliProbe([string[]]$Arguments) {
        $start = [Diagnostics.ProcessStartInfo]::new($cliFile)
        $start.UseShellExecute = $false
        $start.CreateNoWindow = $true
        $start.WorkingDirectory = $project
        $start.RedirectStandardOutput = $true
        $start.RedirectStandardError = $true
        $start.StandardOutputEncoding = [Text.Encoding]::UTF8
        foreach ($arg in $Arguments) { $start.ArgumentList.Add($arg) }
        foreach ($key in @($start.Environment.Keys)) {
            if ($key -match '^(OPENCODE_|PRISM_|RUNE_|BUN_|NODE_OPTIONS$|GIT_|XDG_)') {
                $null = $start.Environment.Remove($key)
            }
        }
        foreach ($key in 'HOME','USERPROFILE','OPENCODE_TEST_HOME') { $start.Environment[$key] = $profileDir }
        foreach ($name in 'CONFIG','DATA','STATE','CACHE') {
            $start.Environment["XDG_" + $name + "_HOME"] = Join-Path $sandbox $name
        }
        $start.Environment['OPENCODE_DISABLE_AUTOUPDATE'] = '1'
        $start.Environment['OPENCODE_DISABLE_MODELS_FETCH'] = '1'
        $start.Environment['OPENCODE_DISABLE_CLAUDE_CODE'] = '1'
        $start.Environment['NO_PROXY'] = '127.0.0.1,localhost,::1'
        $start.Environment['PRISM_PROJECT_CONFIG_NAME'] = $probe
        $process = [Diagnostics.Process]::Start($start)
        try {
            $output = $process.StandardOutput.ReadToEndAsync()
            $errors = $process.StandardError.ReadToEndAsync()
            if (!$process.WaitForExit(60000)) {
                $process.Kill($true)
                $null = $process.WaitForExit(5000)
                throw 'CLI 验证超时。'
            }
            if ($process.ExitCode -ne 0 -or !$output.Wait(5000) -or !$errors.Wait(5000)) {
                throw "CLI 验证失败，退出码 $($process.ExitCode)。"
            }
            return $output.Result.Trim()
        } finally { $process.Dispose() }
    }
    $null = New-Item -ItemType Directory -Path $sandbox -ErrorAction Stop
    try {
        $null = [IO.Directory]::CreateDirectory($project)
        $null = [IO.Directory]::CreateDirectory($profileDir)
        [IO.File]::WriteAllText($fixture, ('{/* prism workspace */ "username":"' + $probe + '"}'))
        $actual = (Invoke-PrismCliProbe -Arguments @('--version')) -replace '^opencode v',''
        if ($actual -cne $Version) { throw "CLI 版本 $actual 和工作区版本 $Version 不一致。" }
        $json = Invoke-PrismCliProbe -Arguments @('debug','config','--standalone')
        $entries = $json | ConvertFrom-Json -AsHashtable -ErrorAction Stop
        $found = @($entries | Where-Object {
            $_.type -eq 'document' -and $_.path -and $_.path.Replace('/','\') -eq $fixture -and $_.info.username -ceq $probe
        })
        if ($found.Count -ne 1) { throw 'CLI 未正确读取品牌项目 JSONC 配置，请重新构建工作区 CLI。' }
    } finally {
        $created = Get-Item -LiteralPath $sandbox -Force -ErrorAction Stop
        if (!$created.LinkType -and $created.Parent.FullName -eq $parent -and $created.Name -ceq $probe) {
            # The standalone child can briefly retain file handles on Windows.
            for ($attempt = 0; ; $attempt++) {
                try {
                    Remove-Item -LiteralPath $created.FullName -Recurse -Force -ErrorAction Stop
                    break
                } catch {
                    if ($attempt -ge 9) { throw }
                    Start-Sleep -Milliseconds 200
                }
            }
        }
    }
}

# The desktop DLL and language packs must always come from the same build.
# Offline kits already have the selected runtime under tools/desktop.
function Write-PrismWorkspaceManifest([string]$Desktop) {
    $hashes = [ordered]@{}
    foreach ($path in 'opencode-cli.exe','opencode-cli.version','opencode-desktop.exe','opencode-desktop.dll','i18n\zh.txt','i18n\zh.spans') {
        $hashes[$path.Replace('\','/')] = (Get-FileHash -LiteralPath (Join-Path $Desktop $path)).Hash
    }
    $hashes | ConvertTo-Json | Set-Content -LiteralPath "$Desktop\prism-workspace.json" -Encoding utf8
}

function Get-PrismDesktopDirectory([string]$Tools) {
    $base = Join-Path $Tools 'desktop'
    $localized = Join-Path $PSScriptRoot 'prebuilt\workspace'
    if (!(Test-Path -LiteralPath $localized -PathType Container)) { $localized = $base }
    $manifest = Join-Path $localized 'prism-workspace.json'
    if (!(Test-Path -LiteralPath $manifest -PathType Leaf)) {
        throw '缺少带品牌配置和中文资源的工作区，请先运行 Build-Workspace.ps1 或使用新版离线工具包。'
    }
    $hashes = Get-Content -LiteralPath $manifest -Raw | ConvertFrom-Json -AsHashtable
    foreach ($name in 'opencode-cli.exe','opencode-cli.version','opencode-desktop.exe','opencode-desktop.dll','i18n/zh.txt','i18n/zh.spans') {
        if ((Get-FileHash -LiteralPath (Join-Path $localized $name)).Hash -cne $hashes[$name]) {
            throw "工作区文件与构建清单不一致，请重新构建 $name"
        }
    }
    return $localized
}

# Preserve the upstream runtime files, without copying local settings or caches.
function Get-PrismDesktopFiles([string]$Desktop) {
    'opencode-desktop.exe','opencode-desktop.dll','opencode-cli.exe','opencode-cli.version','LICENSE','THIRD_PARTY_NOTICES.md'
    if (Test-Path -LiteralPath "$Desktop\notification-icon.png") { 'notification-icon.png' }
    if (Test-Path -LiteralPath "$Desktop\i18n") {
        foreach ($file in Get-ChildItem -LiteralPath "$Desktop\i18n" -File) {
            if ($file.Name -match '^[A-Za-z0-9_-]+\.(txt|spans)$') { "i18n\$($file.Name)" }
        }
    }
}

function Get-PrismClientFiles {
    'client\account.ts','client\oauth.ts','client\opencode.ts','client\variants\index.js','client\office\index.js'
    'client\skills.ts','client\coding\index.js'
    'client\remote-models.ts','client\remote\index.js','client\native\rune\servers.js','client\native\rune\remote.js'
    'client\history\index.js','client\history\topic.js','client\native\rune\history.js'
    'client\center.ts','client\native\rune\center.js'
    'client\personal.ts','client\model-order.ts','client\model-response.ts','client\native\rune\personal.js'
    'client\native\main.ts','client\native\layout.ts'
    'client\native\rune\init.js','client\native\rune\layout.js','client\native\rune\plugin.toml'
}

function Get-PrismAstGrepFiles([string]$Tools) {
    & "$Tools\bun.exe" --no-env-file "$PSScriptRoot\ast-grep.ts" --verify $Tools
    if ($LASTEXITCODE) { throw 'ast-grep 工具校验失败。' }
    'ast-grep.exe','AST-GREP-LICENSE'
}

function Get-PrismBrowseFiles([string]$Tools) {
    # The source tree has prebuilt templates. Offline ZIPs carry only the verified pair under tools/.
    $dir = Join-Path $PSScriptRoot 'prebuilt'
    if (!(Test-Path -LiteralPath $dir -PathType Container)) { $dir = $Tools }
    & "$Tools\bun.exe" --no-env-file "$PSScriptRoot\browse.ts" --verify $dir
    if ($LASTEXITCODE) { throw 'Browse 工具校验失败。' }
    Join-Path $dir 'browse.exe'
    Join-Path $dir 'BROWSE-LICENSE'
}
