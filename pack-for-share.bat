@echo off
chcp 65001 >nul
cd /d "%~dp0"

echo ==================================================
echo   Packing Team Media Downloader for Sharing
echo ==================================================
echo.

if not exist "frontend\dist\index.html" (
    echo [1/2] Building frontend production bundle...
    pushd frontend
    call npm run build
    popd
) else (
    echo [1/2] Using latest frontend\dist bundle...
)

echo [2/2] Creating clean shareable ZIP (excluding .venv, node_modules, data, .env)...
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\pack_share.ps1"

echo.
pause
