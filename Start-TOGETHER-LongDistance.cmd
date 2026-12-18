@echo off
title TOGETHER Long-Distance Mode
cd /d "%~dp0"

where cloudflared >nul 2>&1
if errorlevel 1 (
  echo.
  echo cloudflared is not installed yet.
  echo To install it once, run:
  echo   winget install Cloudflare.cloudflared
  echo Then double-click this file again!
  echo.
  pause
  exit /b 1
)

if not exist "server\node_modules" call npm.cmd --prefix server install
if not exist "client\dist\index.html" (
  if not exist "client\node_modules" call npm.cmd --prefix client install
  call npm.cmd --prefix client run build
)

echo.
echo Starting TOGETHER server on port 4000...
start "TOGETHER Server" /min cmd /c "cd /d "%~dp0server" && node src/index.js"
timeout /t 2 /nobreak >nul

echo.
echo ===============================================================
echo   Creating your secure Long-Distance HTTPS link...
echo   Look below for the line: https://.....trycloudflare.com
echo   Paste that URL into your partner's phone / TOGETHER app!
echo ===============================================================
echo.
cloudflared tunnel --url http://localhost:4000
pause
