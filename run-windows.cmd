@echo off
setlocal
cd /d "%~dp0"
title Option Finder

where node >nul 2>nul
if errorlevel 1 (
  if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin\node.exe" (
    set "PATH=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin;%PATH%"
  ) else (
    echo Node.js was not found.
    echo Install Node.js 22 or newer from https://nodejs.org then run this file again.
    pause
    exit /b 1
  )
)

set "PNPM_COMMAND=pnpm"
where pnpm >nul 2>nul
if errorlevel 1 (
  if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\bin\fallback\pnpm.cmd" (
    set "PNPM_COMMAND=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\bin\fallback\pnpm.cmd"
  ) else (
    where corepack >nul 2>nul
    if errorlevel 1 (
      echo pnpm was not found. Run: npm install -g pnpm
      pause
      exit /b 1
    )
    corepack enable
  )
)

set "PYTHON_COMMAND=python"
where python >nul 2>nul
if errorlevel 1 (
  if exist "%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe" (
    set "PYTHON_COMMAND=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe"
  ) else (
    echo Python was not found.
    echo Install Python 3.12 or newer, then run this file again.
    pause
    exit /b 1
  )
)

if not exist "backend\.venv\Scripts\python.exe" call "%PYTHON_COMMAND%" -m venv "backend\.venv"
"backend\.venv\Scripts\python.exe" -c "import fastapi, uvicorn" >nul 2>nul
if errorlevel 1 call "backend\.venv\Scripts\python.exe" -m pip install -r "backend\requirements.txt"
start "Option Finder Financial Service" /b "backend\.venv\Scripts\python.exe" -m uvicorn financial_service.main:app --app-dir backend --host 127.0.0.1 --port 8000

if not exist "node_modules" call "%PNPM_COMMAND%" install
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 3; Start-Process 'http://localhost:3000'"
if exist "node_modules\.bin\vinext.cmd" (
  call "node_modules\.bin\vinext.cmd" dev
) else (
  call "%PNPM_COMMAND%" dev
)
