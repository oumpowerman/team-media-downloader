from __future__ import annotations

import json
import subprocess
import threading
import time
from pathlib import Path
from typing import Any, Callable

from .config import settings
from .hw_accel import build_video_encode_args, detect_hw_video_encoder
from .media_inspector import _extract_stream_sources, format_timestamp_tag

_FFMPEG_SEM = threading.BoundedSemaphore(settings.MAX_FFMPEG_CONCURRENCY)


def _acquire_ffmpeg_slot(
    progress_cb: Callable[[float, str], None],
    cancel_check: Callable[[], bool],
    seg_idx: int,
    seg_total: int,
    tag: str,
) -> None:
    """Acquire a global FFmpeg encode slot cleanly while honoring cancellation."""
    notified = False
    waited = 0.0
    base_pct = (seg_idx / max(1, seg_total)) * 95.0
    while not _FFMPEG_SEM.acquire(timeout=0.25):
        if cancel_check():
            raise InterruptedError("Download cancelled by user")
        waited += 0.25
        if not notified and waited >= 0.5:
            notified = True
            progress_cb(
                min(95.0, base_pct),
                f"Queued for FFmpeg encode slot ({seg_idx + 1}/{seg_total} · {tag})...",
            )


def _format_ffmpeg_headers(headers: dict[str, str] | None) -> str:
    if not headers:
        return ""
    lines = []
    for k, v in headers.items():
        if k.lower() in ("host", "accept-encoding", "content-length"):
            continue
        clean_v = str(v).replace("\r", "").replace("\n", "")
        lines.append(f"{k}: {clean_v}")
    return "\r\n".join(lines) + ("\r\n" if lines else "")


def verify_media_file(
    file_path: Path,
    expect_audio_only: bool = False,
    expected_duration: float | None = None,
) -> dict[str, Any]:
    """Automated ffprobe QA gate: verify streams, codec, non-zero size, and duration."""
    if not file_path.is_file() or file_path.stat().st_size < 512:
        raise RuntimeError(f"QA failed: output file '{file_path.name}' is missing or empty")

    cmd = [
        "ffprobe",
        "-v",
        "error",
        "-print_format",
        "json",
        "-show_format",
        "-show_streams",
        str(file_path),
    ]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=20, encoding="utf-8", errors="replace")
    if proc.returncode != 0 or not proc.stdout.strip():
        raise RuntimeError(f"QA failed: ffprobe could not read '{file_path.name}'")

    try:
        probe = json.loads(proc.stdout)
    except json.JSONDecodeError as exc:
        raise RuntimeError(f"QA failed: invalid ffprobe output for '{file_path.name}'") from exc

    streams = probe.get("streams") or []
    fmt = probe.get("format") or {}
    has_video = any(s.get("codec_type") == "video" for s in streams)
    has_audio = any(s.get("codec_type") == "audio" for s in streams)

    if expect_audio_only and not has_audio:
        raise RuntimeError(f"QA failed: '{file_path.name}' has no audio stream")
    if not expect_audio_only and not has_video:
        raise RuntimeError(f"QA failed: '{file_path.name}' has no video stream")

    try:
        actual_dur = float(fmt.get("duration") or 0.0)
    except (TypeError, ValueError):
        actual_dur = 0.0
    if actual_dur <= 0.05:
        raise RuntimeError(f"QA failed: '{file_path.name}' has zero duration")

    if expected_duration is not None and expected_duration >= 1.0:
        min_acceptable = min(0.5, expected_duration * 0.2)
        if actual_dur < min_acceptable:
            raise RuntimeError(
                f"QA failed: '{file_path.name}' duration ({actual_dur:.1f}s) much shorter than requested ({expected_duration:.1f}s)"
            )

    video_stream = next((s for s in streams if s.get("codec_type") == "video"), None)
    return {
        "duration": round(actual_dur, 2),
        "has_video": has_video,
        "has_audio": has_audio,
        "vcodec": video_stream.get("codec_name") if video_stream else None,
        "pix_fmt": video_stream.get("pix_fmt") if video_stream else None,
        "width": video_stream.get("width") if video_stream else None,
        "height": video_stream.get("height") if video_stream else None,
    }


def _build_ffmpeg_input_args(
    source_url: str,
    headers: dict[str, str] | None,
    start_s: float,
    duration_s: float | None,
) -> list[str]:
    args: list[str] = []
    is_http = source_url.startswith("http://") or source_url.startswith("https://")
    if is_http:
        args.extend(["-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5"])
        hdr_blob = _format_ffmpeg_headers(headers)
        if hdr_blob:
            args.extend(["-headers", hdr_blob])
        if settings.PROXY_URL and settings.PROXY_URL.startswith(("http://", "https://")):
            args.extend(["-http_proxy", settings.PROXY_URL])
    if start_s > 0.0:
        args.extend(["-ss", f"{start_s:.3f}"])
    if duration_s is not None and duration_s > 0.0:
        args.extend(["-t", f"{duration_s:.3f}"])
    args.extend(["-i", source_url])
    return args


def ffmpeg_cut_segment(
    inputs: list[tuple[str, dict[str, str]]],
    start_s: float,
    end_s: float,
    out_path: Path,
    is_mp3: bool,
    seg_idx: int,
    seg_total: int,
    progress_cb: Callable[[float, str], None],
    cancel_check: Callable[[], bool],
    full_file: bool = False,
) -> None:
    """
    Enterprise Single-Pass FFmpeg cutter & H.264 normalizer:
    - Fast input seeking (-ss before -i) so only the requested segment is fetched
    - Auto GPU acceleration (NVENC / QSV / AMF / VideoToolbox) with instant CPU (libx264) fallback
    - Broadcast / NLE-safe encoding: H.264 yuv420p CFR + AAC 48kHz +faststart
    - Real-time progress via -progress pipe:1 (out_time_us)
    - Non-blocking stderr drain + stall watchdog + immediate cancellation
    """
    duration_s = max(0.1, end_s - start_s)
    tag = "H.264 Compatibility" if full_file else f"{format_timestamp_tag(start_s)}-{format_timestamp_tag(end_s)}"
    base_pct = (seg_idx / max(1, seg_total)) * 95.0
    span = 95.0 / max(1, seg_total)

    def _run_cut_pass(hw_encoder: str | None) -> None:
        cmd: list[str] = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
        for src_url, hdrs in inputs:
            cmd.extend(
                _build_ffmpeg_input_args(
                    src_url,
                    hdrs,
                    0.0 if full_file else start_s,
                    None if full_file else duration_s,
                )
            )

        if len(inputs) >= 2:
            cmd.extend(["-map", "0:v:0", "-map", "1:a:0?"])

        if is_mp3:
            cmd.extend(["-vn", "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "48000"])
        else:
            cmd.extend(build_video_encode_args(hw_encoder))

        cmd.extend(["-progress", "pipe:1", "-nostats", str(out_path)])
        mode_tag = "MP3" if is_mp3 else (hw_encoder or "CPU")

        _acquire_ffmpeg_slot(progress_cb, cancel_check, seg_idx, seg_total, tag)
        try:
            proc = subprocess.Popen(
                cmd,
                stdout=subprocess.PIPE,
                stderr=subprocess.PIPE,
                text=True,
                encoding="utf-8",
                errors="replace",
            )

            stderr_chunks: list[str] = []

            def _drain_stderr() -> None:
                if proc.stderr:
                    try:
                        stderr_chunks.append(proc.stderr.read())
                    except Exception:
                        pass

            stderr_thread = threading.Thread(target=_drain_stderr, daemon=True)
            stderr_thread.start()

            hard_timeout = max(120.0, duration_s * 6.0)
            started_wall = time.monotonic()
            timed_out = threading.Event()
            stop_watchdog = threading.Event()

            def _watchdog() -> None:
                while not stop_watchdog.wait(1.0):
                    if cancel_check():
                        try:
                            proc.terminate()
                        except Exception:
                            pass
                        return
                    if time.monotonic() - started_wall > hard_timeout:
                        timed_out.set()
                        try:
                            proc.kill()
                        except Exception:
                            pass
                        return

            watchdog_thread = threading.Thread(target=_watchdog, daemon=True)
            watchdog_thread.start()

            try:
                assert proc.stdout is not None
                for line in proc.stdout:
                    if cancel_check():
                        proc.terminate()
                        try:
                            proc.wait(timeout=3)
                        except subprocess.TimeoutExpired:
                            proc.kill()
                        raise InterruptedError("Download cancelled by user")

                    line = line.strip()
                    if line.startswith("out_time_us="):
                        raw_val = line.split("=", 1)[1].strip()
                        if raw_val.lstrip("-").isdigit():
                            out_sec = max(0.0, int(raw_val) / 1_000_000.0)
                            local_pct = min(99.0, (out_sec / duration_s) * 100.0)
                            overall = min(96.0, base_pct + (local_pct / 100.0) * span)
                            progress_cb(
                                overall,
                                f"Cutting & encoding clip {seg_idx + 1}/{seg_total} [{mode_tag}] ({tag}) · {int(local_pct)}%",
                            )
                ret = proc.wait()
                stderr_thread.join(timeout=2.0)
                if timed_out.is_set():
                    raise RuntimeError(f"FFmpeg timed out after {int(hard_timeout)}s on {tag}")
                if cancel_check():
                    raise InterruptedError("Download cancelled by user")
                if ret != 0:
                    err_msg = "".join(stderr_chunks).strip()[:240]
                    raise RuntimeError(f"FFmpeg exited with code {ret}: {err_msg}")
            finally:
                stop_watchdog.set()
                if proc.poll() is None:
                    proc.kill()
        finally:
            _FFMPEG_SEM.release()

    hw_encoder = None if is_mp3 else detect_hw_video_encoder()
    if hw_encoder:
        try:
            _run_cut_pass(hw_encoder)
            return
        except InterruptedError:
            raise
        except RuntimeError:
            out_path.unlink(missing_ok=True)
            progress_cb(
                base_pct,
                f"GPU ({hw_encoder}) unavailable for clip {seg_idx + 1}/{seg_total}, switching to CPU (libx264)...",
            )

    _run_cut_pass(None)


def ffmpeg_normalize_h264_in_place(
    file_path: Path,
    duration_s: float,
    progress_cb: Callable[[float, str], None],
    cancel_check: Callable[[], bool],
) -> dict[str, Any]:
    """Transcode non-universal codecs (e.g., HEVC/AV1 on TikTok) into H.264 yuv420p CFR for universal playback."""
    tmp_path = file_path.with_name(f"_h264_{file_path.stem}.mp4")
    try:
        ffmpeg_cut_segment(
            inputs=[(str(file_path), {})],
            start_s=0.0,
            end_s=max(0.5, float(duration_s or 1.0)),
            out_path=tmp_path,
            is_mp3=False,
            seg_idx=0,
            seg_total=1,
            progress_cb=lambda p, m: progress_cb(
                max(75.0, min(97.0, 75.0 + (p / 100.0) * 22.0)),
                m.replace("Cutting & encoding clip 1/1", "Converting to universal H.264"),
            ),
            cancel_check=cancel_check,
            full_file=True,
        )
        qa = verify_media_file(tmp_path, expect_audio_only=False)
        target_mp4 = file_path.with_suffix(".mp4")
        tmp_path.replace(target_mp4)
        if target_mp4 != file_path and file_path.exists():
            file_path.unlink(missing_ok=True)
        return qa
    finally:
        tmp_path.unlink(missing_ok=True)


def ffmpeg_concat_segments(
    segment_paths: list[Path],
    out_path: Path,
    is_mp3: bool,
) -> None:
    """Losslessly hard-cut concatenate normalized H.264 CFR / MP3 clips in custom order."""
    if not segment_paths:
        raise RuntimeError("No segments to concatenate")
    work_dir = out_path.parent
    list_file = work_dir / "_concat_list.txt"
    lines = []
    for p in segment_paths:
        escaped = p.name.replace("'", "'\\''")
        lines.append(f"file '{escaped}'")
    list_file.write_text("\n".join(lines) + "\n", encoding="utf-8")

    cmd = [
        "ffmpeg",
        "-y",
        "-hide_banner",
        "-loglevel",
        "error",
        "-f",
        "concat",
        "-safe",
        "0",
        "-i",
        list_file.name,
        "-c",
        "copy",
    ]
    if not is_mp3:
        cmd.extend(["-movflags", "+faststart"])
    cmd.append(out_path.name)

    try:
        proc = subprocess.run(
            cmd,
            cwd=str(work_dir),
            capture_output=True,
            text=True,
            timeout=180,
            encoding="utf-8",
            errors="replace",
        )
        if proc.returncode != 0:
            # Fallback to normalized re-encode concat if mixed GPU/CPU stream headers clash
            out_path.unlink(missing_ok=True)
            re_cmd = [
                "ffmpeg",
                "-y",
                "-hide_banner",
                "-loglevel",
                "error",
                "-f",
                "concat",
                "-safe",
                "0",
                "-i",
                list_file.name,
            ]
            if is_mp3:
                re_cmd.extend(["-vn", "-c:a", "libmp3lame", "-b:a", "192k", "-ar", "48000"])
            else:
                re_cmd.extend(build_video_encode_args(None))
            re_cmd.append(out_path.name)
            re_proc = subprocess.run(
                re_cmd,
                cwd=str(work_dir),
                capture_output=True,
                text=True,
                timeout=300,
                encoding="utf-8",
                errors="replace",
            )
            if re_proc.returncode != 0:
                raise RuntimeError(f"FFmpeg concat failed: {re_proc.stderr.strip()[:240]}")
    finally:
        list_file.unlink(missing_ok=True)


def grab_hd_snapshot(
    url: str,
    timestamp_sec: float,
    out_path: Path,
) -> dict[str, Any]:
    """Capture a single high-resolution still frame (JPEG) at timestamp_sec without downloading the full video."""
    ts = max(0.0, float(timestamp_sec))
    meta = _extract_stream_sources(url, "bestvideo[ext=mp4]/bestvideo/best[ext=mp4]/best")
    inputs: list[tuple[str, dict[str, str]]] = meta.get("inputs") or []
    if not inputs:
        raise RuntimeError("Could not resolve direct video stream for snapshot")

    dur = meta.get("duration")
    if isinstance(dur, (int, float)) and dur > 0:
        ts = min(ts, max(0.0, float(dur) - 0.05))

    src_url, hdrs = inputs[0]
    cmd = ["ffmpeg", "-y", "-hide_banner", "-loglevel", "error"]
    if src_url.startswith(("http://", "https://")):
        cmd.extend(["-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_delay_max", "5"])
        hdr_blob = _format_ffmpeg_headers(hdrs)
        if hdr_blob:
            cmd.extend(["-headers", hdr_blob])
        if settings.PROXY_URL and settings.PROXY_URL.startswith(("http://", "https://")):
            cmd.extend(["-http_proxy", settings.PROXY_URL])
    cmd.extend(["-ss", f"{ts:.3f}", "-i", src_url, "-frames:v", "1", "-q:v", "2", str(out_path)])

    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=45, encoding="utf-8", errors="replace")
    if proc.returncode != 0 or not out_path.is_file() or out_path.stat().st_size < 512:
        raise RuntimeError(f"Snapshot capture failed: {proc.stderr.strip()[:200] or 'empty frame'}")

    return {
        "title": meta.get("title") or "snapshot",
        "timestamp": round(ts, 2),
        "size_bytes": out_path.stat().st_size,
    }


def _write_credits_file(
    job_dir: Path,
    url: str,
    platform: str,
    title: str,
    uploader: str,
    upload_date: str,
    clip_records: list[dict[str, Any]],
    is_mp3: bool,
) -> Path:
    """Generate a UTF-8 news source citation file (credits.txt)."""
    platform_names = {
        "tiktok": "TikTok",
        "youtube": "YouTube",
        "facebook": "Facebook",
        "instagram": "Instagram",
        "twitter": "X (Twitter)",
        "other": "Web",
    }
    p_name = platform_names.get(platform, platform.capitalize())
    source_handle = uploader or "Unknown Creator"

    lines = [
        "=== NEWS FOOTAGE SOURCE CREDIT ===",
        f"Thai Credit : ขอบคุณคลิปจาก: {p_name} / {source_handle}",
        f"EN Credit   : Credit: {p_name} / {source_handle}",
        "",
        f"Platform    : {p_name}",
        f"Channel     : {source_handle}",
        f"Title       : {title}",
    ]
    if upload_date:
        lines.append(f"Upload Date : {upload_date}")
    lines.append(f"Source URL  : {url}")
    lines.append(
        f"Encoding    : {'MP3 192kbps 48kHz' if is_mp3 else 'MP4 H.264 (yuv420p) CFR / AAC 192kbps 48kHz (Premiere/CapCut Ready)'}"
    )

    if clip_records:
        lines.append("")
        lines.append("=== EXPORTED CLIPS ===")
        for idx, rec in enumerate(clip_records, start=1):
            rng = rec.get("range_label") or "Full"
            dur = rec.get("duration")
            dur_str = f" ({dur:.1f}s)" if isinstance(dur, (int, float)) else ""
            lines.append(f"{idx}. {rec['filename']} | {rng}{dur_str}")

    credits_path = job_dir / "credits.txt"
    credits_path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return credits_path
