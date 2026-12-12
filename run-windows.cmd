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
node "scripts\windows-launch-preflight.mjs" backend
if errorlevel 11 goto restart_backend
if errorlevel 10 goto backend_ready
if errorlevel 1 (
  echo Could not check the financial service.
  pause
  exit /b 1
)
:start_backend
start "Option Finder Financial Service" /b "backend\.venv\Scripts\python.exe" -m uvicorn financial_service.main:app --app-dir backend --host 127.0.0.1 --port 8000 --reload --reload-dir backend
goto backend_ready

:restart_backend
powershell -NoProfile -Command "$listener = Get-NetTCPConnection -LocalAddress 127.0.0.1 -LocalPort 8000 -State Listen -ErrorAction SilentlyContinue; if ($listener) { Stop-Process -Id $listener.OwningProcess -Force }"
timeout /t 2 /nobreak >nul
goto start_backend

:backend_ready

node "scripts\windows-launch-preflight.mjs"
if errorlevel 10 (
  start "" "http://localhost:3000"
  exit /b 0
)
if errorlevel 1 (
  echo Could not check whether Option Finder is already running.
  pause
  exit /b 1
)

if not exist "node_modules" call "%PNPM_COMMAND%" install
start "" /b powershell -NoProfile -WindowStyle Hidden -Command "for ($i = 0; $i -lt 30; $i++) { try { $client = New-Object System.Net.Sockets.TcpClient; $client.Connect('localhost', 3000); $client.Close(); Start-Process 'http://localhost:3000'; break } catch { Start-Sleep -Seconds 1 } }"
if exist "node_modules\.bin\vinext.cmd" (
  call "node_modules\.bin\vinext.cmd" dev
) else (
  call "%PNPM_COMMAND%" dev
)
if errorlevel 1 (
  echo Option Finder did not start. Keep this window open and review the error above.
  pause
  exit /b 1
)
