@echo off
setlocal
set "PRISM_PS=pwsh.exe"
if exist "%~dp0powershell\pwsh.exe" set "PRISM_PS=%~dp0powershell\pwsh.exe"
"%PRISM_PS%" -NoLogo -NoProfile -NonInteractive -File "%~dp0Build.ps1"
set "PRISM_EXIT=%errorlevel%"
if not "%PRISM_EXIT%"=="0" echo Build failed. Check preset.json, local permissions and PowerShell 7.2+.
if not defined PRISM_KIT_NONINTERACTIVE pause
exit /b %PRISM_EXIT%
