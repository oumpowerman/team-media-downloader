from __future__ import annotations

import json
import re
import subprocess
import sys
import threading
import time
import uuid
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

import yt_dlp

from .config import settings
from .stream_probe import probe_stream_meta

# Short-lived in-memory registry for video preview streams (preview_id -> stream metadata)
_PREVIEW_STORE: dict[str, dict[str, Any]] = {}
_PREVIEW_TTL_SECONDS = 3600

# 10-minute thread-safe cache of extracted yt-dlp info dicts (eliminates redundant inspections on download / snapshot)
_INFO_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_INFO_CACHE_LOCK = threading.Lock()
_INFO_CACHE_TTL = 600
_INFO_CACHE_MAX = 64


def _cache_info(url: str, info: dict[str, Any]) -> None:
    now = time.time()
    with _INFO_CACHE_LOCK:
        expired = [k for k, (exp, _) in _INFO_CACHE.items() if now > exp]
        for k in expired:
            _INFO_CACHE.pop(k, None)
        if len(_INFO_CACHE) >= _INFO_CACHE_MAX:
            oldest_key = min(_INFO_CACHE.items(), key=lambda kv: kv[1][0])[0]
            _INFO_CACHE.pop(oldest_key, None)
        _INFO_CACHE[url.strip()] = (now + _INFO_CACHE_TTL, info)


def _get_cached_info(url: str) -> dict[str, Any] | None:
    now = time.time()
    with _INFO_CACHE_LOCK:
        item = _INFO_CACHE.get(url.strip())
        if not item:
            return None
        exp, info = item
        if now > exp:
            _INFO_CACHE.pop(url.strip(), None)
            return None
        return info


def invalidate_cached_info(url: str) -> None:
    with _INFO_CACHE_LOCK:
        _INFO_CACHE.pop(url.strip(), None)


def _prune_previews() -> None:
    now = time.time()
    expired = [k for k, v in _PREVIEW_STORE.items() if now > v["expires_at"]]
    for k in expired:
        _PREVIEW_STORE.pop(k, None)


def register_preview_stream(stream_url: str, headers: dict[str, str] | None = None) -> str:
    _prune_previews()
    preview_id = uuid.uuid4().hex[:16]
    _PREVIEW_STORE[preview_id] = {
        "url": stream_url,
        "headers": dict(headers or {}),
        "expires_at": time.time() + _PREVIEW_TTL_SECONDS,
    }
    return preview_id


def get_preview_stream(preview_id: str) -> dict[str, Any] | None:
    _prune_previews()
    return _PREVIEW_STORE.get(preview_id)


def _pick_preview_stream_with_mode(info: dict[str, Any]) -> tuple[str | None, dict[str, str], bool]:
    """
    Select the best stream for HTML5 preview:
    1. Progressive H.264 MP4 muxed stream (universal Windows/Mac browser playback)
    2. Progressive non-HEVC muxed stream, then unknown-codec progressive MP4 (e.g. Instagram format 1/2/3)
    3. Video-only MP4/WebM fallback (H.264 or VP9)
    4. HLS (.m3u8) fallback for X/FB/IG/live VOD (played via hls.js)
    Returns (url, headers, is_hls).
    """
    raw_formats = info.get("formats") or []
    muxed_candidates: list[tuple[int, int, int, str, dict[str, str]]] = []
    progressive_unknown_candidates: list[tuple[int, int, str, dict[str, str]]] = []
    video_only_candidates: list[tuple[int, int, str, dict[str, str]]] = []
    hls_candidates: list[tuple[int, str, dict[str, str]]] = []

    for fmt in raw_formats:
        stream_url = fmt.get("url")
        if not stream_url or not isinstance(stream_url, str):
            continue
        proto = (fmt.get("protocol") or "").lower()
        vcodec = (fmt.get("vcodec") or "").lower()
        acodec = (fmt.get("acodec") or "").lower()
        height = fmt.get("height") or 360
        if not isinstance(height, int):
            height = 360
        height_score = height if height <= 720 else max(100, 720 - (height - 720) // 4)
        headers = fmt.get("http_headers") or info.get("http_headers") or {}

        if "m3u8" in proto or ".m3u8" in stream_url.lower():
            if vcodec != "none":
                hls_candidates.append((height_score, stream_url, dict(headers)))
            continue
        if any(p in proto for p in ("dash", "rtmp", "f4m")):
            continue

        ext = (fmt.get("ext") or "").lower()
        if ext not in ("mp4", "webm", "mov"):
            continue

        # Instagram progressive formats often omit vcodec & acodec (both None/empty) even though they are muxed H.264 MP4!
        if not vcodec and not acodec:
            if ext == "mp4":
                progressive_unknown_candidates.append((1, height_score, stream_url, dict(headers)))
            continue

        if not vcodec or vcodec == "none":
            continue
        is_mp4 = 1 if ext == "mp4" else 0
        is_h264 = 1 if vcodec.startswith("avc1") or vcodec == "h264" else 0
        is_vp = 1 if vcodec.startswith(("vp8", "vp9", "vp09")) else 0
        # Penalize HEVC/AV1 muxed streams because Windows Chrome without HEVC pack fails playback
        is_universal_codec = 1 if (is_h264 or is_vp) else 0

        if acodec and acodec != "none":
            muxed_candidates.append((is_h264, is_mp4, is_universal_codec * 1000 + height_score, stream_url, dict(headers)))
        elif is_h264 or (is_vp and ext in ("mp4", "webm")):
            video_only_candidates.append((is_h264, height_score, stream_url, dict(headers)))

    if muxed_candidates:
        muxed_candidates.sort(key=lambda c: (c[0], c[1], c[2]), reverse=True)
        _, _, _, best_url, best_headers = muxed_candidates[0]
        return best_url, best_headers, False

    if progressive_unknown_candidates:
        progressive_unknown_candidates.sort(key=lambda c: (c[0], c[1]), reverse=True)
        _, _, best_url, best_headers = progressive_unknown_candidates[0]
        return best_url, best_headers, False

    if video_only_candidates:
        video_only_candidates.sort(key=lambda c: (c[0], c[1]), reverse=True)
        _, _, best_url, best_headers = video_only_candidates[0]
        return best_url, best_headers, False

    direct_url = info.get("url")
    direct_proto = (info.get("protocol") or "").lower()
    if direct_url and isinstance(direct_url, str):
        direct_headers = dict(info.get("http_headers") or {})
        if "m3u8" in direct_proto or ".m3u8" in direct_url.lower():
            return direct_url, direct_headers, True
        if "dash" not in direct_proto:
            return direct_url, direct_headers, False

    if hls_candidates:
        hls_candidates.sort(key=lambda c: c[0], reverse=True)
        _, best_url, best_headers = hls_candidates[0]
        return best_url, best_headers, True

    return None, {}, False


def _pick_preview_stream(info: dict[str, Any]) -> tuple[str | None, dict[str, str]]:
    url, headers, _ = _pick_preview_stream_with_mode(info)
    return url, headers


def detect_platform(url: str) -> str:
    host = (urlparse(url).hostname or "").lower()
    if any(d in host for d in ("tiktok.com", "vm.tiktok.com", "vt.tiktok.com")):
        return "tiktok"
    if any(d in host for d in ("youtube.com", "youtu.be", "music.youtube.com")):
        return "youtube"
    if any(d in host for d in ("facebook.com", "fb.watch", "fb.com", "m.facebook.com")):
        return "facebook"
    if any(d in host for d in ("instagram.com", "instagr.am")):
        return "instagram"
    if any(d in host for d in ("twitter.com", "x.com", "t.co")):
        return "twitter"
    return "other"


def sanitize_filename(name: str, max_len: int = 80) -> str:
    cleaned = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "", name or "media").strip()
    cleaned = re.sub(r"\s+", " ", cleaned).strip(". ")
    if not cleaned:
        cleaned = "media"
    if len(cleaned) > max_len:
        cleaned = cleaned[:max_len].rstrip(". ")
    return cleaned


def parse_timestamp(value: str | int | float) -> float:
    """Parse HH:MM:SS, MM:SS, or seconds into float seconds."""
    if isinstance(value, (int, float)):
        if value < 0:
            raise ValueError("Timestamp cannot be negative")
        return float(value)
    text = str(value).strip()
    if not text:
        raise ValueError("Empty timestamp")
    if re.fullmatch(r"\d+(\.\d+)?", text):
        return float(text)
    parts = text.split(":")
    if len(parts) == 2:
        m, s = parts
        return int(m) * 60 + float(s)
    if len(parts) == 3:
        h, m, s = parts
        return int(h) * 3600 + int(m) * 60 + float(s)
    raise ValueError(f"Invalid timestamp format: {value}. Use MM:SS or HH:MM:SS")


def format_timestamp_tag(seconds: float) -> str:
    total = max(0, int(round(seconds)))
    h, rem = divmod(total, 3600)
    m, s = divmod(rem, 60)
    if h > 0:
        return f"{h:02d}h{m:02d}m{s:02d}s"
    return f"{m:02d}m{s:02d}s"


def format_clock(seconds: float) -> str:
    total = max(0.0, seconds)
    h = int(total // 3600)
    m = int((total % 3600) // 60)
    s = total % 60
    if h > 0:
        return f"{h:02d}:{m:02d}:{s:04.1f}" if s % 1 else f"{h:02d}:{m:02d}:{int(s):02d}"
    return f"{m:02d}:{s:04.1f}" if s % 1 else f"{m:02d}:{int(s):02d}"


def normalize_segments(
    segments: list[tuple[float, float]],
    max_duration: float | None = None,
    preserve_order: bool = True,
) -> list[tuple[float, float]]:
    """Clamp segments to [0, max_duration] and drop invalid (< 0.1s). Preserves user order by default."""
    cleaned: list[tuple[float, float]] = []
    for start_s, end_s in segments:
        s = max(0.0, float(start_s))
        e = float(end_s)
        if max_duration is not None and max_duration > 0:
            s = min(s, max_duration)
            e = min(e, max_duration)
        if e - s >= 0.1:
            cleaned.append((round(s, 3), round(e, 3)))
    if not preserve_order:
        cleaned.sort(key=lambda pair: (pair[0], pair[1]))
    return cleaned


def normalize_labeled_segments(
    segments: list[tuple[float, float]],
    labels: list[str] | None = None,
    max_duration: float | None = None,
    preserve_order: bool = True,
) -> list[tuple[float, float, str]]:
    """Clamp segments to [0, max_duration], attach optional labels, and drop invalid (< 0.1s)."""
    cleaned: list[tuple[float, float, str]] = []
    for idx, (start_s, end_s) in enumerate(segments):
        s = max(0.0, float(start_s))
        e = float(end_s)
        if max_duration is not None and max_duration > 0:
            s = min(s, max_duration)
            e = min(e, max_duration)
        if e - s >= 0.1:
            lbl = labels[idx].strip() if labels and idx < len(labels) and labels[idx] else ""
            cleaned.append((round(s, 3), round(e, 3), lbl))
    if not preserve_order:
        cleaned.sort(key=lambda item: (item[0], item[1]))
    return cleaned


def _base_ytdlp_opts() -> dict[str, Any]:
    opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "nocheckcertificate": False,
        "socket_timeout": 30,
        "retries": 3,
        "fragment_retries": 3,
        "noplaylist": True,
        "http_headers": {
            "User-Agent": (
                "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
                "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
            )
        },
    }
    if settings.PROXY_URL:
        opts["proxy"] = settings.PROXY_URL
    if settings.COOKIES_FILE and Path(settings.COOKIES_FILE).is_file():
        opts["cookiefile"] = settings.COOKIES_FILE
    return opts


def _extract_with_gallery_dl(url: str) -> list[dict[str, Any]]:
    """Run gallery-dl --dump-json to extract image/carousel URLs."""
    cmd = [sys.executable, "-m", "gallery_dl", "--dump-json", "--no-download"]
    if settings.PROXY_URL:
        cmd.extend(["--proxy", settings.PROXY_URL])
    if settings.COOKIES_FILE and Path(settings.COOKIES_FILE).is_file():
        cmd.extend(["--cookies", settings.COOKIES_FILE])
    cmd.append(url)

    try:
        proc = subprocess.run(
            cmd,
            capture_output=True,
            text=True,
            timeout=40,
            encoding="utf-8",
            errors="replace",
        )
    except Exception:
        return []

    if proc.returncode != 0 or not proc.stdout.strip():
        return []

    try:
        data = json.loads(proc.stdout)
    except json.JSONDecodeError:
        return []

    items: list[dict[str, Any]] = []
    if not isinstance(data, list):
        return items

    for entry in data:
        if not isinstance(entry, list) or len(entry) < 2:
            continue
        code = entry[0]
        if code == 3 and isinstance(entry[1], str):
            media_url = entry[1]
            meta = entry[2] if len(entry) > 2 and isinstance(entry[2], dict) else {}
            ext = (meta.get("extension") or "").lower()
            if not ext:
                path_ext = Path(urlparse(media_url).path).suffix.lstrip(".").lower()
                ext = path_ext if path_ext in ("jpg", "jpeg", "png", "webp", "gif", "mp4") else "jpg"
            is_video = ext in ("mp4", "webm", "mov")
            items.append(
                {
                    "index": len(items) + 1,
                    "url": media_url,
                    "thumbnail": media_url if not is_video else (meta.get("thumbnail") or ""),
                    "type": "video" if is_video else "image",
                    "ext": ext,
                    "width": meta.get("width"),
                    "height": meta.get("height"),
                    "title": meta.get("description") or meta.get("title") or meta.get("filename") or "",
                    "uploader": meta.get("username") or meta.get("author") or meta.get("uploader") or "",
                }
            )
    return items


def _build_video_formats(info: dict[str, Any]) -> list[dict[str, Any]]:
    raw_formats = info.get("formats") or []
    heights: dict[int, dict[str, Any]] = {}

    for fmt in raw_formats:
        vcodec = fmt.get("vcodec")
        if not vcodec or vcodec == "none":
            continue
        height = fmt.get("height")
        if not isinstance(height, int) or height < 144:
            continue
        if height >= 2100:
            bucket = 2160
            label = "4K (2160p)"
        elif height >= 1400:
            bucket = 1440
            label = "2K (1440p)"
        elif height >= 1000:
            bucket = 1080
            label = "Full HD (1080p)"
        elif height >= 700:
            bucket = 720
            label = "HD (720p)"
        elif height >= 460:
            bucket = 480
            label = "SD (480p)"
        else:
            bucket = 360
            label = "360p"

        filesize = fmt.get("filesize") or fmt.get("filesize_approx") or 0
        fps = fmt.get("fps") or 0
        existing = heights.get(bucket)
        if not existing or (filesize > existing["filesize"]):
            heights[bucket] = {
                "id": f"mp4_{bucket}",
                "label": label,
                "height": bucket,
                "ext": "mp4",
                "type": "video",
                "fps": int(fps) if fps else None,
                "filesize": int(filesize) if filesize else 0,
            }

    result: list[dict[str, Any]] = [
        {
            "id": "best_mp4",
            "label": "Best Quality (MP4)",
            "height": None,
            "ext": "mp4",
            "type": "video",
            "fps": None,
            "filesize": 0,
        }
    ]
    for bucket in sorted(heights.keys(), reverse=True):
        result.append(heights[bucket])

    result.append(
        {
            "id": "audio_mp3",
            "label": "Audio Only (MP3)",
            "height": None,
            "ext": "mp3",
            "type": "audio",
            "fps": None,
            "filesize": 0,
        }
    )
    return result


def inspect_media(url: str) -> dict[str, Any]:
    """Inspect a public media URL and return metadata, formats, or carousel items."""
    platform = detect_platform(url)
    yt_error: str | None = None
    info: dict[str, Any] | None = None
    is_likely_photo = "/photo/" in url.lower()

    if not is_likely_photo:
        opts = _base_ytdlp_opts()
        try:
            with yt_dlp.YoutubeDL(opts) as ydl:
                extracted = ydl.extract_info(url, download=False)
                if extracted:
                    if extracted.get("_type") == "playlist" and extracted.get("entries"):
                        entries = [e for e in extracted["entries"] if e]
                        if len(entries) == 1:
                            info = entries[0]
                        elif len(entries) > 1:
                            items = []
                            for idx, ent in enumerate(entries, start=1):
                                ent_stream_url, ent_headers, _ = _pick_preview_stream_with_mode(ent)
                                media_url = ent.get("url") or ent_stream_url or ent.get("webpage_url") or ""
                                ext = (ent.get("ext") or "mp4").lower()
                                is_img = ext in ("jpg", "jpeg", "png", "webp", "gif")
                                if not is_img and media_url:
                                    ent.setdefault("platform", platform)
                                    _cache_info(media_url, ent)
                                items.append(
                                    {
                                        "index": idx,
                                        "url": media_url,
                                        "thumbnail": ent.get("thumbnail") or (media_url if is_img else ""),
                                        "type": "image" if is_img else "video",
                                        "ext": ext,
                                        "width": ent.get("width"),
                                        "height": ent.get("height"),
                                    }
                                )
                            return {
                                "url": url,
                                "platform": platform,
                                "title": extracted.get("title") or entries[0].get("title") or "Media Carousel",
                                "uploader": extracted.get("uploader") or entries[0].get("uploader") or "",
                                "duration": None,
                                "thumbnail": entries[0].get("thumbnail") or items[0].get("thumbnail") or "",
                                "media_type": "images" if all(i["type"] == "image" for i in items) else "mixed",
                                "formats": [],
                                "items": items,
                                "supports_trim": False,
                            }
                    else:
                        info = extracted
        except Exception as exc:
            yt_error = str(exc)

    if info:
        formats = _build_video_formats(info)
        duration = info.get("duration")
        preview_stream_url, preview_headers, preview_is_hls = _pick_preview_stream_with_mode(info)
        if duration is None or (isinstance(duration, (int, float)) and float(duration) <= 0):
            probe_url = preview_stream_url if (preview_stream_url and not preview_is_hls) else None
            probe_hdrs = preview_headers
            if not probe_url:
                fallback_inputs = _select_inputs_from_cached_info(info, "best[ext=mp4]/bestvideo/best")
                if fallback_inputs:
                    probe_url, probe_hdrs = fallback_inputs[0]
            if probe_url:
                probed = probe_stream_meta(probe_url, probe_hdrs)
                if probed and probed.get("duration"):
                    duration = probed["duration"]
                    info["duration"] = duration
        info.setdefault("platform", platform)
        _cache_info(url, info)

        preview_url: str | None = None
        if preview_stream_url:
            pid = register_preview_stream(preview_stream_url, preview_headers)
            preview_url = f"/api/media/preview/{pid}"
        return {
            "url": url,
            "platform": platform,
            "title": info.get("title") or info.get("fulltitle") or "Untitled Video",
            "uploader": info.get("uploader") or info.get("channel") or info.get("creator") or "",
            "duration": float(duration) if duration is not None else None,
            "thumbnail": info.get("thumbnail") or "",
            "preview_url": preview_url,
            "preview_is_hls": preview_is_hls,
            "youtube_id": info.get("id") if platform == "youtube" else None,
            "media_type": "video",
            "formats": formats,
            "items": [],
            "supports_trim": bool(duration and float(duration) >= 1.5),
        }

    gallery_items = _extract_with_gallery_dl(url)
    if gallery_items:
        first = gallery_items[0]
        title = (first.get("title") or "").strip() or f"{platform.capitalize()} Media"
        if len(title) > 120:
            title = title[:120] + "..."
        if len(gallery_items) == 1 and first.get("type") == "video":
            return inspect_direct_video(
                media_url=first["url"],
                title=title,
                uploader=first.get("uploader") or "",
                thumbnail=first.get("thumbnail") or "",
                platform=platform,
            )
        return {
            "url": url,
            "platform": platform,
            "title": title,
            "uploader": first.get("uploader") or "",
            "duration": None,
            "thumbnail": first.get("thumbnail") or first.get("url") or "",
            "media_type": "images" if all(i["type"] == "image" for i in gallery_items) else "mixed",
            "formats": [],
            "items": [
                {
                    "index": i["index"],
                    "url": i["url"],
                    "thumbnail": i["thumbnail"],
                    "type": i["type"],
                    "ext": i["ext"],
                    "width": i.get("width"),
                    "height": i.get("height"),
                }
                for i in gallery_items
            ],
            "supports_trim": False,
        }

    raise RuntimeError(yt_error or "Could not extract media from this URL. Make sure the post is public.")


def inspect_direct_video(
    media_url: str,
    title: str = "",
    uploader: str = "",
    thumbnail: str = "",
    platform: str | None = None,
) -> dict[str, Any]:
    """Promote a direct video URL (single gallery-dl video or Carousel clip) into full Video Trim mode."""
    resolved_platform = platform or detect_platform(media_url)
    cached = _get_cached_info(media_url)
    if cached and cached.get("formats"):
        info = cached
        formats = _build_video_formats(info)
        duration = info.get("duration")
        preview_stream_url, preview_headers, preview_is_hls = _pick_preview_stream_with_mode(info)
    else:
        default_hdrs = _base_ytdlp_opts()["http_headers"]
        probed = probe_stream_meta(media_url, default_hdrs)
        duration = probed["duration"] if probed else None
        is_hls = ".m3u8" in media_url.lower().split("?", 1)[0]
        preview_stream_url = media_url
        preview_headers = dict(default_hdrs)
        preview_is_hls = is_hls
        info = {
            "url": media_url,
            "platform": resolved_platform,
            "title": title or "Clip",
            "uploader": uploader,
            "thumbnail": thumbnail,
            "duration": duration,
            "http_headers": dict(default_hdrs),
        }
        _cache_info(media_url, info)
        formats = [
            {"id": "best_mp4", "label": "Best Quality (MP4)", "height": None, "ext": "mp4", "type": "video", "fps": None, "filesize": 0},
            {"id": "audio_mp3", "label": "Audio Only (MP3)", "height": None, "ext": "mp3", "type": "audio", "fps": None, "filesize": 0},
        ]

    if duration is None or (isinstance(duration, (int, float)) and float(duration) <= 0):
        probe_candidate = preview_stream_url if (preview_stream_url and not preview_is_hls) else media_url
        probed = probe_stream_meta(probe_candidate, preview_headers or _base_ytdlp_opts()["http_headers"])
        if probed and probed.get("duration"):
            duration = probed["duration"]
            info["duration"] = duration
            _cache_info(media_url, info)

    preview_url: str | None = None
    if preview_stream_url:
        pid = register_preview_stream(preview_stream_url, preview_headers)
        preview_url = f"/api/media/preview/{pid}"

    return {
        "url": media_url,
        "platform": resolved_platform,
        "title": title or info.get("title") or info.get("fulltitle") or "Video Clip",
        "uploader": uploader or info.get("uploader") or "",
        "duration": float(duration) if duration is not None else None,
        "thumbnail": thumbnail or info.get("thumbnail") or "",
        "preview_url": preview_url,
        "preview_is_hls": preview_is_hls,
        "youtube_id": None,
        "media_type": "video",
        "formats": formats,
        "items": [],
        "supports_trim": bool(duration and float(duration) >= 1.5),
    }


def _select_inputs_from_cached_info(info: dict[str, Any], fmt_selector: str) -> list[tuple[str, dict[str, str]]]:
    """Resolve direct stream URLs from cached yt-dlp info without making another network call."""
    raw_formats = info.get("formats") or []
    base_headers = dict(info.get("http_headers") or {})
    if not raw_formats:
        direct_url = info.get("url")
        proto = (info.get("protocol") or "").lower()
        if direct_url and not any(p in proto for p in ("rtmp", "f4m")):
            return [(direct_url, base_headers)]
        return []

    def _usable(fmt: dict[str, Any]) -> bool:
        u = fmt.get("url")
        if not u or not isinstance(u, str):
            return False
        proto = (fmt.get("protocol") or "").lower()
        return not any(p in proto for p in ("rtmp", "f4m"))

    audio_streams = [
        f for f in raw_formats
        if _usable(f) and (f.get("vcodec") in (None, "none")) and (f.get("acodec") not in (None, "none"))
    ]
    audio_streams.sort(
        key=lambda f: (1 if f.get("ext") == "m4a" else 0, float(f.get("abr") or f.get("tbr") or 0)),
        reverse=True,
    )

    if fmt_selector.startswith("bestaudio"):
        if audio_streams:
            f = audio_streams[0]
            return [(f["url"], dict(f.get("http_headers") or base_headers))]
        muxed = [f for f in raw_formats if _usable(f) and f.get("acodec") not in (None, "none")]
        muxed.sort(key=lambda f: float(f.get("abr") or f.get("tbr") or 0), reverse=True)
        if muxed:
            return [(muxed[0]["url"], dict(muxed[0].get("http_headers") or base_headers))]
        return []

    max_height: int | None = None
    m_h = re.search(r"height<=(\d+)", fmt_selector)
    if m_h:
        max_height = int(m_h.group(1))

    video_streams = [
        f for f in raw_formats
        if _usable(f)
        and f.get("vcodec") not in (None, "none")
        and (max_height is None or (isinstance(f.get("height"), int) and f["height"] <= max_height))
    ]
    video_streams.sort(
        key=lambda f: (
            int(f.get("height") or 0),
            1 if f.get("ext") == "mp4" else 0,
            float(f.get("tbr") or f.get("vbr") or 0),
        ),
        reverse=True,
    )

    if not video_streams:
        return []

    best_v = video_streams[0]
    v_has_audio = best_v.get("acodec") not in (None, "none")
    if v_has_audio or not audio_streams:
        return [(best_v["url"], dict(best_v.get("http_headers") or base_headers))]
    best_a = audio_streams[0]
    return [
        (best_v["url"], dict(best_v.get("http_headers") or base_headers)),
        (best_a["url"], dict(best_a.get("http_headers") or base_headers)),
    ]


def _extract_stream_sources(url: str, fmt_selector: str) -> dict[str, Any]:
    """Single yt-dlp extraction pass with 10-min cache reuse."""
    cached = _get_cached_info(url)
    info: dict[str, Any] | None = cached
    inputs: list[tuple[str, dict[str, str]]] = []

    if cached is not None:
        inputs = _select_inputs_from_cached_info(cached, fmt_selector)

    if not inputs:
        opts = _base_ytdlp_opts()
        opts["format"] = fmt_selector
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=False)
        if not info:
            raise RuntimeError("Could not extract media metadata")
        if info.get("_type") == "playlist" and info.get("entries"):
            entries = [e for e in info["entries"] if e]
            if entries:
                info = entries[0]

        req_fmts = info.get("requested_formats")
        if isinstance(req_fmts, list) and len(req_fmts) >= 2:
            for rf in req_fmts[:2]:
                u = rf.get("url")
                proto = (rf.get("protocol") or "").lower()
                if u and not any(p in proto for p in ("rtmp", "f4m")):
                    inputs.append((u, dict(rf.get("http_headers") or info.get("http_headers") or {})))
        elif info.get("url"):
            proto = (info.get("protocol") or "").lower()
            if not any(p in proto for p in ("rtmp", "f4m")):
                inputs.append((info["url"], dict(info.get("http_headers") or {})))

    assert info is not None
    raw_date = info.get("upload_date") or ""
    upload_date = (
        f"{raw_date[:4]}-{raw_date[4:6]}-{raw_date[6:8]}"
        if len(raw_date) == 8 and raw_date.isdigit()
        else raw_date
    )

    return {
        "inputs": inputs,
        "title": info.get("title") or info.get("fulltitle") or "",
        "uploader": info.get("uploader") or info.get("channel") or info.get("creator") or "",
        "uploader_id": info.get("uploader_id") or "",
        "upload_date": upload_date,
        "duration": float(info["duration"]) if info.get("duration") is not None else None,
        "platform": info.get("platform") or detect_platform(url),
    }
