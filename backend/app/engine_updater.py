from __future__ import annotations

import importlib
import importlib.metadata
import platform
import subprocess
import sys
import threading
from typing import Any

import yt_dlp

from .config import settings
from .hw_accel import get_active_video_encoder_label

_UPDATE_LOCK = threading.Lock()


def _pkg_version(dist_name: str) -> str:
    importlib.invalidate_caches()
    try:
        return importlib.metadata.version(dist_name)
    except importlib.metadata.PackageNotFoundError:
        return "not-installed"
    except Exception:
        return "unknown"


def _ffmpeg_version_line() -> str:
    try:
        proc = subprocess.run(
            ["ffmpeg", "-version"],
            capture_output=True,
            text=True,
            timeout=5,
            encoding="utf-8",
            errors="replace",
        )
        if proc.returncode == 0 and proc.stdout:
            first = proc.stdout.splitlines()[0].strip()
            return first.replace("ffmpeg version ", "")[:80]
    except Exception:
        pass
    return "unavailable"


def get_engine_status() -> dict[str, Any]:
    ytdlp_disk = _pkg_version("yt-dlp")
    ytdlp_loaded = getattr(getattr(yt_dlp, "version", None), "__version__", ytdlp_disk)
    gallery_disk = _pkg_version("gallery-dl")
    return {
        "yt_dlp": {
            "version": ytdlp_disk,
            "loaded_version": ytdlp_loaded,
            "restart_needed": ytdlp_disk != ytdlp_loaded and ytdlp_disk != "not-installed",
        },
        "gallery_dl": {
            "version": gallery_disk,
        },
        "ffmpeg": {
            "version": _ffmpeg_version_line(),
            "hw_encoder": get_active_video_encoder_label(),
        },
        "runtime": {
            "python": platform.python_version(),
            "os": f"{platform.system()} {platform.release()}".strip(),
            "max_concurrent_jobs": settings.MAX_CONCURRENT_JOBS,
            "max_ffmpeg_concurrency": settings.MAX_FFMPEG_CONCURRENCY,
        },
        "updating": _UPDATE_LOCK.locked(),
    }


def update_media_engines() -> dict[str, Any]:
    """Upgrade yt-dlp and gallery-dl inside the active Python environment (.venv)."""
    if not _UPDATE_LOCK.acquire(blocking=False):
        raise RuntimeError("Engine update is already running. Please wait a moment.")

    try:
        before_ytdlp = _pkg_version("yt-dlp")
        before_gallery = _pkg_version("gallery-dl")

        cmd = [
            sys.executable,
            "-m",
            "pip",
            "install",
            "--upgrade",
            "--disable-pip-version-check",
            "yt-dlp",
            "gallery-dl",
        ]
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=180,
            encoding="utf-8",
            errors="replace",
        )
        if proc.returncode != 0:
            err_tail = (proc.stderr or proc.stdout or "").strip()[-320:]
            raise RuntimeError(f"pip upgrade failed: {err_tail or f'exit code {proc.returncode}'}")

        after_ytdlp = _pkg_version("yt-dlp")
        after_gallery = _pkg_version("gallery-dl")
        ytdlp_loaded = getattr(getattr(yt_dlp, "version", None), "__version__", before_ytdlp)

        raw_lines = [ln.strip() for ln in (proc.stdout or "").splitlines() if ln.strip()]
        pip_tail = "\n".join(raw_lines[-6:])

        return {
            "ok": True,
            "before": {
                "yt_dlp": before_ytdlp,
                "gallery_dl": before_gallery,
            },
            "after": {
                "yt_dlp": after_ytdlp,
                "gallery_dl": after_gallery,
            },
            "changed_ytdlp": after_ytdlp != before_ytdlp,
            "changed_gallery_dl": after_gallery != before_gallery,
            "restart_recommended": after_ytdlp != ytdlp_loaded,
            "pip_summary": pip_tail,
            "status": get_engine_status(),
        }
    finally:
        _UPDATE_LOCK.release()
