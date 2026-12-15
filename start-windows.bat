@echo off
setlocal EnableExtensions DisableDelayedExpansion
chcp 65001 >nul
cd /d "%~dp0"

echo ==================================================
echo   Team Media Downloader - Windows Launcher
echo ==================================================
echo.

:: --- 0. Verify ZIP was extracted before running ---
if not exist "backend\requirements.txt" (
    echo [ERROR] Please extract / unzip the downloaded folder first!
    echo Right-click TeamMediaDownloader_Share.zip ^> Extract All, then open start-windows.bat from the extracted folder.
    echo.
    pause
    exit /b 1
)

call :RefreshPath

:: --- 1. Locate a real Python 3.10+ interpreter (ignore Microsoft Store stub) ---
set "PY_EXE="
set "PY_ARG="
call :FindPython
if not defined PY_EXE (
    echo [Setup] Real Python 3.10+ not found. Attempting auto-install...
    call :InstallPython
    call :RefreshPath
    call :FindPython
)

if not defined PY_EXE (
    echo.
    echo [ERROR] Python 3.12+ is required but could not be configured automatically.
    echo Please download and install Python 3.12 from:
    echo   https://www.python.org/downloads/
    echo IMPORTANT: Tick "Add python.exe to PATH" during setup, then run start-windows.bat again.
    echo.
    pause
    exit /b 1
)

echo [OK] Using Python: "%PY_EXE%" %PY_ARG%

:: --- 1.5 Optional GitHub Releases App Update Check ---
if exist "backend\app\app_updater.py" call :CheckAppUpdate

:: --- 2. Check FFmpeg & FFprobe ---
call :CheckFFmpeg
if errorlevel 1 (
    echo [Setup] FFmpeg not found. Attempting auto-install via winget...
    where winget >nul 2>&1
    if not errorlevel 1 (
        winget install -e --id yt-dlp.FFmpeg --accept-source-agreements --accept-package-agreements
        call :RefreshPath
    )
    call :CheckFFmpeg
)

if errorlevel 1 (
    echo.
    echo [WARNING] FFmpeg / FFprobe was not detected in PATH yet.
    echo If winget just installed it, please close this window and double-click start-windows.bat again.
    echo Or install manually in Command Prompt:  winget install yt-dlp.FFmpeg
    echo.
    pause
    exit /b 1
)

:: --- 3. Create .env if missing ---
if not exist ".env" (
    if exist ".env.example" (
        echo [1/4] Creating .env from .env.example...
        copy ".env.example" ".env" >nul
    )
)

:: --- 4. Create Python venv & install dependencies ---
if not exist ".venv\Scripts\python.exe" (
    echo [2/4] Creating Python virtual environment...
    "%PY_EXE%" %PY_ARG% -m venv .venv
    if errorlevel 1 (
        echo [ERROR] Failed to create .venv using: "%PY_EXE%" %PY_ARG%
        pause
        exit /b 1
    )
)

echo [3/4] Checking Python dependencies...
".venv\Scripts\python.exe" -c "import fastapi, uvicorn, pydantic, jwt, httpx, yt_dlp, gallery_dl, dotenv" >nul 2>&1
if errorlevel 1 (
    echo [3/4] Installing required Python packages...
    ".venv\Scripts\python.exe" -m pip install --disable-pip-version-check -r backend\requirements.txt
    if errorlevel 1 (
        echo.
        echo [ERROR] Failed to install Python packages.
        echo Check your internet connection or delete the .venv folder and run start-windows.bat again.
        pause
        exit /b 1
    )
)

:: --- 5. Build frontend only if pre-built dist is missing ---
if not exist "frontend\dist\index.html" (
    echo [4/4] Building React frontend...
    where npm >nul 2>&1
    if errorlevel 1 (
        echo [ERROR] Pre-built frontend\dist is missing and Node.js/npm is not installed.
        pause
        exit /b 1
    )
    pushd frontend
    call npm install
    call npm run build
    popd
) else (
    echo [4/4] Pre-built frontend ready!
)

echo.
echo ==================================================
echo   Server starting at: http://127.0.0.1:8000
echo   Default Admin Login: admin / changeme123
echo   Keep this window open while using the app.
echo ==================================================
echo.

:: Open browser automatically after 2 seconds
start "" cmd /c "timeout /t 2 /nobreak >nul & start http://127.0.0.1:8000"

".venv\Scripts\python.exe" -m uvicorn backend.app.main:app --host 0.0.0.0 --port 8000
pause
exit /b 0

:: ==================================================
:: Subroutines
:: ==================================================

:FindPython
for %%V in (3.12 3.13 3.11 3.10) do (
    py -%%V -c "import sys, venv; sys.exit(0 if sys.version_info.major == 3 and sys.version_info.minor >= 10 else 1)" >nul 2>&1
    if not errorlevel 1 (
        set "PY_EXE=py"
        set "PY_ARG=-%%V"
        exit /b 0
    )
)
for %%D in (
    "%LOCALAPPDATA%\Programs\Python\Python312\python.exe"
    "%LOCALAPPDATA%\Programs\Python\Python313\python.exe"
    "%LOCALAPPDATA%\Programs\Python\Python311\python.exe"
    "%LOCALAPPDATA%\Programs\Python\Python310\python.exe"
    "%ProgramFiles%\Python312\python.exe"
    "%ProgramFiles%\Python313\python.exe"
    "%ProgramFiles%\Python311\python.exe"
    "%ProgramFiles%\Python310\python.exe"
) do (
    if exist "%%~D" (
        "%%~D" -c "import sys, venv; sys.exit(0 if sys.version_info.major == 3 and sys.version_info.minor >= 10 else 1)" >nul 2>&1
        if not errorlevel 1 (
            set "PY_EXE=%%~D"
            set "PY_ARG="
            exit /b 0
        )
    )
)
for /f "delims=" %%P in ('where python 2^>nul') do (
    echo "%%~P" | findstr /I "WindowsApps" >nul
    if errorlevel 1 (
        "%%~P" -c "import sys, venv; sys.exit(0 if sys.version_info.major == 3 and sys.version_info.minor >= 10 else 1)" >nul 2>&1
        if not errorlevel 1 (
            set "PY_EXE=%%~P"
            set "PY_ARG="
            exit /b 0
        )
    )
)
exit /b 1

:InstallPython
where winget >nul 2>&1
if not errorlevel 1 (
    winget install -e --id Python.Python.3.12 --scope user --accept-source-agreements --accept-package-agreements
    if errorlevel 1 (
        winget install -e --id Python.Python.3.12 --accept-source-agreements --accept-package-agreements
    )
)
call :RefreshPath
call :FindPython
if defined PY_EXE exit /b 0

echo [Setup] Downloading official Python 3.12.8 installer from python.org...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ProgressPreference='SilentlyContinue'; $exe=Join-Path $env:TEMP 'python-3.12.8-amd64.exe'; Invoke-WebRequest -Uri 'https://www.python.org/ftp/python/3.12.8/python-3.12.8-amd64.exe' -OutFile $exe; Start-Process -FilePath $exe -ArgumentList '/passive','PrependPath=1','Include_test=0' -Wait"
exit /b 0

:CheckFFmpeg
ffmpeg -version >nul 2>&1
if errorlevel 1 exit /b 1
ffprobe -version >nul 2>&1
if errorlevel 1 exit /b 1
exit /b 0

:RefreshPath
for /f "usebackq delims=" %%P in (`powershell -NoProfile -Command "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')"`) do (
    set "PATH=%~dp0bin;%LOCALAPPDATA%\Microsoft\WinGet\Links;%%P"
)
exit /b 0

:CheckAppUpdate
"%PY_EXE%" %PY_ARG% backend\app\app_updater.py --cli
if errorlevel 42 (
    echo [Updater] Update applied! Relaunching launcher...
    set "TMD_SKIP_UPDATE=1"
    start "" "%~f0"
    exit
)
exit /b 0
