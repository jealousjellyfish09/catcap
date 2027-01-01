; Catcap Windows installer (NSIS). Per-user install, no admin needed:
;   %LOCALAPPDATA%\Programs\Catcap  + Start Menu/Desktop shortcuts
;   + uninstaller registered in Windows Settings > Apps.
; Built on Linux with makensis; STAGE_DIR / OUT_FILE / VERSION via -D.
Unicode True
!include "MUI2.nsh"
!include "FileFunc.nsh"

!ifndef VERSION
  !define VERSION "0.4.0"
!endif
!ifndef STAGE_DIR
  !define STAGE_DIR "stage\Catcap"
!endif
!ifndef OUT_FILE
  !define OUT_FILE "Catcap-Setup-${VERSION}.exe"
!endif
!ifndef ICON_FILE
  !define ICON_FILE "assets\icon.ico"
!endif

Name "Catcap"
OutFile "${OUT_FILE}"
InstallDir "$LOCALAPPDATA\Programs\Catcap"
InstallDirRegKey HKCU "Software\Catcap" "InstallDir"
RequestExecutionLevel user
SetCompressor zlib
BrandingText "Catcap by Onik ${VERSION} - free forever, no watermark"

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "Catcap"
VIAddVersionKey "CompanyName" "Onik"
VIAddVersionKey "FileDescription" "Catcap Setup - free video editor"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Catcap contributors, MIT license"

!define MUI_ICON "${ICON_FILE}"
!define MUI_UNICON "${ICON_FILE}"
!define MUI_ABORTWARNING
!define MUI_FINISHPAGE_RUN "$INSTDIR\Catcap.exe"
!define MUI_FINISHPAGE_RUN_TEXT "Launch Catcap"

!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
!insertmacro MUI_PAGE_INSTFILES
!insertmacro MUI_PAGE_FINISH
!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

Section "Catcap" SecMain
  SetOutPath "$INSTDIR"
  ; Close a running Catcap so files can be replaced on upgrade.
  nsExec::ExecToLog 'taskkill /IM Catcap.exe /F'
  Sleep 500
  File /r "${STAGE_DIR}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall.exe"
  CreateDirectory "$SMPROGRAMS\Catcap"
  CreateShortcut "$SMPROGRAMS\Catcap\Catcap.lnk" "$INSTDIR\Catcap.exe" "" "$INSTDIR\Catcap.exe" 0
  CreateShortcut "$DESKTOP\Catcap.lnk" "$INSTDIR\Catcap.exe" "" "$INSTDIR\Catcap.exe" 0
  WriteRegStr HKCU "Software\Catcap" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Catcap" \
    "DisplayName" "Catcap"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Catcap" \
    "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Catcap" \
    "Publisher" "Onik"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Catcap" \
    "DisplayIcon" "$INSTDIR\Catcap.exe"
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Catcap" \
    "UninstallString" '"$INSTDIR\Uninstall.exe"'
  WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Catcap" \
    "QuietUninstallString" '"$INSTDIR\Uninstall.exe" /S'
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Catcap" \
    "NoModify" 1
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Catcap" \
    "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Catcap" \
    "EstimatedSize" "$0"
SectionEnd

Section "Uninstall"
  nsExec::ExecToLog 'taskkill /IM Catcap.exe /F'
  Sleep 500
  RMDir /r "$INSTDIR"
  Delete "$SMPROGRAMS\Catcap\Catcap.lnk"
  RMDir "$SMPROGRAMS\Catcap"
  Delete "$DESKTOP\Catcap.lnk"
  DeleteRegKey HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Catcap"
  DeleteRegKey HKCU "Software\Catcap"
SectionEnd
