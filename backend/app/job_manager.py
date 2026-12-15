from __future__ import annotations

import asyncio
import json
import shutil
import threading
import time
import uuid
from collections import deque
from dataclasses import dataclass, field
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any

from .config import settings
from .database import (
    record_download_start,
    recover_stale_history_jobs,
    update_download_history,
)
from .media_engine import (
    OutputFile,
    detect_platform,
    download_images_job,
    download_smart_batch_job,
    download_video_job,
)


def _utc_iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).isoformat()


@dataclass
class JobRecord:
    job_id: str
    user_id: int
    username: str
    url: str
    platform: str
    title: str
    media_type: str
    format_id: str
    format_label: str
    segment_mode: str = "separate"
    custom_filename: str = ""
    segment_labels: list[str] = field(default_factory=list)
    segments: list[tuple[float, float]] = field(default_factory=list)
    image_items: list[dict[str, Any]] = field(default_factory=list)
    status: str = "queued"  # queued, running, completed, failed, cancelled
    progress: float = 0.0
    status_text: str = "Waiting in queue..."
    error: str | None = None
    files: list[OutputFile] = field(default_factory=list)
    job_dir: Path = field(default_factory=lambda: settings.TEMP_DIR)
    created_at: datetime = field(default_factory=lambda: datetime.now(timezone.utc))
    completed_at: datetime | None = None
    expires_at: datetime | None = None
    cancel_flag: threading.Event = field(default_factory=threading.Event)

    def to_dict(self) -> dict[str, Any]:
        return {
            "job_id": self.job_id,
            "user_id": self.user_id,
            "username": self.username,
            "url": self.url,
            "platform": self.platform,
            "title": self.title,
            "media_type": self.media_type,
            "format_id": self.format_id,
            "format_label": self.format_label,
            "segment_mode": self.segment_mode,
            "segments": [{"start": s, "end": e} for s, e in self.segments],
            "status": self.status,
            "progress": round(self.progress, 1),
            "status_text": self.status_text,
            "error": self.error,
            "files": [
                {
                    "name": f.name,
                    "size_bytes": f.size_bytes,
                    "mime_type": f.mime_type,
                    "is_zip": f.is_zip,
                    "download_url": f"/api/jobs/{self.job_id}/files/{f.name}",
                }
                for f in self.files
            ],
            "created_at": _utc_iso(self.created_at),
            "completed_at": _utc_iso(self.completed_at) if self.completed_at else None,
            "expires_at": _utc_iso(self.expires_at) if self.expires_at else None,
        }


class JobManager:
    def __init__(self) -> None:
        self._jobs: dict[str, JobRecord] = {}
        self._queue: asyncio.Queue[str] = asyncio.Queue()
        self._workers: list[asyncio.Task[Any]] = []
        self._cleanup_task: asyncio.Task[Any] | None = None
        self._platform_warnings: dict[str, deque[tuple[float, str]]] = {
            p: deque(maxlen=20) for p in ("tiktok", "youtube", "facebook", "instagram", "twitter", "other")
        }

    def start(self) -> None:
        if self._workers:
            return
        # Startup recovery: mark stale queued/running DB rows & remove orphaned temp folders
        try:
            recover_stale_history_jobs()
        except Exception:
            pass
        if settings.TEMP_DIR.exists():
            for child in settings.TEMP_DIR.iterdir():
                if child.is_dir():
                    shutil.rmtree(child, ignore_errors=True)
        for i in range(settings.MAX_CONCURRENT_JOBS):
            self._workers.append(asyncio.create_task(self._worker_loop(i)))
        self._cleanup_task = asyncio.create_task(self._cleanup_loop())

    async def stop(self) -> None:
        for task in self._workers:
            task.cancel()
        if self._cleanup_task:
            self._cleanup_task.cancel()
        self._workers.clear()
        self._cleanup_task = None

    def record_platform_error(self, platform: str, error_msg: str) -> None:
        lower = error_msg.lower()
        key = platform if platform in self._platform_warnings else "other"
        if any(
            token in lower
            for token in (
                "429",
                "too many requests",
                "rate limit",
                "sign in to confirm",
                "not a bot",
                "http error 403",
                "login required",
                "blocked",
            )
        ):
            self._platform_warnings[key].append((time.time(), error_msg[:140]))

    def get_platform_health(self) -> dict[str, dict[str, Any]]:
        now = time.time()
        window = 1800  # 30 minutes
        result: dict[str, dict[str, Any]] = {}
        for platform in ("tiktok", "youtube", "facebook", "instagram", "twitter"):
            bucket = self._platform_warnings[platform]
            recent = [item for item in bucket if now - item[0] <= window]
            if len(recent) >= 3:
                state = "degraded"
            elif len(recent) >= 1:
                state = "warning"
            else:
                state = "healthy"
            result[platform] = {
                "status": state,
                "recent_issues": len(recent),
                "last_message": recent[-1][1] if recent else None,
            }
        return result

    def _dir_size_bytes(self, path: Path) -> int:
        total = 0
        if not path.exists():
            return 0
        for p in path.rglob("*"):
            if p.is_file():
                try:
                    total += p.stat().st_size
                except OSError:
                    pass
        return total

    def get_capacity_status(self) -> dict[str, Any]:
        active = sum(1 for j in self._jobs.values() if j.status == "running")
        queued = sum(1 for j in self._jobs.values() if j.status == "queued")
        completed_ready = sum(1 for j in self._jobs.values() if j.status == "completed")

        usage = shutil.disk_usage(settings.TEMP_DIR)
        disk_free_gb = usage.free / (1024**3)
        disk_total_gb = usage.total / (1024**3)
        temp_used_bytes = self._dir_size_bytes(settings.TEMP_DIR)
        temp_used_gb = temp_used_bytes / (1024**3)

        # Effective available quota = min(configured MAX_TEMP_GB - used, real disk free)
        effective_remaining_gb = max(0.0, min(settings.MAX_TEMP_GB - temp_used_gb, disk_free_gb))
        effective_budget_gb = min(settings.MAX_TEMP_GB, disk_free_gb + temp_used_gb)

        return {
            "active_jobs": active,
            "queued_jobs": queued,
            "completed_ready": completed_ready,
            "max_concurrent_jobs": settings.MAX_CONCURRENT_JOBS,
            "max_queue_size": settings.MAX_QUEUE_SIZE,
            "available_slots": max(0, settings.MAX_CONCURRENT_JOBS - active),
            "disk_free_gb": round(disk_free_gb, 2),
            "disk_total_gb": round(disk_total_gb, 2),
            "temp_used_mb": round(temp_used_bytes / (1024**2), 1),
            "quota_remaining_gb": round(effective_remaining_gb, 2),
            "quota_budget_gb": round(effective_budget_gb, 2),
            "temp_ttl_minutes": settings.TEMP_TTL_MINUTES,
            "platform_health": self.get_platform_health(),
        }

    def enqueue_job(
        self,
        user: dict[str, Any],
        url: str,
        title: str,
        media_type: str,
        format_id: str,
        format_label: str,
        segments: list[tuple[float, float]],
        image_items: list[dict[str, Any]],
        segment_mode: str = "separate",
        custom_filename: str = "",
        segment_labels: list[str] | None = None,
    ) -> JobRecord:
        pending_count = sum(1 for j in self._jobs.values() if j.status in ("queued", "running"))
        if pending_count >= settings.MAX_QUEUE_SIZE:
            raise RuntimeError("Server download queue is full. Please wait a moment and try again.")

        cap = self.get_capacity_status()
        if cap["quota_remaining_gb"] < 0.25:
            raise RuntimeError("Server temporary storage is almost full. Waiting for auto-cleanup.")

        job_id = uuid.uuid4().hex[:12]
        platform = detect_platform(url)
        job_dir = settings.TEMP_DIR / job_id
        job_dir.mkdir(parents=True, exist_ok=True)

        record = JobRecord(
            job_id=job_id,
            user_id=user["id"],
            username=user["username"],
            url=url,
            platform=platform,
            title=(title or url) if media_type == "auto" else (custom_filename.strip() or title or url),
            media_type=media_type,
            format_id=format_id,
            format_label=format_label,
            segment_mode=segment_mode,
            custom_filename=custom_filename.strip(),
            segment_labels=segment_labels or [],
            segments=segments,
            image_items=image_items,
            job_dir=job_dir,
        )
        self._jobs[job_id] = record

        record_download_start(
            job_id=job_id,
            user_id=user["id"],
            username=user["username"],
            url=url,
            platform=platform,
            title=record.title,
            media_type=media_type,
            format_label=format_label,
            segments_json=json.dumps([{"start": s, "end": e} for s, e in segments]) if segments else None,
        )

        self._queue.put_nowait(job_id)
        return record

    def list_jobs_for_user(self, user: dict[str, Any]) -> list[dict[str, Any]]:
        items = [
            j
            for j in self._jobs.values()
            if j.user_id == user["id"]
        ]
        items.sort(key=lambda j: j.created_at, reverse=True)
        return [j.to_dict() for j in items[:40]]

    def get_job(self, job_id: str, user: dict[str, Any]) -> JobRecord | None:
        job = self._jobs.get(job_id)
        if not job:
            return None
        if job.user_id != user["id"] and user["role"] != "admin":
            return None
        return job

    def cancel_or_remove_job(self, job_id: str, user: dict[str, Any]) -> bool:
        job = self.get_job(job_id, user)
        if not job:
            return False
        if job.status in ("queued", "running"):
            job.cancel_flag.set()
            job.status = "cancelled"
            job.status_text = "Cancelled"
            job.completed_at = datetime.now(timezone.utc)
            update_download_history(job_id, status="cancelled")
            return True
        # Already finished: remove from memory & disk
        self._delete_job_files(job)
        self._jobs.pop(job_id, None)
        return True

    def clear_finished_for_user(self, user: dict[str, Any]) -> int:
        to_remove = [
            jid
            for jid, j in self._jobs.items()
            if j.user_id == user["id"] and j.status in ("completed", "failed", "cancelled")
        ]
        for jid in to_remove:
            job = self._jobs.pop(jid, None)
            if job:
                self._delete_job_files(job)
        return len(to_remove)

    def _delete_job_files(self, job: JobRecord) -> None:
        if job.job_dir.exists() and job.job_dir != settings.TEMP_DIR:
            shutil.rmtree(job.job_dir, ignore_errors=True)

    async def _worker_loop(self, worker_idx: int) -> None:
        while True:
            job_id = await self._queue.get()
            try:
                job = self._jobs.get(job_id)
                if not job or job.cancel_flag.is_set():
                    continue
                await self._execute_job(job)
            except asyncio.CancelledError:
                break
            except Exception:
                pass
            finally:
                self._queue.task_done()

    async def _execute_job(self, job: JobRecord) -> None:
        job.status = "running"
        job.progress = 2.0
        job.status_text = "Starting..."
        update_download_history(job.job_id, status="running")

        def _progress(pct: float, text: str) -> None:
            job.progress = max(0.0, min(100.0, pct))
            job.status_text = text

        def _is_cancelled() -> bool:
            return job.cancel_flag.is_set()

        try:
            if job.media_type == "auto":
                final_title, resolved_type, output_files = await asyncio.to_thread(
                    download_smart_batch_job,
                    job.url,
                    job.format_id,
                    job.job_dir,
                    _progress,
                    _is_cancelled,
                    job.custom_filename,
                )
                job.media_type = resolved_type
            elif job.media_type == "images" or (job.image_items and job.format_id == "images"):
                final_title, output_files = await asyncio.to_thread(
                    download_images_job,
                    job.custom_filename or job.title,
                    job.image_items,
                    job.job_dir,
                    _progress,
                    _is_cancelled,
                )
            else:
                final_title, output_files = await asyncio.to_thread(
                    download_video_job,
                    job.url,
                    job.title,
                    job.format_id,
                    job.segments,
                    job.job_dir,
                    _progress,
                    _is_cancelled,
                    job.segment_mode,
                    job.custom_filename,
                    job.segment_labels,
                )

            if job.cancel_flag.is_set():
                self._delete_job_files(job)
                job.status = "cancelled"
                job.status_text = "Cancelled"
                job.completed_at = datetime.now(timezone.utc)
                update_download_history(job.job_id, status="cancelled")
                return

            now = datetime.now(timezone.utc)
            job.title = final_title
            job.files = output_files
            job.status = "completed"
            job.progress = 100.0
            job.status_text = "Ready to download"
            job.completed_at = now
            job.expires_at = now + timedelta(minutes=settings.TEMP_TTL_MINUTES)

            non_zip = [f for f in output_files if not f.is_zip]
            total_size = sum(f.size_bytes for f in non_zip)
            update_download_history(
                job.job_id,
                status="completed",
                title=final_title,
                file_count=len(non_zip),
                total_size_bytes=total_size,
            )
        except InterruptedError:
            self._delete_job_files(job)
            job.status = "cancelled"
            job.status_text = "Cancelled"
            job.completed_at = datetime.now(timezone.utc)
            update_download_history(job.job_id, status="cancelled")
        except Exception as exc:
            err_msg = str(exc)
            self.record_platform_error(job.platform, err_msg)
            self._delete_job_files(job)
            job.status = "failed"
            job.error = err_msg
            job.status_text = "Failed"
            job.completed_at = datetime.now(timezone.utc)
            update_download_history(job.job_id, status="failed", error_message=err_msg)

    async def _cleanup_loop(self) -> None:
        while True:
            try:
                await asyncio.sleep(60)
                now = datetime.now(timezone.utc)
                expired_ids: list[str] = []
                for jid, job in list(self._jobs.items()):
                    if job.status == "completed" and job.expires_at and now >= job.expires_at:
                        expired_ids.append(jid)
                    elif job.status in ("failed", "cancelled") and job.completed_at:
                        if now >= job.completed_at + timedelta(minutes=30):
                            expired_ids.append(jid)
                for jid in expired_ids:
                    job = self._jobs.pop(jid, None)
                    if job:
                        self._delete_job_files(job)

                # Also remove orphaned folders on disk older than TEMP_TTL_MINUTES
                cutoff = time.time() - (settings.TEMP_TTL_MINUTES * 60)
                active_ids = set(self._jobs.keys())
                if settings.TEMP_DIR.exists():
                    for child in settings.TEMP_DIR.iterdir():
                        if child.is_dir() and child.name not in active_ids:
                            try:
                                if child.stat().st_mtime < cutoff:
                                    shutil.rmtree(child, ignore_errors=True)
                            except OSError:
                                pass
            except asyncio.CancelledError:
                break
            except Exception:
                pass


job_manager = JobManager()
