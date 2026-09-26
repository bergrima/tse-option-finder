@echo off
setlocal
cd /d "%~dp0"
title Option Finder

where node >nul 2>nul
if errorlevel 1 (
  set "CODEX_NODE=%USERPROFILE%\.cache\codex-runtimes\codex-primary-runtime\dependencies\node\bin"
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

if not exist "node_modules" call "%PNPM_COMMAND%" install
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "Start-Sleep -Seconds 3; Start-Process 'http://localhost:3000'"
if exist "node_modules\.bin\vinext.cmd" (
  call "node_modules\.bin\vinext.cmd" dev
) else (
  call "%PNPM_COMMAND%" dev
)
