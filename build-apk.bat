@echo off
setlocal
cd /d "%~dp0"

set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
set "ANDROID_SDK_ROOT=%ANDROID_HOME%"
set "JAVA_HOME=C:\Program Files\Eclipse Adoptium\jdk-17.0.21.9-hotspot"

echo.
echo   Building LAN//DROP mobile APK...
echo.

call android\gradlew.bat -p android assembleDebug
if errorlevel 1 (
  echo.
  echo   Build failed.
  pause
  exit /b 1
)

copy /Y "android\app\build\outputs\apk\debug\app-debug.apk" "%USERPROFILE%\Downloads\LAN-DROP-mobile.apk" >nul

echo.
echo   APK ready:
echo   %USERPROFILE%\Downloads\LAN-DROP-mobile.apk
echo.
pause
