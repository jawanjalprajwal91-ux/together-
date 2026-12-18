@echo off
title TOGETHER Desktop App
cd /d "%~dp0\desktop"
if not exist "node_modules" (
  echo Installing Desktop App dependencies...
  call npm.cmd install
)
if not exist "node_modules\electron\dist\electron.exe" (
  echo Downloading Electron desktop runtime...
  node node_modules\electron\install.js
)
start "" npx.cmd electron .
