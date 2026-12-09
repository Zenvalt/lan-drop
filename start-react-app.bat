@echo off
setlocal
cd /d "%~dp0"

echo.
echo   LAN//DROP DESKTOP  //  React + Electron
echo   ----------------------------------------
echo   Building the app...
call npm.cmd run react:build
if errorlevel 1 goto :failed

echo   Starting the desktop app...
call "%~dp0node_modules\.bin\electron.cmd" "%~dp0react-app\electron\main.cjs"
exit /b 0

:failed
echo.
echo   Build failed. Install Node.js 20.19+ and run: npm install
pause
exit /b 1
