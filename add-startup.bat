@echo off
setlocal
cd /d "%~dp0"

for /f "delims=" %%i in ('where node') do if not defined NODEEXE set "NODEEXE=%%i"
if not defined NODEEXE (
  echo Node.js not found. Install Node.js first.
  pause
  exit /b 1
)

set "VBS=%CD%\startup-island.vbs"
set "ELECTRON=%CD%\node_modules\electron\dist\electron.exe"

> "%VBS%" echo Set ws = CreateObject("WScript.Shell")
>>"%VBS%" echo ws.Run """%NODEEXE%"" ""%CD%\server.js""", 0, False
>>"%VBS%" echo WScript.Sleep 2000
>>"%VBS%" echo ws.Run """%ELECTRON%"" ""%CD%\electron-island\main.js""", 0, False

powershell -NoProfile -Command ^
  "$startup = [Environment]::GetFolderPath('Startup');" ^
  "$shortcut = Join-Path $startup 'LAN-DROP Island.lnk';" ^
  "$ws = New-Object -ComObject WScript.Shell;" ^
  "$sc = $ws.CreateShortcut($shortcut);" ^
  "$sc.TargetPath = 'wscript.exe';" ^
  "$sc.Arguments = '\"%VBS%\"';" ^
  "$sc.WorkingDirectory = '%CD%';" ^
  "$sc.WindowStyle = 7;" ^
  "$sc.Save();"

echo.
echo   LAN//DROP island added to Windows startup.
echo   It will launch the server and the island silently at login.
echo.
pause
