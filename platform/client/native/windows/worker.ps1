#Requires -Version 7.2
[CmdletBinding()]
param(
    [Parameter(Mandatory)][string]$Origin,
    [Parameter(Mandatory)][string]$Tools,
    [Parameter(Mandatory)][string]$PrivateKey,
    [Parameter(Mandatory)][string]$TokenFile,
    [string]$ClientOrigin = $Origin,
    [string]$WorkDirectory = [IO.Path]::GetTempPath(),
    [switch]$Once
)
$ErrorActionPreference = 'Stop'
if (!$IsWindows -or ![Environment]::Is64BitProcess) { throw '需要在 Windows x64 上运行 PowerShell 7.2 或更高版本。' }
$toolsRoot = (Get-Item -LiteralPath $Tools).FullName
$arguments = @(
    '--no-env-file', "$PSScriptRoot\worker.ts",
    '--origin', $Origin, '--client', $ClientOrigin, '--tools', $toolsRoot,
    '--private', (Get-Item -LiteralPath $PrivateKey).FullName,
    '--token', (Get-Item -LiteralPath $TokenFile).FullName,
    '--work', (Get-Item -LiteralPath $WorkDirectory).FullName, '--pwsh', "$PSHOME\pwsh.exe"
)
if ($Once) { $arguments += '--once' }
& "$toolsRoot\bun.exe" @arguments
if ($LASTEXITCODE) { throw 'Windows 构建节点已停止，请检查上面的错误。' }
