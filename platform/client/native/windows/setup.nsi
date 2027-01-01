Unicode true
RequestExecutionLevel user
ManifestDPIAware true
SetCompressor /SOLID zlib
CRCCheck force

!include "MUI2.nsh"
!include "x64.nsh"
!include "FileFunc.nsh"
!include "WordFunc.nsh"

!include "${STAGE}\..\brand.nsh"
; Program names are part of the signed payload. Keep the install identity
; independent of display branding, including for pre-rename build nodes.
!ifndef MAIN_EXE
  !define MAIN_EXE "Prism.exe"
!endif
!ifndef DESKTOP_EXE
  !define DESKTOP_EXE "opencode-desktop.exe"
!endif
!ifndef DESKTOP_DLL
  !define DESKTOP_DLL "opencode-desktop.dll"
!endif
!ifndef CLI_EXE
  !define CLI_EXE "opencode-cli.exe"
!endif
!ifndef CLI_VERSION
  !define CLI_VERSION "opencode-cli.version"
!endif
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenCodePrism"
!define MARKER ".prism-install.ini"
!define PRODUCT_ID "{D8343118-294F-40EF-B6AD-335959A143F0}"
; Only the old updater checks this wrapper's PE version against the signed
; 2.6.19 offer. The payload and every installed version check use VERSION.
!ifdef LEGACY_UPGRADE
  !if "${LEGACY_UPGRADE}" != "2.6.19"
    !error "LEGACY_UPGRADE must be 2.6.19"
  !endif
  !if "${VERSION}" != "1.0.0"
    !error "LEGACY_UPGRADE may only install 1.0.0"
  !endif
  !define SETUP_VERSION "${LEGACY_UPGRADE}"
!else
  !define SETUP_VERSION "${VERSION}"
!endif

Name "${APP}"
OutFile "${OUT}"
; Only change the default for fresh campus installs. Registered upgrades
; still use the existing directory, including custom installation paths.
!if "${MAIN_EXE}" == "SmartHuanghuai.exe"
  InstallDir "$LOCALAPPDATA\Programs\SmartHuanghuai"
!else
  InstallDir "$LOCALAPPDATA\Programs\OpenCode Prism"
!endif
InstallDirRegKey HKCU "${ARP}" "InstallLocation"
ShowInstDetails nevershow
ShowUninstDetails nevershow
VIProductVersion "${SETUP_VERSION}.0"
VIAddVersionKey /LANG=2052 "ProductName" "${APP}"
VIAddVersionKey /LANG=2052 "FileDescription" "${APP} 安装程序"
VIAddVersionKey /LANG=2052 "FileVersion" "${SETUP_VERSION}"
VIAddVersionKey /LANG=2052 "ProductVersion" "${SETUP_VERSION}"
VIAddVersionKey /LANG=2052 "Comments" "${SIGNATURE_ID}"
VIAddVersionKey /LANG=2052 "CompanyName" "${VENDOR}"
VIAddVersionKey /LANG=2052 "LegalCopyright" "${COPYRIGHT}"

!ifdef ICON
  !define MUI_ICON "${ICON}"
  !define MUI_UNICON "${ICON}"
!endif
!define MUI_ABORTWARNING
!define MUI_WELCOMEPAGE_TEXT "本向导将为当前用户安装 ${APP} ${VERSION}。$\r$\n$\r$\n升级前请先退出已打开的客户端和任务窗口。安装不会更改独立安装的 OpenCode。"
!insertmacro MUI_PAGE_WELCOME
!define MUI_PAGE_CUSTOMFUNCTION_LEAVE DirectoryLeave
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\${MAIN_EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "启动 ${APP}"
!insertmacro MUI_PAGE_FINISH

!define MUI_UNCONFIRMPAGE_TEXT_TOP "将移除 ${APP} 及其快捷方式。你的账号配置、项目和会话记录将保留。"
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_UNPAGE_FINISH
!insertmacro MUI_LANGUAGE "SimpChinese"

Var Problem
Var AppMutex
Var UpdateMode
Var LockTries
Var OldMain
Var OldStem
Var Legacy
Var Fingerprint

Function .onInit
  ${IfNot} ${RunningX64}
    MessageBox MB_OK|MB_ICONSTOP "请在 64 位 Windows 上安装此版本。" /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  SetShellVarContext current
  SetRegView 64
  ${GetParameters} $0
  ClearErrors
  ${GetOptions} $0 "/PRISMUPDATE" $1
  ${IfNot} ${Errors}
    ${IfNot} ${Silent}
    ${OrIf} $1 != ""
      MessageBox MB_OK|MB_ICONSTOP "更新参数无效，请从客户端重新检查更新。"
      SetErrorLevel 1
      Abort
    ${EndIf}
    StrCpy $UpdateMode 1
    StrCpy $LockTries 120
  ${EndIf}
  !ifdef LEGACY_UPGRADE
    ${If} $UpdateMode != 1
      MessageBox MB_OK|MB_ICONSTOP "此安装包仅供 2.6.18 客户端自动更新。请使用正式安装包。" /SD IDOK
      SetErrorLevel 1
      Abort
    ${EndIf}
  !endif
  ClearErrors
FunctionEnd

Function un.onInit
  SetShellVarContext current
  SetRegView 64
FunctionEnd

; The launcher holds this mutex for its whole lifetime. Also check the packaged
; processes individually in case one stayed open after the launcher exited.
!macro CheckExecutable path
  ${If} ${FileExists} "$INSTDIR\${path}"
    StrCpy $9 "$INSTDIR\${path}"
    System::Call 'kernel32::CreateFileW(w r9, i 0x40000000, i 7, p 0, i 3, i 0, p 0) p .r1'
    StrCmp $1 -1 busy
    System::Call 'kernel32::CloseHandle(p r1)'
  ${EndIf}
!macroend

!macro CheckDestination old new
  ${If} "${old}" != "${new}"
  ${AndIf} ${FileExists} "$INSTDIR\${new}"
    StrCpy $Problem "目标文件 ${new} 已存在，且不属于当前版本。请先移走此文件后重试。"
    Return
  ${EndIf}
!macroend

!macro SharedFunctions prefix
; Only read a layout after the ARP directory and product marker match. A
; registered name is never an arbitrary path. Every child is derived from the
; same validated stem and checked against the original registration.
Function ${prefix}ReadLayout
  StrCpy $Problem "客户端安装文件登记不匹配。请核对安装目录和安装包。"
  ReadRegStr $OldMain HKCU "${ARP}" "MainExe"
  ReadINIStr $2 "$INSTDIR\${MARKER}" "Payload" "Layout"
  ${If} $OldMain == ""
  ${AndIf} $2 == ""
    ; Up to 2.6.11 these were the only names installed by setup.nsi.
    StrCpy $Legacy 1
    StrCpy $OldMain "Prism.exe"
    StrCpy $OldStem "opencode"
  ${Else}
    StrCmp $2 "1" +2
    StrCmp $2 "2" 0 done
    StrLen $0 $OldMain
    IntCmp $0 5 +1 done +1
    IntCmp $0 128 +1 +1 done
    StrCpy $9 $OldMain
    System::Call 'shlwapi::StrPBrkW(w r9, w "\/:*?<>|") p .r0'
    StrCmp $0 0 0 done
    StrCmp $OldMain "Uninstall.exe" done
    StrCpy $OldStem $OldMain -4
    StrCmp $OldMain "$OldStem.exe" 0 done
    ReadRegStr $0 HKCU "${ARP}" "DesktopExe"
    ${If} $OldMain == "Prism.exe"
    ${AndIf} $0 == "opencode-desktop.exe"
      StrCpy $OldStem "opencode"
    ${EndIf}
    StrCmp $0 "$OldStem-desktop.exe" 0 done
    ReadRegStr $0 HKCU "${ARP}" "DesktopDll"
    StrCmp $0 "$OldStem-desktop.dll" 0 done
    ReadRegStr $0 HKCU "${ARP}" "CliExe"
    StrCmp $0 "$OldStem-cli.exe" 0 done
    ReadRegStr $0 HKCU "${ARP}" "CliVersion"
    StrCmp $0 "$OldStem-cli.version" 0 done
  ${EndIf}
  !if "${prefix}" != ""
    ; A stale copy of the uninstaller has a different embedded files.nsh.
    StrCmp $2 "2" 0 done
    StrCmp $OldMain "${MAIN_EXE}" 0 done
    StrCmp "$OldStem-desktop.exe" "${DESKTOP_EXE}" 0 done
    ClearErrors
    ReadRegStr $0 HKCU "${ARP}" "DisplayVersion"
    IfErrors done
    StrCmp $0 "${VERSION}" 0 done
  !else
    ; A manual repair may reinstall the same version. A layout 1 install
    ; belongs to the previous version series and can be migrated in place.
    ${If} $2 == "2"
      ClearErrors
      ReadRegStr $0 HKCU "${ARP}" "DisplayVersion"
      IfErrors done
      StrCmp $0 "" done
      ${VersionCompare} "${VERSION}" "$0" $1
      ${If} $1 == 2
        StrCpy $Problem "已安装更高版本的客户端，请使用最新安装包。"
        Return
      ${EndIf}
    ${EndIf}
    !insertmacro CheckDestination "$OldMain" "${MAIN_EXE}"
    !insertmacro CheckDestination "desktop\$OldStem-desktop.exe" "desktop\${DESKTOP_EXE}"
    !insertmacro CheckDestination "desktop\$OldStem-desktop.dll" "desktop\${DESKTOP_DLL}"
    !insertmacro CheckDestination "desktop\$OldStem-cli.exe" "desktop\${CLI_EXE}"
    !insertmacro CheckDestination "desktop\$OldStem-cli.version" "desktop\${CLI_VERSION}"
  !endif
  StrCpy $Problem ""
  done:
FunctionEnd

Function ${prefix}LockApp
  retry:
    System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\OpenCodePrismDesktop") p .r0 ?e'
    Pop $1
    StrCpy $AppMutex $0
    StrCmp $0 0 busy
    StrCmp $1 183 busy
    ; A different installer may have completed during the retry loop.
    Call ${prefix}CheckLocation
    ${If} $Problem != ""
      System::Call 'kernel32::CloseHandle(p $AppMutex)'
      Return
    ${EndIf}
    ${If} $OldMain != ""
      !insertmacro CheckExecutable "$OldMain"
      !insertmacro CheckExecutable "desktop\$OldStem-desktop.exe"
      !insertmacro CheckExecutable "desktop\$OldStem-desktop.dll"
      !insertmacro CheckExecutable "desktop\$OldStem-cli.exe"
      !insertmacro CheckExecutable "desktop\$OldStem-cli.version"
    ${EndIf}
    !insertmacro CheckExecutable "${MAIN_EXE}"
    !insertmacro CheckExecutable "desktop\${DESKTOP_EXE}"
    !insertmacro CheckExecutable "desktop\${DESKTOP_DLL}"
    !insertmacro CheckExecutable "desktop\${CLI_EXE}"
    !insertmacro CheckExecutable "desktop\${CLI_VERSION}"
    !insertmacro CheckExecutable "runtime\bun.exe"
    !insertmacro CheckExecutable "runtime\ast-grep.exe"
    !insertmacro CheckExecutable "runtime\browse.exe"
    Return
  busy:
    System::Call 'kernel32::CloseHandle(p $AppMutex)'
    !if "${prefix}" == ""
      ; The launcher starts this installer just before its own executable is unlocked.
      ${If} $UpdateMode == 1
        ${If} $LockTries > 0
          IntOp $LockTries $LockTries - 1
          Sleep 250
          Goto retry
        ${EndIf}
        MessageBox MB_OK|MB_ICONEXCLAMATION "客户端或后台任务仍在运行，或安装目录不可写。更新已停止，账号配置和历史记录保留。请保存工作、关闭客户端后重新检查更新。"
        SetErrorLevel 32
        Abort
      ${EndIf}
    !endif
    MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "客户端正在运行或安装文件被占用。请退出客户端及其后台任务，确认目录可写，然后重试。" /SD IDCANCEL IDRETRY retry
    SetErrorLevel 32
    Abort
FunctionEnd

; Never follow a junction or symbolic link during an update or removal.
Function ${prefix}CheckTree
  Exch $0
  Push $1
  Push $2
  Push $3
  System::Call 'kernel32::GetFileAttributesW(w r0) i .r3'
  IntOp $1 $3 & 0x400
  StrCmp $1 0 +3
    StrCpy $Problem "安装目录中包含链接或无法访问的路径。请先检查 $0。"
    Goto done
  IntOp $1 $3 & 0x10
  StrCmp $1 0 done
  FindFirst $1 $2 "$0\*"
  loop:
    StrCmp $2 "" close
    StrCmp $2 "." next
    StrCmp $2 ".." next
    Push "$0\$2"
    Call ${prefix}CheckTree
    StrCmp $Problem "" next close
  next:
    FindNext $1 $2
    Goto loop
  close:
    FindClose $1
  done:
    Pop $3
    Pop $2
    Pop $1
    Pop $0
FunctionEnd

Function ${prefix}CheckLocation
  StrCpy $OldMain ""
  StrCpy $OldStem ""
  StrCpy $Legacy 0
  StrCpy $Problem "请选择有效的安装文件夹，不能直接使用磁盘根目录。"
  ; The NSIS GetFullPathName instruction fails for a fresh, nonexistent directory.
  StrCmp $INSTDIR "" done
  System::Call 'kernel32::GetFullPathNameW(w "$INSTDIR", i ${NSIS_MAX_STRLEN}, w .r0, p 0) i .r1'
  IntCmp $1 0 done done +1
  IntCmp $1 ${NSIS_MAX_STRLEN} done +1 done
  ; Reserve room for the longest supported payload leaf and folder names.
  IntOp $2 ${NSIS_MAX_STRLEN} - 200
  IntCmp $1 $2 +1 +1 done
  StrCpy $INSTDIR $0
  ${GetRoot} "$INSTDIR" $1
  StrCmp $1 "" done
  StrCmp $INSTDIR "$1" done
  StrCmp $INSTDIR "$1\" done
  ReadRegStr $2 HKCU "${ARP}" "InstallLocation"
  !if "${prefix}" == ""
    ReadRegStr $3 HKCU "${ARP}" "BrandId"
    ${If} $3 != ""
    ${AndIf} $3 != "${BRAND_ID}"
      StrCpy $Problem "已安装其他品牌的客户端。请核对安装包或先卸载旧版，用户数据会保留。"
      Return
    ${EndIf}
    ${If} $2 != ""
    ${AndIf} $2 != $INSTDIR
    ${AndIf} ${FileExists} "$2\${MARKER}"
      StrCpy $Problem "已在 $2 安装客户端。请在原目录升级，或先卸载后再选择其他目录。"
      Return
    ${EndIf}
    StrCpy $Problem ""
    IfFileExists "$INSTDIR" 0 done
    System::Call 'shlwapi::PathIsDirectoryEmptyW(w "$INSTDIR") i .r1'
    StrCmp $1 1 check
    StrCpy $Problem "此文件夹已包含其他文件。请选择空文件夹或原有的客户端安装目录。"
  !else
    StrCpy $Problem "无法确认此目录属于当前用户的客户端安装，已停止卸载。"
  !endif
  StrCmp $2 $INSTDIR 0 done
  ReadINIStr $1 "$INSTDIR\${MARKER}" "Install" "Product"
  StrCmp $1 "${PRODUCT_ID}" 0 done
  Call ${prefix}ReadLayout
  StrCmp $Problem "" check done
  check:
    StrCpy $Problem ""
    Push "$INSTDIR"
    Call ${prefix}CheckTree
  done:
FunctionEnd
!macroend

!insertmacro SharedFunctions ""
!insertmacro SharedFunctions "un."

; Recheck machine state under the same lock as the file replacement. A second
; installer may have completed while we waited for the desktop to close.
Function CheckUpdateTarget
  ClearErrors
  ReadRegStr $0 HKCU "${ARP}" "InstallLocation"
  StrCmp $0 $INSTDIR 0 invalid
  ReadINIStr $0 "$INSTDIR\${MARKER}" "Install" "Product"
  StrCmp $0 "${PRODUCT_ID}" 0 invalid
  ReadRegStr $0 HKCU "${ARP}" "BrandId"
  IfErrors invalid
  StrCmp $0 "${BRAND_ID}" 0 invalid
  ReadRegStr $0 HKCU "${ARP}" "Channel"
  StrCmp $0 "${CHANNEL}" 0 invalid
  ReadINIStr $1 "$INSTDIR\${MARKER}" "Payload" "Layout"
  !ifdef LEGACY_UPGRADE
    StrCmp $1 "1" 0 invalid
  !else
    StrCmp $1 "2" 0 invalid
  !endif
  ReadRegStr $0 HKCU "${ARP}" "DisplayVersion"
  IfErrors invalid
  ${GetFileVersion} "$INSTDIR\$OldMain" $1
  IfErrors invalid
  StrCmp $1 "$0.0" 0 invalid
  !ifdef LEGACY_UPGRADE
    StrCmp $0 "2.6.18" 0 invalid
  !else
    ${VersionCompare} "${VERSION}" "$0" $1
    StrCmp $1 1 0 invalid
  !endif
  Return
  invalid:
    System::Call 'kernel32::CloseHandle(p $AppMutex)'
    MessageBox MB_OK|MB_ICONSTOP "安装目录、品牌、通道或版本不匹配，未执行更新。请重新打开客户端检查更新。"
    SetErrorLevel 1
    Abort
FunctionEnd

Function DirectoryLeave
  Call CheckLocation
  ${If} $Problem != ""
    MessageBox MB_OK|MB_ICONEXCLAMATION "$Problem"
    Abort
  ${EndIf}
FunctionEnd

!macro Preflight prefix
  Call ${prefix}LockApp
  ${If} $Problem != ""
    !if "${prefix}" == ""
      ${If} $UpdateMode == 1
        MessageBox MB_OK|MB_ICONSTOP "$Problem$\r$\n更新已停止，请核对安装目录后重试。"
        SetErrorLevel 1
        Abort
      ${EndIf}
    !endif
    MessageBox MB_OK|MB_ICONSTOP "$Problem" /SD IDOK
    SetErrorLevel 1
    Abort
  ${EndIf}
  ClearErrors
!macroend

; Record the file ID, volume, size and last write time. A file the user
; replaced or edited is left in place on rename. This is an ownership check,
; not release verification. Only ASCII goes into the legacy INI file; Unicode
; executable names live in the registry. $9 holds the full path.
Function IdentifyFile
  StrCpy $Fingerprint ""
  System::Call 'kernel32::CreateFileW(w r9, i 0, i 7, p 0, i 3, i 0x200000, p 0) p .r8'
  StrCmp $8 -1 done
  ; BY_HANDLE_FILE_INFORMATION consists of 13 DWORDs.
  System::Alloc 52
  Pop $0
  System::Call 'kernel32::GetFileInformationByHandle(p r8, p r0) i .r1'
  ${If} $1 != 0
    System::Call '*$0(i, i, i, i, i, i .r1, i .r2, i .r3, i .r4, i .r5, i, i .r6, i .r7)'
    StrCpy $Fingerprint "$3/$6/$7/$4/$5/$1/$2"
  ${EndIf}
  System::Free $0
  System::Call 'kernel32::CloseHandle(p r8)'
  done:
FunctionEnd

; Only 2.6.11 and older lack fingerprints. Their payload has fixed names.
; Do not treat a document renamed to an exe or version file as a program.
Function LegacyFile
  StrCpy $Fingerprint ""
  ${If} $9 == "$INSTDIR\desktop\opencode-cli.version"
    FileOpen $0 "$9" r
    IfErrors done
    FileSeek $0 0 END $1
    FileSeek $0 0 SET
    FileRead $0 $2 32
    FileClose $0
    IntCmp $1 32 done +1 done
    IntCmp $1 5 +1 done +1
    System::Call 'shlwapi::StrSpnW(w r2, w "0123456789.$\r$\n") i .r3'
    StrCmp $3 $1 0 done
  ${Else}
    ClearErrors
    ${GetFileVersion} "$9" $0
    IfErrors done
    StrCmp $0 "" done
    ${If} $9 == "$INSTDIR\Prism.exe"
      ReadRegStr $1 HKCU "${ARP}" "DisplayVersion"
      IfErrors done
      StrCmp $0 "$1.0" 0 done
    ${EndIf}
  ${EndIf}
  StrCpy $Fingerprint "legacy"
  done:
FunctionEnd

!macro RecordProgram key dir old new
  ; NTFS may keep the old spelling on overwrite. Apply case-only changes
  ; before registering the replacement and refreshing its shortcuts.
  ${If} "${old}" == "${new}"
    StrCmpS "${old}" "${new}" +2
    System::Call 'kernel32::MoveFileW(w "$INSTDIR\${dir}${old}", w "$INSTDIR\${dir}${new}") i .r1'
  ${EndIf}
  ${If} $OldMain != ""
  ${AndIf} "${old}" != "${new}"
  ${AndIf} ${FileExists} "$INSTDIR\${dir}${old}"
    StrCpy $9 "$INSTDIR\${dir}${old}"
    ClearErrors
    ${If} $Legacy == 1
      Call LegacyFile
      StrCpy $5 "legacy"
    ${Else}
      Call IdentifyFile
      ReadINIStr $5 "$INSTDIR\${MARKER}" "Payload" "${key}"
    ${EndIf}
    ${If} $Fingerprint != ""
    ${AndIf} $5 == $Fingerprint
      ; DeleteFileW never expands a wildcard or removes a directory.
      System::Call 'kernel32::DeleteFileW(w r9) i .r1'
      ; A held old file must not leave the new install partially registered.
      StrCmp $1 0 0 +2
        DetailPrint "旧文件仍被占用，已保留 $9"
    ${EndIf}
  ${EndIf}
  ClearErrors
  StrCpy $9 "$INSTDIR\${dir}${new}"
  Call IdentifyFile
  WriteINIStr "$INSTDIR\${MARKER}" "Payload" "${key}" "$Fingerprint"
  WriteRegStr HKCU "${ARP}" "${key}" "${new}"
  IfErrors failed
!macroend

Section "Install"
  !insertmacro Preflight ""
  ${If} $UpdateMode == 1
    Call CheckUpdateTarget
  ${EndIf}
  SetOutPath "$INSTDIR"
  WriteINIStr "$INSTDIR\${MARKER}" "Install" "Product" "${PRODUCT_ID}"
  WriteRegStr HKCU "${ARP}" "InstallLocation" "$INSTDIR"
  IfErrors failed
  SetOverwrite on
  File /r "${STAGE}\*"
  IfErrors failed
  SetOutPath "$INSTDIR"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  WriteRegStr HKCU "${ARP}" "PreviousMainExe" "$OldMain"
  ; Old installers only recognize layout 1. Block them from overwriting a
  ; migrated installation even when their numeric version appears higher.
  WriteINIStr "$INSTDIR\${MARKER}" "Payload" "Layout" "2"
  IfErrors failed
  !insertmacro RecordProgram "MainExe" "" "$OldMain" "${MAIN_EXE}"
  !insertmacro RecordProgram "DesktopExe" "desktop\" "$OldStem-desktop.exe" "${DESKTOP_EXE}"
  !insertmacro RecordProgram "DesktopDll" "desktop\" "$OldStem-desktop.dll" "${DESKTOP_DLL}"
  !insertmacro RecordProgram "CliExe" "desktop\" "$OldStem-cli.exe" "${CLI_EXE}"
  !insertmacro RecordProgram "CliVersion" "desktop\" "$OldStem-cli.version" "${CLI_VERSION}"
  WriteRegStr HKCU "${ARP}" "BrandId" "${BRAND_ID}"
  WriteRegStr HKCU "${ARP}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${ARP}" "Channel" "${CHANNEL}"
  WriteRegStr HKCU "${ARP}" "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "${ARP}" "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "${ARP}" "NoModify" 1
  WriteRegDWORD HKCU "${ARP}" "NoRepair" 1
  IfErrors failed
  ; The launcher owns the shortcuts, including their names after a brand refresh.
  ; Keep the previous display values until it can check ownership.
  ExecWait '"$INSTDIR\${MAIN_EXE}" --install-links' $0
  IfErrors fallback
  StrCmp $0 0 linksDone
  fallback:
    ClearErrors
    WriteRegStr HKCU "${ARP}" "DisplayName" "${APP}"
    WriteRegStr HKCU "${ARP}" "DisplayIcon" "$INSTDIR\${MAIN_EXE},0"
    WriteRegStr HKCU "${ARP}" "Publisher" "${VENDOR}"
    IfErrors failed
  linksDone:
  DeleteRegValue HKCU "${ARP}" "PreviousMainExe"
  System::Call 'kernel32::CloseHandle(p $AppMutex)'
  ${If} $UpdateMode == 1
    ClearErrors
    Exec '"$INSTDIR\${MAIN_EXE}" --resume-update'
    ${If} ${Errors}
      MessageBox MB_OK|MB_ICONEXCLAMATION "更新已完成，但未能重启客户端。请使用原快捷方式重新打开。"
      SetErrorLevel 1
      Abort
    ${EndIf}
  ${EndIf}
  Goto done
  failed:
    ${If} $UpdateMode == 1
      System::Call 'kernel32::CloseHandle(p $AppMutex)'
      MessageBox MB_OK|MB_ICONSTOP "更新未完成，账号配置和历史记录保留。请检查权限和磁盘空间，再从管理员处获取安装包并在原目录重新安装。"
      SetErrorLevel 1
      Abort
    ${EndIf}
    MessageBox MB_OK|MB_ICONSTOP "安装未完成。请检查目录权限和可用磁盘空间后重试。" /SD IDOK
    SetErrorLevel 1
    Abort
  done:
SectionEnd

Section "Uninstall"
  !insertmacro Preflight "un."
  SetOutPath "$TEMP"
  ExecWait '"$INSTDIR\${MAIN_EXE}" --uninstall-links' $0
  ClearErrors
  ; Build-time list of exact payload paths and empty directories, bottom up.
  !include "${STAGE}\..\files.nsh"
  ; RMDir intentionally leaves directories containing user files in place.
  ClearErrors
  IfFileExists "$INSTDIR\${MAIN_EXE}" failed
  Delete "$INSTDIR\${MARKER}"
  Delete "$INSTDIR\Uninstall.exe"
  DeleteRegKey HKCU "${ARP}"
  RMDir "$INSTDIR"
  System::Call 'kernel32::CloseHandle(p $AppMutex)'
  Goto done
  failed:
    MessageBox MB_OK|MB_ICONSTOP "有文件无法移除。请关闭 ${APP} 并检查文件权限，然后重试卸载。" /SD IDOK
    SetErrorLevel 1
    Abort
  done:
SectionEnd
