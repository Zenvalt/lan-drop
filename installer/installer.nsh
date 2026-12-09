; Custom NSIS hooks for the LAN//DROP desktop installer.
; electron-builder supplies ${UNINSTALL_APP_KEY} and ${PRODUCT_FILENAME}.

!ifndef BUILD_UNINSTALLER
Var /GLOBAL LanDropUninstallString
!endif

!macro customInit
  ; Look for an existing installation (per-user first, then per-machine).
  ReadRegStr $LanDropUninstallString HKLM "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "UninstallString"
  StrCmp "$LanDropUninstallString" "" lanDropCheckUser 0
    Goto lanDropFound

  lanDropCheckUser:
  ReadRegStr $LanDropUninstallString HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\${UNINSTALL_APP_KEY}" "UninstallString"
  StrCmp "$LanDropUninstallString" "" lanDropFreshInstall 0

  lanDropFound:
    MessageBox MB_YESNOCANCEL|MB_ICONQUESTION|MB_DEFBUTTON1 \
      "LAN//DROP is already installed on this PC.$\r$\n$\r$\nYES    = Update (settings and shared files are kept)$\r$\nNO     = Remove LAN//DROP$\r$\nCANCEL = Exit setup" \
      IDYES lanDropUpdate IDNO lanDropRemove
    Abort

  lanDropUpdate:
    ; Continue into the normal installer, which replaces the old version.
    Goto lanDropFreshInstall

  lanDropRemove:
    ExecWait '$LanDropUninstallString /S' $0
    Abort

  lanDropFreshInstall:
!macroend

!macro customInstall
  ; Windows Explorer: right-click any file -> "Send with LAN//DROP".
  WriteRegStr HKCU "Software\Classes\*\shell\LAN Drop" "" "Send with LAN//DROP"
  WriteRegStr HKCU "Software\Classes\*\shell\LAN Drop" "Icon" "$INSTDIR\${PRODUCT_FILENAME}.exe"
  WriteRegStr HKCU "Software\Classes\*\shell\LAN Drop\command" "" '"$INSTDIR\${PRODUCT_FILENAME}.exe" --send "%1"'

  ; Right-click a folder -> send every file inside it.
  WriteRegStr HKCU "Software\Classes\Directory\shell\LAN Drop" "" "Send folder with LAN//DROP"
  WriteRegStr HKCU "Software\Classes\Directory\shell\LAN Drop" "Icon" "$INSTDIR\${PRODUCT_FILENAME}.exe"
  WriteRegStr HKCU "Software\Classes\Directory\shell\LAN Drop\command" "" '"$INSTDIR\${PRODUCT_FILENAME}.exe" --send "%1"'

  ; Tell Explorer to refresh file association icons immediately.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend

!macro customUnInstall
  DeleteRegKey HKCU "Software\Classes\*\shell\LAN Drop"
  DeleteRegKey HKCU "Software\Classes\Directory\shell\LAN Drop"
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, i 0, i 0)'
!macroend
