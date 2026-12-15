from __future__ import annotations

import subprocess
import sys
import threading

from .config import settings

_LOCK = threading.Lock()
_PROBED = False
_DETECTED_ENCODER: str | None = None

_ENCODER_FLAGS: dict[str, list[str]] = {
    "h264_nvenc": ["-c:v", "h264_nvenc", "-preset", "p4", "-rc", "vbr", "-cq", "19", "-b:v", "0", "-pix_fmt", "yuv420p"],
    "h264_qsv": ["-c:v", "h264_qsv", "-preset", "medium", "-global_quality", "20", "-pix_fmt", "nv12"],
    "h264_amf": ["-c:v", "h264_amf", "-quality", "balanced", "-rc", "cqp", "-qp_i", "19", "-qp_p", "19", "-pix_fmt", "yuv420p"],
    "h264_videotoolbox": ["-c:v", "h264_videotoolbox", "-q:v", "68", "-allow_sw", "1", "-pix_fmt", "yuv420p"],
    "libx264": ["-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p"],
}

_SHORT_ALIASES: dict[str, str] = {
    "nvenc": "h264_nvenc",
    "h264_nvenc": "h264_nvenc",
    "qsv": "h264_qsv",
    "h264_qsv": "h264_qsv",
    "amf": "h264_amf",
    "h264_amf": "h264_amf",
    "videotoolbox": "h264_videotoolbox",
    "h264_videotoolbox": "h264_videotoolbox",
}


def _candidate_encoders() -> list[str]:
    mode = settings.HW_ACCEL
    if mode in ("cpu", "off", "false", "0", "none", "libx264"):
        return []
    if mode in _SHORT_ALIASES:
        return [_SHORT_ALIASES[mode]]
    if sys.platform == "darwin":
        return ["h264_videotoolbox"]
    return ["h264_nvenc", "h264_qsv", "h264_amf"]


def _probe_single_encoder(encoder: str) -> bool:
    """Run a tiny 1-frame dummy encode to confirm real GPU driver availability."""
    args = _ENCODER_FLAGS.get(encoder)
    if not args:
        return False
    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "lavfi",
        "-i",
        "color=c=black:s=256x256:d=0.1",
        "-frames:v",
        "1",
        *args,
        "-f",
        "null",
        "-",
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, text=True, timeout=8, encoding="utf-8", errors="replace")
        return proc.returncode == 0
    except Exception:
        return False


def detect_hw_video_encoder(force_reprobe: bool = False) -> str | None:
    """Detect and cache the best working GPU H.264 encoder, or None for CPU fallback."""
    global _PROBED, _DETECTED_ENCODER
    with _LOCK:
        if _PROBED and not force_reprobe:
            return _DETECTED_ENCODER
        found: str | None = None
        for enc in _candidate_encoders():
            if _probe_single_encoder(enc):
                found = enc
                break
        _DETECTED_ENCODER = found
        _PROBED = True
        return _DETECTED_ENCODER


def build_video_encode_args(encoder: str | None) -> list[str]:
    """Return FFmpeg video + audio flags for the selected encoder or libx264 CPU."""
    enc_key = encoder if encoder in _ENCODER_FLAGS else "libx264"
    return [
        "-vf",
        "scale=trunc(iw/2)*2:trunc(ih/2)*2",
        *_ENCODER_FLAGS[enc_key],
        "-fps_mode",
        "cfr",
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-ar",
        "48000",
        "-movflags",
        "+faststart",
        "-avoid_negative_ts",
        "make_zero",
    ]


def get_active_video_encoder_label() -> str:
    enc = detect_hw_video_encoder()
    return enc or "libx264 (CPU)"
