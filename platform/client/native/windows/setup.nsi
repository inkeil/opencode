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
!define ARP "Software\Microsoft\Windows\CurrentVersion\Uninstall\OpenCodePrism"
!define MARKER ".prism-install.ini"
!define PRODUCT_ID "{D8343118-294F-40EF-B6AD-335959A143F0}"

Name "${APP}"
OutFile "${OUT}"
InstallDir "$LOCALAPPDATA\Programs\OpenCode Prism"
InstallDirRegKey HKCU "${ARP}" "InstallLocation"
ShowInstDetails nevershow
ShowUninstDetails nevershow
VIProductVersion "${VERSION}.0"
VIAddVersionKey /LANG=2052 "ProductName" "${APP}"
VIAddVersionKey /LANG=2052 "FileDescription" "${APP} 安装程序"
VIAddVersionKey /LANG=2052 "FileVersion" "${VERSION}"
VIAddVersionKey /LANG=2052 "ProductVersion" "${VERSION}"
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
!define MUI_FINISHPAGE_RUN "$INSTDIR\Prism.exe"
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
    System::Call 'kernel32::CreateFileW(w "$INSTDIR\${path}", i 0x40000000, i 7, p 0, i 3, i 0, p 0) p .r1'
    StrCmp $1 -1 busy
    System::Call 'kernel32::CloseHandle(p r1)'
  ${EndIf}
!macroend

!macro SharedFunctions prefix
Function ${prefix}LockApp
  retry:
    System::Call 'kernel32::CreateMutexW(p 0, i 0, w "Local\OpenCodePrismDesktop") p .r0 ?e'
    Pop $1
    StrCpy $AppMutex $0
    StrCmp $0 0 busy
    StrCmp $1 183 busy
    !insertmacro CheckExecutable "Prism.exe"
    !insertmacro CheckExecutable "desktop\opencode-desktop.exe"
    !insertmacro CheckExecutable "desktop\opencode-cli.exe"
    !insertmacro CheckExecutable "runtime\bun.exe"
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
  StrCpy $Problem "请选择有效的安装文件夹，不能直接使用磁盘根目录。"
  ; The NSIS GetFullPathName instruction fails for a fresh, nonexistent directory.
  StrCmp $INSTDIR "" done
  System::Call 'kernel32::GetFullPathNameW(w "$INSTDIR", i ${NSIS_MAX_STRLEN}, w .r0, p 0) i .r1'
  IntCmp $1 0 done done +1
  IntCmp $1 ${NSIS_MAX_STRLEN} done +1 done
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
  StrCmp $1 "${PRODUCT_ID}" check done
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
  ReadRegStr $0 HKCU "${ARP}" "InstallLocation"
  StrCmp $0 $INSTDIR 0 invalid
  ReadINIStr $0 "$INSTDIR\${MARKER}" "Install" "Product"
  StrCmp $0 "${PRODUCT_ID}" 0 invalid
  ReadRegStr $0 HKCU "${ARP}" "BrandId"
  IfErrors invalid
  StrCmp $0 "${BRAND_ID}" 0 invalid
  ReadRegStr $0 HKCU "${ARP}" "Channel"
  StrCmp $0 "${CHANNEL}" 0 invalid
  ReadRegStr $0 HKCU "${ARP}" "DisplayVersion"
  ${GetFileVersion} "$INSTDIR\Prism.exe" $1
  StrCmp $1 "$0.0" 0 invalid
  ${VersionCompare} "${VERSION}" "$0" $1
  StrCmp $1 1 0 invalid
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
  Call ${prefix}CheckLocation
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
  Call ${prefix}LockApp
  ClearErrors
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
  ExecWait '"$INSTDIR\Prism.exe" --install-links' $0
  IfErrors fallback
  StrCmp $0 0 linksDone
  fallback:
    ClearErrors
    WriteRegStr HKCU "${ARP}" "DisplayName" "${APP}"
    WriteRegStr HKCU "${ARP}" "DisplayIcon" "$INSTDIR\Prism.exe,0"
    WriteRegStr HKCU "${ARP}" "Publisher" "${VENDOR}"
    IfErrors failed
  linksDone:
  System::Call 'kernel32::CloseHandle(p $AppMutex)'
  ${If} $UpdateMode == 1
    ClearErrors
    Exec '"$INSTDIR\Prism.exe" --resume-update'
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
  ExecWait '"$INSTDIR\Prism.exe" --uninstall-links' $0
  ClearErrors
  ; Build-time list of exact payload paths and empty directories, bottom up.
  !include "${STAGE}\..\files.nsh"
  ; RMDir intentionally leaves directories containing user files in place.
  ClearErrors
  IfFileExists "$INSTDIR\Prism.exe" failed
  Delete "$INSTDIR\${MARKER}"
  Delete "$INSTDIR\Uninstall.exe"
  DeleteRegKey HKCU "${ARP}"
  RMDir "$INSTDIR"
  System::Call 'kernel32::CloseHandle(p $AppMutex)'
  Goto done
  failed:
    MessageBox MB_OK|MB_ICONSTOP "有文件无法移除。请关闭棱镜并检查文件权限，然后重试卸载。" /SD IDOK
    SetErrorLevel 1
    Abort
  done:
SectionEnd
