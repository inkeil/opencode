#Requires -Version 7.2
param(
    [Parameter(Mandatory)][string]$Tools,
    [Parameter(Mandatory)][string]$Output,
    [string]$PowerShellHome
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or ![Environment]::Is64BitOperatingSystem) { throw '请使用 Windows x64 构建离线工具包。' }
. "$PSScriptRoot\preset.ps1"
$platform = [IO.Path]::GetFullPath("$PSScriptRoot\..\..\..")
$source = Get-Content -LiteralPath "$platform\..\package.json" -Raw | ConvertFrom-Json
$Tools = (Get-Item -LiteralPath $Tools).FullName
$Output = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($Output)
if ([IO.Path]::GetExtension($Output) -ne '.zip' -or (Test-Path -LiteralPath $Output)) { throw '请指定一个尚不存在的 ZIP 文件。' }

# Never archive the checkout, a profile, or a whole tools folder. In particular
# it may contain build workspaces, signing credentials and cached local presets.
$entries = [ordered]@{}
function Add-PrismKitFile([string]$Root, [string]$Relative, [string]$Name) {
    $file = Get-Item -LiteralPath (Join-Path $Root $Relative) -Force
    if ($file -isnot [IO.FileInfo] -or $file.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "不允许打包链接 $Name" }
    $entries.Add($Name.Replace('\','/'), $file.FullName)
}
foreach ($item in 'Build.ps1','Build.cmd','README.md') {
    Add-PrismKitFile "$PSScriptRoot\kit" $item $item
}
foreach ($item in 'package.ps1','publish.ps1','preset.ps1','ast-grep.ts','browse.ts','setup.nsi','worker.ps1','worker.ts','Initialize-Worker.ps1') {
    Add-PrismKitFile $PSScriptRoot $item "platform/client/native/windows/$item"
}
foreach ($item in @('release.ts') + @(Get-PrismClientFiles)) {
    Add-PrismKitFile $platform $item "platform/$item"
}
$desktop = Get-PrismDesktopDirectory $Tools
Add-PrismKitFile $desktop 'prism-workspace.json' 'tools/desktop/prism-workspace.json'
foreach ($item in Get-PrismDesktopFiles $desktop) {
    Add-PrismKitFile $desktop $item "tools/desktop/$item"
}
foreach ($item in 'bun.exe','BUN-LICENSE.md','prism.ico','prism-launcher.exe','stamp.js') {
    Add-PrismKitFile $Tools $item "tools/$item"
}
foreach ($item in Get-PrismAstGrepFiles $Tools) {
    Add-PrismKitFile $Tools $item "tools/$item"
}
foreach ($path in Get-PrismBrowseFiles $Tools) {
    $item = [IO.Path]::GetFileName($path)
    Add-PrismKitFile ([IO.Path]::GetDirectoryName($path)) $item "tools/$item"
}
$nsis = Join-Path $Tools 'nsis'
foreach ($item in 'makensis.exe','Bin\makensis.exe','Bin\zlib1.dll','COPYING','Stubs\uninst',
    'Stubs\zlib-x86-ansi','Stubs\zlib-x86-unicode','Stubs\zlib_solid-x86-unicode',
    'Plugins\x86-unicode\System.dll','Plugins\x86-unicode\nsDialogs.dll','Plugins\x86-unicode\LangDLL.dll') {
    Add-PrismKitFile $nsis $item "tools/nsis/$item"
}
foreach ($folder in 'Include','Contrib\Modern UI 2','Contrib\Graphics','Contrib\Language files','Contrib\UIs') {
    foreach ($file in Get-ChildItem -LiteralPath "$nsis\$folder" -Recurse -File) {
        if ($file.Extension -notin @('.nsh','.nlf','.bmp','.ico') -and $file.Name -notlike 'modern*.exe') { continue }
        $item = [IO.Path]::GetRelativePath($nsis, $file.FullName)
        Add-PrismKitFile $nsis $item "tools/nsis/$item"
    }
}
if ($PowerShellHome) {
    # Use a clean, trusted Microsoft PowerShell x64 distribution. No profiles,
    # third-party modules, machine-specific settings or command history.
    $ps = (Get-Item -LiteralPath $PowerShellHome).FullName
    foreach ($item in 'pwsh.exe','pwsh.deps.json','pwsh.runtimeconfig.json','LICENSE.txt','ThirdPartyNotices.txt') {
        Add-PrismKitFile $ps $item "powershell/$item"
    }
    foreach ($file in Get-ChildItem -LiteralPath $ps -Filter '*.dll' -File) {
        Add-PrismKitFile $ps $file.Name "powershell/$($file.Name)"
    }
    foreach ($name in 'Management','Utility','Security','Host') {
        $item = "Modules\Microsoft.PowerShell.$name\Microsoft.PowerShell.$name.psd1"
        Add-PrismKitFile $ps $item "powershell/$item"
    }
    Add-PrismKitFile $ps 'Modules\Microsoft.PowerShell.Security\Security.types.ps1xml' 'powershell/Modules/Microsoft.PowerShell.Security/Security.types.ps1xml'
}

$null = [IO.Directory]::CreateDirectory([IO.Path]::GetDirectoryName($Output))
$staging = "$Output.$([Guid]::NewGuid().ToString('N')).tmp"
$archive = [IO.Compression.ZipFile]::Open($staging, [IO.Compression.ZipArchiveMode]::Create)
try {
    $manifest = $archive.CreateEntry('package.json')
    $stream = [IO.StreamWriter]::new($manifest.Open())
    try {
        $stream.Write((ConvertTo-Json @{ version = $source.version; packageManager = $source.packageManager; type = 'module' }))
    } finally { $stream.Dispose() }
    if ($PowerShellHome) {
        # Match the portable PowerShell distribution default without exporting
        # the host machine's customized configuration or changing any policy.
        $config = $archive.CreateEntry('powershell/powershell.config.json')
        $stream = [IO.StreamWriter]::new($config.Open())
        try { $stream.Write('{"Microsoft.PowerShell:ExecutionPolicy":"RemoteSigned"}') }
        finally { $stream.Dispose() }
    }
    foreach ($item in $entries.GetEnumerator()) {
        $null = [IO.Compression.ZipFileExtensions]::CreateEntryFromFile(
            $archive, $item.Value, $item.Key, [IO.Compression.CompressionLevel]::Fastest)
    }
} finally { $archive.Dispose() }
[IO.File]::Move($staging, $Output)
Write-Host "KIT=$Output"
Write-Host "SHA256=$((Get-FileHash -LiteralPath $Output).Hash)"
