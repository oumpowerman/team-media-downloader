from __future__ import annotations

import asyncio
import re
import tempfile
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any
from urllib.parse import quote, urljoin

import httpx
from fastapi import Depends, FastAPI, HTTPException, Query, Request, Response
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .app_updater import check_app_update
from .auth import get_current_user, require_admin, router as auth_router
from .config import settings
from .database import find_previous_downloads_for_url, init_db
from .engine_updater import get_engine_status, update_media_engines
from .job_manager import job_manager
from .media_engine import (
    detect_platform,
    format_timestamp_tag,
    get_preview_stream,
    grab_hd_snapshot,
    inspect_direct_video,
    inspect_media,
    parse_timestamp,
    sanitize_filename,
)
from .security import rate_limiter, validate_public_url


@asynccontextmanager
async def lifespan(app_instance: FastAPI):
    init_db()
    job_manager.start()
    client_kwargs: dict[str, Any] = {
        "timeout": httpx.Timeout(30.0, read=60.0),
        "follow_redirects": True,
        "limits": httpx.Limits(max_keepalive_connections=20, max_connections=60),
    }
    if settings.PROXY_URL:
        client_kwargs["proxy"] = settings.PROXY_URL
    app_instance.state.http_client = httpx.AsyncClient(**client_kwargs)
    try:
        yield
    finally:
        await app_instance.state.http_client.aclose()
        await job_manager.stop()


app = FastAPI(title=settings.APP_NAME, lifespan=lifespan)


def _get_http_client() -> httpx.AsyncClient:
    return app.state.http_client

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_router)


class InspectRequest(BaseModel):
    url: str = Field(..., min_length=4, max_length=2048)


class InspectDirectRequest(BaseModel):
    url: str = Field(..., min_length=4, max_length=2048)
    title: str = Field(default="", max_length=300)
    uploader: str = Field(default="", max_length=200)
    thumbnail: str = Field(default="", max_length=2048)
    platform: str = Field(default="", max_length=40)


class SegmentInput(BaseModel):
    start: str | float
    end: str | float
    label: str = Field(default="", max_length=60)


class ImageItemInput(BaseModel):
    url: str
    ext: str = "jpg"


class SnapshotRequest(BaseModel):
    url: str = Field(..., min_length=4, max_length=2048)
    timestamp_sec: float = Field(..., ge=0.0, le=86400.0)
    filename_base: str = Field(default="", max_length=120)


class CreateJobRequest(BaseModel):
    url: str = Field(..., min_length=4, max_length=2048)
    title: str = Field(default="", max_length=300)
    custom_filename: str = Field(default="", max_length=150)
    media_type: str = Field(default="video", pattern=r"^(video|images|mixed)$")
    format_id: str = Field(default="best_mp4", max_length=50)
    format_label: str = Field(default="Best Quality (MP4)", max_length=100)
    segment_mode: str = Field(default="separate", pattern=r"^(separate|concat)$")
    segments: list[SegmentInput] = Field(default_factory=list)
    image_items: list[ImageItemInput] = Field(default_factory=list)


class CreateBatchJobsRequest(BaseModel):
    urls: list[str] = Field(..., min_length=1, max_length=30)
    format_id: str = Field(default="best_mp4", max_length=50)
    format_label: str = Field(default="Best Quality (MP4)", max_length=100)
    filename_prefix: str = Field(default="", max_length=80)


@app.get("/api/health")
def health() -> dict[str, Any]:
    return {"ok": True, "app": settings.APP_NAME}


@app.get("/api/app/version-status")
async def app_version_status(_: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return await asyncio.to_thread(check_app_update, False, 4.0)


@app.get("/api/status/capacity")
def status_capacity(_: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return job_manager.get_capacity_status()


@app.post("/api/media/inspect")
async def api_inspect_media(
    body: InspectRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    rate_limiter.check(f"inspect:{user['id']}", limit=settings.INSPECT_RATE_LIMIT_PER_MIN, window_seconds=60)
    url = await asyncio.to_thread(validate_public_url, body.url)
    platform = detect_platform(url)
    try:
        result = await asyncio.to_thread(inspect_media, url)
        prev = find_previous_downloads_for_url(url)
        result["previous_download_count"] = prev["count"]
        result["previous_downloads"] = prev["recent"]
        return result
    except Exception as exc:
        msg = str(exc)
        job_manager.record_platform_error(platform, msg)
        raise HTTPException(status_code=422, detail=msg)


@app.post("/api/media/inspect-direct")
async def api_inspect_direct_video(
    body: InspectDirectRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Promote a single video item from a multi-item Carousel post into full Video Trim mode."""
    rate_limiter.check(f"inspect:{user['id']}", limit=settings.INSPECT_RATE_LIMIT_PER_MIN, window_seconds=60)
    safe_url = await asyncio.to_thread(validate_public_url, body.url)
    try:
        return await asyncio.to_thread(
            inspect_direct_video,
            safe_url,
            body.title,
            body.uploader,
            body.thumbnail,
            body.platform.strip() or None,
        )
    except Exception as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@app.post("/api/media/snapshot")
async def api_grab_snapshot(
    body: SnapshotRequest,
    user: dict[str, Any] = Depends(get_current_user),
):
    """Capture a single crisp HD still frame (JPEG) at timestamp_sec for news thumbnails."""
    rate_limiter.check(f"snapshot:{user['id']}", limit=20, window_seconds=60)
    url = await asyncio.to_thread(validate_public_url, body.url)

    def _capture() -> tuple[bytes, str]:
        with tempfile.TemporaryDirectory() as td:
            out_path = Path(td) / "frame.jpg"
            info = grab_hd_snapshot(url, body.timestamp_sec, out_path)
            base = sanitize_filename(body.filename_base.strip() or info["title"] or "frame", 60)
            tag = format_timestamp_tag(info["timestamp"])
            fname = f"{base}_frame_{tag}.jpg"
            return out_path.read_bytes(), fname

    try:
        img_bytes, filename = await asyncio.to_thread(_capture)
    except Exception as exc:
        raise HTTPException(status_code=422, detail=str(exc))

    encoded = quote(filename)
    return Response(
        content=img_bytes,
        media_type="image/jpeg",
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{encoded}"},
    )


@app.get("/api/media/proxy-image")
async def proxy_image(
    url: str = Query(..., min_length=8, max_length=2048),
    _: dict[str, Any] = Depends(get_current_user),
):
    """Proxy thumbnail/image previews so IG/TikTok/X CDN hotlink protections don't break previews."""
    safe_url = await asyncio.to_thread(validate_public_url, url)
    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        )
    }
    try:
        client = _get_http_client()
        resp = await client.get(safe_url, headers=headers, timeout=20.0)
        resp.raise_for_status()
        content_type = resp.headers.get("content-type", "image/jpeg")
        if not content_type.startswith("image/"):
            raise HTTPException(status_code=400, detail="Target is not an image")
        return StreamingResponse(
            iter([resp.content]),
            media_type=content_type,
            headers={"Cache-Control": "private, max-age=600"},
        )
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=502, detail="Could not load preview image")


def _rewrite_m3u8_manifest(text: str, base_url: str, preview_id: str) -> str:
    """Rewrite HLS playlist segment & sub-playlist URIs to stream cleanly through the backend proxy."""
    def _wrap_uri(raw_ref: str) -> str:
        abs_url = urljoin(base_url, raw_ref.strip())
        return f"/api/media/preview/{preview_id}?sub={quote(abs_url, safe='')}"

    rewritten: list[str] = []
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped:
            rewritten.append(line)
        elif stripped.startswith("#"):
            rewritten.append(re.sub(r'URI="([^"]+)"', lambda m: f'URI="{_wrap_uri(m.group(1))}"', line))
        else:
            rewritten.append(_wrap_uri(stripped))
    return "\n".join(rewritten)


@app.get("/api/media/preview/{preview_id}")
async def proxy_video_preview(
    preview_id: str,
    request: Request,
    sub: str | None = Query(default=None, max_length=2048),
    _: dict[str, Any] = Depends(get_current_user),
):
    """Stream video preview (progressive MP4 Range + HLS m3u8 proxy) for fast timeline scrubbing."""
    entry = get_preview_stream(preview_id)
    if not entry:
        raise HTTPException(status_code=404, detail="Preview session expired. Please inspect the URL again.")

    target_url = sub if sub else entry["url"]
    stream_url = await asyncio.to_thread(validate_public_url, target_url)
    req_headers: dict[str, str] = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        ),
        **{k: str(v) for k, v in (entry.get("headers") or {}).items() if k.lower() != "host"},
    }
    range_header = request.headers.get("range")
    if range_header and not sub:
        req_headers["Range"] = range_header

    client = _get_http_client()
    try:
        upstream_req = client.build_request("GET", stream_url, headers=req_headers)
        upstream_resp = await client.send(upstream_req, stream=True)
    except Exception:
        raise HTTPException(status_code=502, detail="Could not connect to preview video stream")

    if upstream_resp.status_code >= 400:
        status_code = upstream_resp.status_code
        await upstream_resp.aclose()
        raise HTTPException(status_code=502, detail=f"Preview stream returned HTTP {status_code}")

    raw_ct = upstream_resp.headers.get("content-type", "video/mp4").split(";")[0].strip().lower()
    is_m3u8 = (
        "mpegurl" in raw_ct
        or stream_url.lower().split("?", 1)[0].endswith(".m3u8")
    )
    if is_m3u8:
        try:
            chunks: list[bytes] = []
            total = 0
            async for ch in upstream_resp.aiter_bytes():
                total += len(ch)
                if total > 2 * 1024 * 1024:
                    raise HTTPException(status_code=502, detail="HLS playlist too large")
                chunks.append(ch)
            manifest_text = b"".join(chunks).decode("utf-8", errors="replace")
        finally:
            await upstream_resp.aclose()
        rewritten = _rewrite_m3u8_manifest(manifest_text, str(upstream_resp.url), preview_id)
        return Response(
            content=rewritten,
            media_type="application/vnd.apple.mpegurl",
            headers={"Cache-Control": "no-store"},
        )

    out_headers: dict[str, str] = {
        "Accept-Ranges": upstream_resp.headers.get("accept-ranges", "bytes"),
        "Cache-Control": "private, max-age=300",
    }
    for h in ("content-length", "content-range"):
        val = upstream_resp.headers.get(h)
        if val:
            out_headers[h.title()] = val

    media_type = raw_ct or "video/mp4"

    async def _iter_chunks():
        try:
            async for chunk in upstream_resp.aiter_bytes(chunk_size=131072):
                yield chunk
        finally:
            await upstream_resp.aclose()

    return StreamingResponse(
        _iter_chunks(),
        status_code=upstream_resp.status_code,
        media_type=media_type,
        headers=out_headers,
    )


@app.post("/api/jobs", status_code=201)
def create_job(
    body: CreateJobRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    rate_limiter.check(f"job:{user['id']}", limit=settings.JOB_RATE_LIMIT_PER_MIN, window_seconds=60)
    url = validate_public_url(body.url)

    parsed_segments: list[tuple[float, float]] = []
    segment_labels: list[str] = []
    if body.segments:
        if len(body.segments) > settings.MAX_SEGMENTS_PER_JOB:
            raise HTTPException(
                status_code=400,
                detail=f"Maximum {settings.MAX_SEGMENTS_PER_JOB} segments per job",
            )
        total_seg_duration = 0.0
        for idx, seg in enumerate(body.segments, start=1):
            try:
                start_s = parse_timestamp(seg.start)
                end_s = parse_timestamp(seg.end)
            except ValueError as exc:
                raise HTTPException(status_code=400, detail=f"Segment #{idx}: {exc}")
            if end_s <= start_s:
                raise HTTPException(
                    status_code=400,
                    detail=f"Segment #{idx}: end time must be greater than start time",
                )
            total_seg_duration += end_s - start_s
            parsed_segments.append((start_s, end_s))
            segment_labels.append(seg.label.strip())
        if total_seg_duration > settings.MAX_VIDEO_DURATION_SECONDS:
            raise HTTPException(status_code=400, detail="Total segment duration exceeds server limit")

    validated_images: list[dict[str, Any]] = []
    if body.image_items:
        for item in body.image_items[:50]:
            safe_img_url = validate_public_url(item.url)
            validated_images.append({"url": safe_img_url, "ext": item.ext})

    try:
        job = job_manager.enqueue_job(
            user=user,
            url=url,
            title=body.title,
            media_type=body.media_type,
            format_id=body.format_id,
            format_label=body.format_label,
            segments=parsed_segments,
            image_items=validated_images,
            segment_mode=body.segment_mode,
            custom_filename=body.custom_filename,
            segment_labels=segment_labels,
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=503, detail=str(exc))

    return {"job": job.to_dict()}


@app.post("/api/jobs/batch", status_code=201)
def create_batch_jobs(
    body: CreateBatchJobsRequest,
    user: dict[str, Any] = Depends(get_current_user),
) -> dict[str, Any]:
    """Enqueue up to 30 unique public URLs in one batch (auto-detecting video vs image posts)."""
    rate_limiter.check(f"batch:{user['id']}", limit=20, window_seconds=60)

    unique_urls: list[str] = []
    seen: set[str] = set()
    skipped_duplicates = 0
    for raw in body.urls:
        clean_raw = raw.strip()
        if not clean_raw:
            continue
        validated = validate_public_url(clean_raw)
        if validated in seen:
            skipped_duplicates += 1
            continue
        seen.add(validated)
        unique_urls.append(validated)

    if not unique_urls:
        raise HTTPException(status_code=400, detail="No valid public URLs found in batch")

    created_jobs: list[dict[str, Any]] = []
    for url in unique_urls:
        try:
            job = job_manager.enqueue_job(
                user=user,
                url=url,
                title=url,
                media_type="auto",
                format_id=body.format_id,
                format_label=body.format_label,
                segments=[],
                image_items=[],
                custom_filename=body.filename_prefix,
            )
            created_jobs.append(job.to_dict())
        except RuntimeError as exc:
            if not created_jobs:
                raise HTTPException(status_code=503, detail=str(exc))
            break

    return {
        "jobs": created_jobs,
        "queued_count": len(created_jobs),
        "skipped_duplicates": skipped_duplicates,
    }


@app.get("/api/admin/system-engines")
def admin_get_system_engines(_: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    return get_engine_status()


@app.post("/api/admin/system-engines/update")
async def admin_update_system_engines(_: dict[str, Any] = Depends(require_admin)) -> dict[str, Any]:
    try:
        return await asyncio.to_thread(update_media_engines)
    except RuntimeError as exc:
        msg = str(exc)
        status_code = 409 if "already running" in msg.lower() else 500
        raise HTTPException(status_code=status_code, detail=msg)


@app.get("/api/admin/app-update")
async def admin_check_app_update(
    force: bool = False,
    _: dict[str, Any] = Depends(require_admin),
) -> dict[str, Any]:
    return await asyncio.to_thread(check_app_update, force, 5.0)


@app.get("/api/jobs")
def list_jobs(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    return {"jobs": job_manager.list_jobs_for_user(user)}


@app.get("/api/jobs/{job_id}")
def get_job_detail(job_id: str, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, Any]:
    job = job_manager.get_job(job_id, user)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found")
    return {"job": job.to_dict()}


@app.delete("/api/jobs/{job_id}")
def delete_or_cancel_job(job_id: str, user: dict[str, Any] = Depends(get_current_user)) -> dict[str, bool]:
    ok = job_manager.cancel_or_remove_job(job_id, user)
    if not ok:
        raise HTTPException(status_code=404, detail="Job not found")
    return {"ok": True}


@app.post("/api/jobs/clear-finished")
def clear_finished_jobs(user: dict[str, Any] = Depends(get_current_user)) -> dict[str, int]:
    removed = job_manager.clear_finished_for_user(user)
    return {"removed": removed}


@app.get("/api/jobs/{job_id}/files/{filename}")
def download_job_file(
    job_id: str,
    filename: str,
    user: dict[str, Any] = Depends(get_current_user),
):
    job = job_manager.get_job(job_id, user)
    if not job:
        raise HTTPException(status_code=404, detail="Job not found or expired")
    if job.status != "completed":
        raise HTTPException(status_code=409, detail="Job is not ready yet")

    # Prevent path traversal
    safe_name = Path(filename).name
    target = next((f for f in job.files if f.name == safe_name), None)
    if not target or not target.path.is_file():
        raise HTTPException(status_code=404, detail="File not found or expired")

    encoded_name = quote(target.name)
    return FileResponse(
        path=target.path,
        media_type=target.mime_type,
        headers={
            "Content-Disposition": f"attachment; filename*=UTF-8''{encoded_name}",
        },
    )


# === Serve built React SPA in production ===
if settings.FRONTEND_DIST_DIR.is_dir():
    assets_dir = settings.FRONTEND_DIST_DIR / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}")
    def serve_spa(full_path: str, request: Request):
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API endpoint not found")
        candidate = (settings.FRONTEND_DIST_DIR / full_path).resolve()
        if (
            full_path
            and str(candidate).startswith(str(settings.FRONTEND_DIST_DIR))
            and candidate.is_file()
        ):
            return FileResponse(candidate)
        return FileResponse(
            settings.FRONTEND_DIST_DIR / "index.html",
            headers={"Cache-Control": "no-cache, no-store, must-revalidate"},
        )
