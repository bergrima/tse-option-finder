@echo off
setlocal
cd /d "%~dp0"
title Option Finder - Stop
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\stop-windows.ps1"
if errorlevel 1 pause
