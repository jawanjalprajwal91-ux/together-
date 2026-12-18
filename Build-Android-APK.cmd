@echo off
title TOGETHER Android APK Builder
set "JAVA_HOME=C:\Program Files\Java\jdk-21"
set "ANDROID_HOME=%LOCALAPPDATA%\Android\Sdk"
set "ANDROID_SDK_ROOT=%LOCALAPPDATA%\Android\Sdk"

set /p "VITE_DEFAULT_SERVER_URL=Enter your permanent Render/Cloud Server URL (or press Enter to keep blank): "

cd /d "%~dp0client"
call npm.cmd run build
if errorlevel 1 exit /b 1

call npx.cmd cap sync android
if errorlevel 1 exit /b 1

cd /d "%~dp0client\android"
call gradlew.bat assembleDebug --no-daemon
if errorlevel 1 exit /b 1

copy /Y "app\build\outputs\apk\debug\app-debug.apk" "%~dp0TOGETHER-Android.apk" >nul
echo.
echo APK built and copied to: %~dp0TOGETHER-Android.apk
pause
