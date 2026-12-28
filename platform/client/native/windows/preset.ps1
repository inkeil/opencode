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
    Assert-PrismFields $data.brand @('id','name','subtitle','accent','vendor','copyright')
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
    'client\native\main.ts','client\native\layout.ts'
    'client\native\rune\init.js','client\native\rune\layout.js','client\native\rune\plugin.toml'
}
