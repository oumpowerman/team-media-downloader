from __future__ import annotations

import json
import subprocess
from typing import Any

from .config import settings


def probe_stream_meta(
    stream_url: str,
    headers: dict[str, str] | None = None,
) -> dict[str, Any] | None:
    """Quickly read duration & stream codecs from a direct media URL header via ffprobe (~80ms)."""
    if not stream_url or not stream_url.startswith(("http://", "https://")):
        return None
    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_entries",
        "format=duration:stream=codec_type,codec_name,width,height",
    ]
    if headers:
        hdr_lines = [
            f"{k}: {str(v).replace(chr(13), '').replace(chr(10), '')}"
            for k, v in headers.items()
            if k.lower() not in ("host", "accept-encoding", "content-length")
        ]
        if hdr_lines:
            cmd.extend(["-headers", "\r\n".join(hdr_lines) + "\r\n"])
    if settings.PROXY_URL and settings.PROXY_URL.startswith(("http://", "https://")):
        cmd.extend(["-http_proxy", settings.PROXY_URL])
    cmd.append(stream_url)

    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=10, encoding="utf-8", errors="replace")
        if proc.returncode != 0 or not proc.stdout.strip():
            return None
        probe = json.loads(proc.stdout)
    except Exception:
        return None

    fmt = probe.get("format") or {}
    streams = probe.get("streams") or []
    try:
        dur = float(fmt.get("duration") or 0.0)
    except (TypeError, ValueError):
        dur = 0.0
    if dur <= 0.05:
        return None
    v_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    a_stream = next((s for s in streams if s.get("codec_type") == "audio"), None)
    return {
        "duration": round(dur, 2),
        "has_video": v_stream is not None,
        "has_audio": a_stream is not None,
        "width": v_stream.get("width") if v_stream else None,
        "height": v_stream.get("height") if v_stream else None,
    }
