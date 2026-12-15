#!/usr/bin/env bash
set -u

cd "$(dirname "$0")" || exit 1

echo "=================================================="
echo "  Team Media Downloader - macOS Launcher"
echo "=================================================="
echo ""

# Ensure Homebrew & local bin paths are available when launched via Finder
export PATH="$(pwd)/bin:/opt/homebrew/bin:/usr/local/bin:$PATH"
if [ -x /opt/homebrew/bin/brew ]; then
  eval "$(/opt/homebrew/bin/brew shellenv)"
elif [ -x /usr/local/bin/brew ]; then
  eval "$(/usr/local/bin/brew shellenv)"
fi

# --- 1. Check Homebrew (if Python or FFmpeg is missing) ---
need_brew=0
command -v python3 >/dev/null 2>&1 || need_brew=1
command -v ffmpeg >/dev/null 2>&1 || need_brew=1
command -v ffprobe >/dev/null 2>&1 || need_brew=1

if [ "$need_brew" -eq 1 ] && ! command -v brew >/dev/null 2>&1; then
  echo "[Setup] Homebrew is not installed (needed to auto-install Python / FFmpeg)."
  read -r -p "Install Homebrew now? [Y/n]: " reply
  case "${reply:-Y}" in
    [nN]*)
      echo "Please install Python 3.12+ and FFmpeg manually, then run start-mac.command again."
      read -r -p "Press Enter to close..." _
      exit 1
      ;;
    *)
      /bin/bash -c "$(curl -fsSL https://raw.githubusercontent.com/Homebrew/install/HEAD/install.sh)"
      if [ -x /opt/homebrew/bin/brew ]; then
        eval "$(/opt/homebrew/bin/brew shellenv)"
      elif [ -x /usr/local/bin/brew ]; then
        eval "$(/usr/local/bin/brew shellenv)"
      fi
      ;;
  esac
fi

# --- 2. Check Python 3 ---
if ! command -v python3 >/dev/null 2>&1; then
  echo "[Setup] Installing Python via Homebrew..."
  brew install python
fi
if ! command -v python3 >/dev/null 2>&1; then
  echo "[ERROR] python3 was not found. Please install Python 3.12+ and try again."
  read -r -p "Press Enter to close..." _
  exit 1
fi

# --- 2.5 Optional GitHub Releases App Update Check ---
if [ -f "backend/app/app_updater.py" ]; then
  python3 backend/app/app_updater.py --cli
  if [ "$?" -eq 42 ]; then
    echo "[Updater] Relaunching updated Team Media Downloader..."
    exec env TMD_SKIP_UPDATE=1 bash "$0"
  fi
fi

# --- 3. Check FFmpeg & FFprobe ---
if ! command -v ffmpeg >/dev/null 2>&1 || ! command -v ffprobe >/dev/null 2>&1; then
  echo "[Setup] Installing FFmpeg via Homebrew..."
  brew install ffmpeg
fi
if ! command -v ffmpeg >/dev/null 2>&1 || ! command -v ffprobe >/dev/null 2>&1; then
  echo "[ERROR] FFmpeg / FFprobe was not found. Please run: brew install ffmpeg"
  read -r -p "Press Enter to close..." _
  exit 1
fi

# --- 4. Create .env if missing ---
if [ ! -f ".env" ] && [ -f ".env.example" ]; then
  echo "[1/4] Creating .env from .env.example..."
  cp ".env.example" ".env"
fi

# --- 5. Create Python venv & install dependencies ---
if [ ! -x ".venv/bin/python" ]; then
  echo "[2/4] Creating Python virtual environment (first-time setup)..."
  python3 -m venv .venv || {
    echo "[ERROR] Failed to create .venv"
    read -r -p "Press Enter to close..." _
    exit 1
  }
fi

echo "[3/4] Checking Python dependencies..."
".venv/bin/pip" install -q -r backend/requirements.txt || {
  echo "[ERROR] Failed to install Python packages. Check your internet connection."
  read -r -p "Press Enter to close..." _
  exit 1
}

# --- 6. Build frontend only if pre-built dist is missing ---
if [ ! -f "frontend/dist/index.html" ]; then
  echo "[4/4] Building React frontend..."
  if ! command -v npm >/dev/null 2>&1; then
    echo "[ERROR] Pre-built frontend/dist is missing and Node.js/npm is not installed."
    read -r -p "Press Enter to close..." _
    exit 1
  fi
  (cd frontend && npm install && npm run build)
else
  echo "[4/4] Pre-built frontend ready!"
fi

echo ""
echo "=================================================="
echo "  Server starting at: http://127.0.0.1:8000"
echo "  Default Admin Login: admin / changeme123"
echo "  (Keep this Terminal window open while using the app)"
echo "=================================================="
echo ""

# Open default browser automatically after 2 seconds
(sleep 2 && open "http://127.0.0.1:8000") &

".venv/bin/python" -m uvicorn backend.app.main:app --host 0.0.0.0 --port 8000
read -r -p "Server stopped. Press Enter to close..." _
