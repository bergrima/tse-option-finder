@echo off
setlocal
cd /d "%~dp0"
title Option Finder
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\bootstrap-windows.ps1"
if errorlevel 1 (
  pause
  exit /b 1
)
exit /b 0
