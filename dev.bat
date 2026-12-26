@echo off
setlocal EnableExtensions

cd /d "%~dp0"

echo [SoundNest] Checking prerequisites...
where npm >nul 2>nul
if errorlevel 1 (
    echo [ERROR] 'npm' was not found on PATH. Install Node.js 20+ from https://nodejs.org/
    pause
    exit /b 1
)

pushd web

if not exist "node_modules" (
    echo [SoundNest] Installing Web UI dependencies...
    call npm ci --no-audit --no-fund
    if errorlevel 1 (
        popd
        echo [ERROR] 'npm ci' failed.
        pause
        exit /b 1
    )
)

echo [SoundNest] Starting Vite dev server at http://localhost:5173 ...
echo [SoundNest] /api requests proxy to http://127.0.0.1:8765 - make sure the backend is running (start.bat or 'uv run soundnest serve')
call npm run dev
popd
