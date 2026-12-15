@echo off
setlocal
cd /d "%~dp0"
title Option Finder - Update
echo Updating Option Finder without opening the dashboard...
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\bootstrap-windows.ps1" -UpdateOnly
if errorlevel 1 (
  echo Update failed. Keep this message for troubleshooting.
  pause
  exit /b 1
)
echo Update finished. Use Start.cmd when you want to open the dashboard.
pause
exit /b 0
