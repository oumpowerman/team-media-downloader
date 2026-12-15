from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from typing import Any, Generator

from .config import settings
from .security import hash_password


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


@contextmanager
def get_db() -> Generator[sqlite3.Connection, None, None]:
    conn = sqlite3.connect(str(settings.DB_PATH), timeout=15.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA busy_timeout = 10000;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db() -> None:
    with get_db() as conn:
        conn.execute("PRAGMA journal_mode = WAL;")
        conn.execute("PRAGMA synchronous = NORMAL;")
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username TEXT NOT NULL UNIQUE COLLATE NOCASE,
                display_name TEXT NOT NULL,
                password_hash TEXT NOT NULL,
                role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('admin', 'member')),
                is_active INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                last_login_at TEXT
            );

            CREATE TABLE IF NOT EXISTS download_history (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                job_id TEXT NOT NULL,
                user_id INTEGER NOT NULL,
                username TEXT NOT NULL,
                url TEXT NOT NULL,
                platform TEXT NOT NULL,
                title TEXT NOT NULL,
                media_type TEXT NOT NULL,
                format_label TEXT NOT NULL,
                segments_json TEXT,
                file_count INTEGER NOT NULL DEFAULT 1,
                total_size_bytes INTEGER NOT NULL DEFAULT 0,
                status TEXT NOT NULL,
                error_message TEXT,
                created_at TEXT NOT NULL,
                completed_at TEXT,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_history_user ON download_history(user_id, created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_history_user_id_desc ON download_history(user_id, id DESC);
            CREATE INDEX IF NOT EXISTS idx_history_user_plat_id ON download_history(user_id, platform, id DESC);
            CREATE INDEX IF NOT EXISTS idx_history_created ON download_history(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_history_job ON download_history(job_id);
            """
        )

        # Ensure initial admin user exists
        row = conn.execute(
            "SELECT id FROM users WHERE username = ?",
            (settings.ADMIN_USERNAME,),
        ).fetchone()
        if not row:
            conn.execute(
                """
                INSERT INTO users (username, display_name, password_hash, role, is_active, created_at)
                VALUES (?, ?, ?, 'admin', 1, ?)
                """,
                (
                    settings.ADMIN_USERNAME,
                    settings.ADMIN_DISPLAY_NAME,
                    hash_password(settings.ADMIN_PASSWORD),
                    utc_now_iso(),
                ),
            )


def get_user_by_id(user_id: int) -> dict[str, Any] | None:
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, username, display_name, role, is_active, created_at, last_login_at FROM users WHERE id = ?",
            (user_id,),
        ).fetchone()
        return dict(row) if row else None


def get_user_by_username(username: str) -> dict[str, Any] | None:
    with get_db() as conn:
        row = conn.execute(
            "SELECT id, username, display_name, password_hash, role, is_active, created_at, last_login_at FROM users WHERE username = ?",
            (username.strip(),),
        ).fetchone()
        return dict(row) if row else None


def record_download_start(
    job_id: str,
    user_id: int,
    username: str,
    url: str,
    platform: str,
    title: str,
    media_type: str,
    format_label: str,
    segments_json: str | None = None,
) -> None:
    with get_db() as conn:
        conn.execute(
            """
            INSERT INTO download_history (
                job_id, user_id, username, url, platform, title, media_type,
                format_label, segments_json, status, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'queued', ?)
            """,
            (
                job_id,
                user_id,
                username,
                url,
                platform,
                title or url,
                media_type,
                format_label,
                segments_json,
                utc_now_iso(),
            ),
        )


def update_download_history(
    job_id: str,
    status: str,
    title: str | None = None,
    file_count: int | None = None,
    total_size_bytes: int | None = None,
    error_message: str | None = None,
) -> None:
    completed_at = utc_now_iso() if status in ("completed", "failed", "cancelled") else None
    with get_db() as conn:
        fields = ["status = ?"]
        values: list[Any] = [status]
        if title is not None:
            fields.append("title = ?")
            values.append(title)
        if file_count is not None:
            fields.append("file_count = ?")
            values.append(file_count)
        if total_size_bytes is not None:
            fields.append("total_size_bytes = ?")
            values.append(total_size_bytes)
        if error_message is not None:
            fields.append("error_message = ?")
            values.append(error_message[:500])
        if completed_at is not None:
            fields.append("completed_at = ?")
            values.append(completed_at)
        values.append(job_id)
        conn.execute(
            f"UPDATE download_history SET {', '.join(fields)} WHERE job_id = ?",
            values,
        )


def recover_stale_history_jobs() -> int:
    """Mark any leftover queued/running rows from an abrupt shutdown as cancelled."""
    with get_db() as conn:
        cur = conn.execute(
            """
            UPDATE download_history
            SET status = 'cancelled',
                error_message = COALESCE(error_message, 'Interrupted by server restart'),
                completed_at = COALESCE(completed_at, ?)
            WHERE status IN ('queued', 'running')
            """,
            (utc_now_iso(),),
        )
        return cur.rowcount


def find_previous_downloads_for_url(url: str, limit: int = 3) -> dict[str, Any]:
    """Check if team members have already completed downloads for this exact URL."""
    cleaned = url.strip()
    with get_db() as conn:
        total = conn.execute(
            "SELECT COUNT(*) FROM download_history WHERE url = ? AND status = 'completed'",
            (cleaned,),
        ).fetchone()[0]
        if total == 0:
            return {"count": 0, "recent": []}
        rows = conn.execute(
            """
            SELECT username, title, format_label, segments_json, created_at
            FROM download_history
            WHERE url = ? AND status = 'completed'
            ORDER BY id DESC
            LIMIT ?
            """,
            (cleaned, limit),
        ).fetchall()
    return {
        "count": int(total),
        "recent": [dict(r) for r in rows],
    }
