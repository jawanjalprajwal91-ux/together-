@echo off
title TOGETHER Server
cd /d "%~dp0"

if not exist "server\node_modules" (
  echo Installing server dependencies...
  call npm.cmd --prefix server install
)
if not exist "client\dist\index.html" (
  echo Building frontend...
  if not exist "client\node_modules" call npm.cmd --prefix client install
  call npm.cmd --prefix client run build
)

echo.
echo ===================================================
echo   TOGETHER - Even miles apart, together on one screen
echo ===================================================
echo   Local URL : http://localhost:4000
for /f "tokens=2 delims=:" %%a in ('ipconfig ^| findstr /C:"IPv4 Address"') do (
  for /f "tokens=* delims= " %%b in ("%%a") do echo   Wi-Fi URL : http://%%b:4000
)
echo   (Press Ctrl+C in this window to stop the server)
echo ===================================================
echo.

start "" http://localhost:4000
cd /d "%~dp0server"
node src/index.js
pause
