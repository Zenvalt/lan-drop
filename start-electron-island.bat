@echo off
chcp 65001 >nul
title LAN//DROP Electron Island
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js is not installed. Get it from https://nodejs.org
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\electron\dist\electron.exe" (
  echo.
  echo   Installing Electron. This happens only once...
  call npm install
)

echo.
echo   Starting LAN//DROP Electron island...
echo.

powershell -NoProfile -Command "if (-not (Get-NetTCPConnection -LocalPort 3000 -State Listen -ErrorAction SilentlyContinue)) { Start-Process -FilePath 'node' -ArgumentList 'server.js' -WorkingDirectory '%CD%' -WindowStyle Hidden }"

:wait
powershell -NoProfile -Command "try { $null = Invoke-WebRequest -Uri 'http://localhost:3000/api/info' -UseBasicParsing -TimeoutSec 2; exit 0 } catch { exit 1 }" >nul 2>&1
if errorlevel 1 (
  timeout /t 1 >nul
  goto wait
)

start "" "node_modules\.bin\electron.cmd" electron-island\main.js

echo.
echo   Electron island launched at the top center of your screen.
timeout /t 3 >nul
