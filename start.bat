@echo off
setlocal
chcp 65001 >nul
title LAN//DROP
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js is not installed.
  echo   Get it from https://nodejs.org and run this again.
  echo.
  pause
  exit /b 1
)

echo.
echo   Starting LAN//DROP...
echo   If Windows Firewall asks, allow Node.js on PRIVATE networks.
echo.

node server.js

echo.
echo   Server stopped. Press any key to close.
pause >nul
