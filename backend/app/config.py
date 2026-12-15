from __future__ import annotations

import os
from pathlib import Path
from dotenv import load_dotenv

BASE_DIR = Path(__file__).resolve().parent.parent.parent
load_dotenv(BASE_DIR / ".env")

_local_bin = BASE_DIR / "bin"
if _local_bin.is_dir():
    os.environ["PATH"] = f"{_local_bin}{os.pathsep}{os.environ.get('PATH', '')}"


def _get_bool(key: str, default: bool) -> bool:
    val = os.getenv(key)
    if val is None:
        return default
    return val.strip().lower() in ("1", "true", "yes", "on")


def _get_int(key: str, default: int) -> int:
    val = os.getenv(key)
    if val is None or not val.strip():
        return default
    try:
        return int(val.strip())
    except ValueError:
        return default


def _get_float(key: str, default: float) -> float:
    val = os.getenv(key)
    if val is None or not val.strip():
        return default
    try:
        return float(val.strip())
    except ValueError:
        return default


class Settings:
    APP_NAME: str = os.getenv("APP_NAME", "Team Media Downloader")
    HOST: str = os.getenv("HOST", "0.0.0.0")
    PORT: int = _get_int("PORT", 8000)

    JWT_SECRET: str = os.getenv("JWT_SECRET", "dev-secret-change-in-production-2026")
    JWT_EXPIRE_DAYS: int = _get_int("JWT_EXPIRE_DAYS", 30)
    COOKIE_SECURE: bool = _get_bool("COOKIE_SECURE", False)
    AUTH_COOKIE_NAME: str = "tmd_session"

    ADMIN_USERNAME: str = os.getenv("ADMIN_USERNAME", "admin")
    ADMIN_PASSWORD: str = os.getenv("ADMIN_PASSWORD", "changeme123")
    ADMIN_DISPLAY_NAME: str = os.getenv("ADMIN_DISPLAY_NAME", "Admin")

    MAX_CONCURRENT_JOBS: int = max(1, _get_int("MAX_CONCURRENT_JOBS", 10))
    # 0 = auto-tune based on CPU cores (3 for 8+ cores, 2 otherwise)
    MAX_PARALLEL_SEGMENTS: int = (
        _get_int("MAX_PARALLEL_SEGMENTS", 0)
        if _get_int("MAX_PARALLEL_SEGMENTS", 0) > 0
        else (3 if (os.cpu_count() or 4) >= 8 else 2)
    )
    # Global concurrent FFmpeg encode cap (0 = auto: 3..6 based on CPU cores)
    MAX_FFMPEG_CONCURRENCY: int = (
        _get_int("MAX_FFMPEG_CONCURRENCY", 0)
        if _get_int("MAX_FFMPEG_CONCURRENCY", 0) > 0
        else min(6, max(3, (os.cpu_count() or 4) // 2))
    )
    MAX_QUEUE_SIZE: int = max(10, _get_int("MAX_QUEUE_SIZE", 500))
    TEMP_TTL_MINUTES: int = max(5, _get_int("TEMP_TTL_MINUTES", 15))
    MAX_TEMP_GB: float = max(1.0, _get_float("MAX_TEMP_GB", 20.0))
    MAX_VIDEO_DURATION_SECONDS: int = max(60, _get_int("MAX_VIDEO_DURATION_SECONDS", 14400))
    MAX_SEGMENTS_PER_JOB: int = max(1, _get_int("MAX_SEGMENTS_PER_JOB", 15))

    INSPECT_RATE_LIMIT_PER_MIN: int = max(5, _get_int("INSPECT_RATE_LIMIT_PER_MIN", 100))
    JOB_RATE_LIMIT_PER_MIN: int = max(5, _get_int("JOB_RATE_LIMIT_PER_MIN", 100))

    PROXY_URL: str = os.getenv("PROXY_URL", "").strip()
    HW_ACCEL: str = os.getenv("HW_ACCEL", "auto").strip().lower() or "auto"

    def __init__(self) -> None:
        raw_temp = os.getenv("TEMP_DIR", "./data/temp")
        raw_db = os.getenv("DB_PATH", "./data/app.db")
        raw_cookies = os.getenv("COOKIES_FILE", "").strip()
        self.TEMP_DIR: Path = (
            Path(raw_temp) if Path(raw_temp).is_absolute() else (BASE_DIR / raw_temp)
        ).resolve()
        self.DB_PATH: Path = (
            Path(raw_db) if Path(raw_db).is_absolute() else (BASE_DIR / raw_db)
        ).resolve()
        self.COOKIES_FILE: str = (
            str((Path(raw_cookies) if Path(raw_cookies).is_absolute() else (BASE_DIR / raw_cookies)).resolve())
            if raw_cookies
            else ""
        )
        self.FRONTEND_DIST_DIR: Path = (BASE_DIR / "frontend" / "dist").resolve()

        self.TEMP_DIR.mkdir(parents=True, exist_ok=True)
        self.DB_PATH.parent.mkdir(parents=True, exist_ok=True)


settings = Settings()
