@echo off
chcp 65001 >nul
title LAN//DROP PC Island
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js is not installed. Get it from https://nodejs.org
  echo.
  pause
  exit /b 1
)

echo.
echo   Starting LAN//DROP PC island...
echo   If Windows Firewall asks, allow Node.js on PRIVATE networks.
echo.

REM Start the server if it is not already running.
powershell -NoProfile -Command "if (-not (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)) { Start-Process -FilePath 'node' -ArgumentList 'server.js' -WorkingDirectory '%CD%' -WindowStyle Hidden }"

:wait
powershell -NoProfile -Command "try { $null = Invoke-WebRequest -Uri 'http://localhost:3000/api/info' -UseBasicParsing -TimeoutSec 2; exit 0 } catch { exit 1 }" >nul 2>&1
if errorlevel 1 (
  timeout /t 1 >nul
  goto wait
)

powershell -NoProfile -Command "Start-Process -FilePath 'powershell.exe' -ArgumentList '-NoProfile','-STA','-ExecutionPolicy','Bypass','-File','.\native-island.ps1' -WorkingDirectory '%CD%' -WindowStyle Hidden"

echo.
echo   PC island launched as a native WebView2 overlay.
echo   Drag a file from Explorer onto a device to send it.
timeout /t 3 >nul
