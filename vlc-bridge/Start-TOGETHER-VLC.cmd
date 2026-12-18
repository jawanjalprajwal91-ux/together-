@echo off
cd /d "%~dp0"
if not exist "node_modules" (
  echo Installing VLC Sync Bridge dependencies...
  call npm.cmd install
)
node src\index.js %*
pause
