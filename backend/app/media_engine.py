from __future__ import annotations

import mimetypes
import threading
import zipfile
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Callable

import httpx
import yt_dlp
from yt_dlp.utils import download_range_func

from .config import settings
from .ffmpeg_ops import (
    _write_credits_file,
    ffmpeg_concat_segments,
    ffmpeg_cut_segment,
    ffmpeg_normalize_h264_in_place,
    grab_hd_snapshot,
    verify_media_file,
)
from .media_inspector import (
    _base_ytdlp_opts,
    _cache_info,
    _extract_stream_sources,
    _get_cached_info,
    _pick_preview_stream,
    detect_platform,
    format_clock,
    format_timestamp_tag,
    get_preview_stream,
    inspect_direct_video,
    inspect_media,
    invalidate_cached_info,
    normalize_labeled_segments,
    normalize_segments,
    parse_timestamp,
    register_preview_stream,
    sanitize_filename,
)

__all__ = [
    "OutputFile",
    "_cache_info",
    "_create_zip_bundle",
    "_extract_stream_sources",
    "_get_cached_info",
    "_pick_preview_stream",
    "_write_credits_file",
    "detect_platform",
    "download_images_job",
    "download_smart_batch_job",
    "download_video_job",
    "ffmpeg_concat_segments",
    "ffmpeg_cut_segment",
    "format_clock",
    "format_timestamp_tag",
    "get_preview_stream",
    "grab_hd_snapshot",
    "inspect_direct_video",
    "inspect_media",
    "invalidate_cached_info",
    "normalize_labeled_segments",
    "normalize_segments",
    "parse_timestamp",
    "register_preview_stream",
    "sanitize_filename",
    "verify_media_file",
]


@dataclass
class OutputFile:
    name: str
    path: Path
    size_bytes: int
    mime_type: str
    is_zip: bool = False


def _collect_new_files(directory: Path, exclude: set[str]) -> list[Path]:
    return sorted(
        [
            p
            for p in directory.iterdir()
            if p.is_file() and p.name not in exclude and not p.name.endswith(".part")
        ],
        key=lambda p: p.stat().st_mtime,
    )


def _create_zip_bundle(job_dir: Path, files: list[Path], base_name: str) -> OutputFile:
    zip_name = f"{sanitize_filename(base_name, 60)}_all.zip"
    zip_path = job_dir / zip_name
    with zipfile.ZipFile(zip_path, "w", compression=zipfile.ZIP_STORED) as zf:
        for file_path in files:
            zf.write(file_path, arcname=file_path.name)
    return OutputFile(
        name=zip_name,
        path=zip_path,
        size_bytes=zip_path.stat().st_size,
        mime_type="application/zip",
        is_zip=True,
    )


def _format_selector_for_id(format_id: str) -> tuple[str, bool]:
    """Return (yt-dlp format string, is_audio_mp3) prioritizing universal H.264 (avc1) up to 1080p."""
    if format_id == "audio_mp3":
        return "bestaudio/best", True
    if format_id.startswith("mp4_"):
        try:
            height = int(format_id.split("_", 1)[1])
            return (
                f"bestvideo[height<={height}][vcodec^=avc][ext=mp4]+bestaudio[ext=m4a]/"
                f"bestvideo[height<={height}][ext=mp4]+bestaudio[ext=m4a]/"
                f"bestvideo[height<={height}]+bestaudio/"
                f"best[height<={height}][vcodec^=avc]/"
                f"best[height<={height}]/best",
                False,
            )
        except ValueError:
            pass
    return (
        "bestvideo[ext=mp4]+bestaudio[ext=m4a]/"
        "bestvideo+bestaudio/"
        "best[ext=mp4]/best",
        False,
    )


def download_video_job(
    url: str,
    title: str,
    format_id: str,
    segments: list[tuple[float, float]],
    job_dir: Path,
    progress_cb: Callable[[float, str], None],
    cancel_check: Callable[[], bool],
    segment_mode: str = "separate",
    custom_filename: str = "",
    segment_labels: list[str] | None = None,
) -> tuple[str, list[OutputFile]]:
    """
    Enterprise video/audio & multi-segment download pipeline:
    1. Single extraction pass with 10-min cache reuse
    2. Parallel single-pass Broadcast/NLE-safe FFmpeg encoding (H.264 yuv420p CFR + AAC 48kHz +faststart)
    3. Real-time FFmpeg progress (-progress pipe:1) & Stall Watchdog
    4. Automated ffprobe QA gate with automatic yt-dlp fallback
    5. Optional Hard-Cut Concat mode + automatic news source credits.txt
    """
    fmt_selector, is_mp3 = _format_selector_for_id(format_id)
    ext = "mp3" if is_mp3 else "mp4"

    def _run_ytdlp_fallback(
        out_template: str,
        seg_range: tuple[float, float] | None,
        seg_idx: int,
        seg_total: int,
    ) -> None:
        if cancel_check():
            raise InterruptedError("Download cancelled by user")

        def _hook(d: dict[str, Any]) -> None:
            if cancel_check():
                raise InterruptedError("Download cancelled by user")
            status = d.get("status")
            base_pct = (seg_idx / seg_total) * 95.0
            span = 95.0 / seg_total
            if status == "downloading":
                total_bytes = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
                downloaded = d.get("downloaded_bytes") or 0
                local_pct = min(99.0, (downloaded / total_bytes) * 100.0) if total_bytes > 0 else 35.0
                label = f"Downloading clip {seg_idx + 1}/{seg_total}..." if seg_total > 1 else "Downloading..."
                progress_cb(min(96.0, base_pct + (local_pct / 100.0) * span * 0.9), label)
            elif status == "finished":
                label = f"Finalizing clip {seg_idx + 1}/{seg_total}..." if seg_total > 1 else "Merging / finalizing..."
                progress_cb(min(96.0, base_pct + span * 0.92), label)

        opts = _base_ytdlp_opts()
        opts.update(
            {
                "format": fmt_selector,
                "outtmpl": out_template,
                "progress_hooks": [_hook],
                "merge_output_format": "mp4" if not is_mp3 else None,
            }
        )
        if is_mp3:
            opts["postprocessors"] = [
                {
                    "key": "FFmpegExtractAudio",
                    "preferredcodec": "mp3",
                    "preferredquality": "192",
                }
            ]
        elif seg_range is not None:
            opts["postprocessor_args"] = {
                "ffmpeg": [
                    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "18",
                    "-fps_mode", "cfr", "-c:a", "aac", "-b:a", "192k", "-ar", "48000",
                    "-movflags", "+faststart",
                ]
            }

        if seg_range is not None:
            opts["download_ranges"] = download_range_func(None, [seg_range])
            opts["force_keyframes_at_cuts"] = True

        with yt_dlp.YoutubeDL(opts) as ydl:
            ydl.download([url])

    produced_paths: list[Path] = []
    clip_records: list[dict[str, Any]] = []
    seen_names: set[str] = set()
    meta: dict[str, Any] = {
        "inputs": [],
        "title": title,
        "uploader": "",
        "upload_date": "",
        "duration": None,
        "platform": detect_platform(url),
    }

    if segments:
        progress_cb(2.0, "Extracting stream metadata (single pass)...")
        try:
            meta = _extract_stream_sources(url, fmt_selector)
        except Exception:
            meta["inputs"] = []

        final_title = title or meta["title"] or "Untitled Video"
        base_name = custom_filename.strip() or final_title
        safe_title = sanitize_filename(base_name, 65)
        norm_segments = normalize_labeled_segments(
            segments, labels=segment_labels, max_duration=meta.get("duration")
        )
        if not norm_segments:
            raise RuntimeError("No valid time segments after clamping to video duration")

        total_segs = len(norm_segments)
        direct_inputs: list[tuple[str, dict[str, str]]] = meta.get("inputs") or []
        used_stems: set[str] = set()
        seg_tasks: list[tuple[int, float, float, str, str, Path, str]] = []

        for idx, (start_s, end_s, seg_label) in enumerate(norm_segments):
            tag = f"{format_timestamp_tag(start_s)}-{format_timestamp_tag(end_s)}"
            if seg_label:
                clean_lbl = sanitize_filename(seg_label, 40)
                out_stem = f"{safe_title}_{clean_lbl}"
            else:
                out_stem = f"{safe_title}_clip{idx + 1}_{tag}"
            if out_stem in used_stems:
                out_stem = f"{out_stem}_{idx + 1}"
            used_stems.add(out_stem)

            target_path = job_dir / f"{out_stem}.{ext}"
            range_label = (
                f"{seg_label} ({format_clock(start_s)} - {format_clock(end_s)})"
                if seg_label
                else f"{format_clock(start_s)} - {format_clock(end_s)}"
            )
            seg_tasks.append((idx, start_s, end_s, tag, out_stem, target_path, range_label))

        seg_pcts = [0.0] * total_segs
        prog_lock = threading.Lock()
        fallback_lock = threading.Lock()
        active_workers = min(settings.MAX_PARALLEL_SEGMENTS, total_segs) if direct_inputs else 1

        def _report_seg_progress(idx: int, local_pct: float, label: str) -> None:
            with prog_lock:
                seg_pcts[idx] = max(seg_pcts[idx], min(100.0, local_pct))
                overall = min(96.0, (sum(seg_pcts) / total_segs) * 0.95)
                progress_cb(overall, label)

        def _process_one_segment(
            task: tuple[int, float, float, str, str, Path, str],
        ) -> tuple[list[Path], list[dict[str, Any]]]:
            idx, start_s, end_s, tag, out_stem, target_path, range_label = task
            if cancel_check():
                raise InterruptedError("Download cancelled by user")

            def _seg_progress_adapter(pct: float, text: str) -> None:
                seg_span = 95.0 / total_segs
                seg_base = (idx / total_segs) * 95.0
                local_est = max(0.0, min(100.0, ((pct - seg_base) / max(0.01, seg_span)) * 100.0))
                status_msg = (
                    f"Cutting {total_segs} clips ({active_workers} parallel) · {int(sum(seg_pcts) / total_segs)}%"
                    if active_workers > 1
                    else text
                )
                _report_seg_progress(idx, local_est, status_msg)

            if direct_inputs:
                try:
                    ffmpeg_cut_segment(
                        inputs=direct_inputs,
                        start_s=start_s,
                        end_s=end_s,
                        out_path=target_path,
                        is_mp3=is_mp3,
                        seg_idx=idx,
                        seg_total=total_segs,
                        progress_cb=_seg_progress_adapter,
                        cancel_check=cancel_check,
                    )
                    qa_info = verify_media_file(
                        target_path,
                        expect_audio_only=is_mp3,
                        expected_duration=end_s - start_s,
                    )
                    _report_seg_progress(idx, 100.0, f"Clip {idx + 1}/{total_segs} ready")
                    return [target_path], [
                        {
                            "filename": target_path.name,
                            "range_label": range_label,
                            "duration": qa_info["duration"],
                        }
                    ]
                except InterruptedError:
                    raise
                except Exception:
                    invalidate_cached_info(url)
                    if target_path.exists():
                        target_path.unlink(missing_ok=True)

            with fallback_lock:
                if cancel_check():
                    raise InterruptedError("Download cancelled by user")
                out_tmpl = str(job_dir / f"{out_stem}.%(ext)s")
                _report_seg_progress(idx, 10.0, f"Fallback cutting clip {idx + 1}/{total_segs} ({tag})...")
                before_names = {p.name for p in job_dir.iterdir() if p.is_file()}
                _run_ytdlp_fallback(out_tmpl, (start_s, end_s), idx, total_segs)
                new_files = _collect_new_files(job_dir, before_names)
                if not new_files:
                    raise RuntimeError(f"Failed to produce output for clip #{idx + 1} ({range_label})")
                paths_out: list[Path] = []
                recs_out: list[dict[str, Any]] = []
                for p in new_files:
                    qa_info = verify_media_file(
                        p,
                        expect_audio_only=is_mp3,
                        expected_duration=end_s - start_s,
                    )
                    paths_out.append(p)
                    recs_out.append(
                        {
                            "filename": p.name,
                            "range_label": range_label,
                            "duration": qa_info["duration"],
                        }
                    )
                _report_seg_progress(idx, 100.0, f"Clip {idx + 1}/{total_segs} ready")
                return paths_out, recs_out

        if active_workers > 1:
            progress_cb(3.0, f"Cutting {total_segs} clips ({active_workers} parallel workers)...")
            with ThreadPoolExecutor(max_workers=active_workers) as pool:
                results = list(pool.map(_process_one_segment, seg_tasks))
        else:
            results = [_process_one_segment(task) for task in seg_tasks]

        for p_list, r_list in results:
            for p in p_list:
                seen_names.add(p.name)
                produced_paths.append(p)
            clip_records.extend(r_list)
    else:
        final_title = title or "Untitled Video"
        base_name = custom_filename.strip() or final_title
        safe_title = sanitize_filename(base_name, 65)
        out_tmpl = str(job_dir / f"{safe_title}.%(ext)s")
        progress_cb(5.0, "Starting download...")
        _run_ytdlp_fallback(out_tmpl, None, 0, 1)
        produced_paths = _collect_new_files(job_dir, seen_names)
        normalized_paths: list[Path] = []
        for p in produced_paths:
            qa_info = verify_media_file(p, expect_audio_only=is_mp3)
            final_p = p
            vcodec = (qa_info.get("vcodec") or "").lower()
            w = qa_info.get("width") or 0
            h = qa_info.get("height") or 0
            is_hd_or_smaller = (max(w, h) <= 1920) if (w and h) else True
            # Convert HEVC/AV1 <=1080p clips (e.g. TikTok HD) to H.264 so Windows/Mac native players never black-screen
            if not is_mp3 and vcodec in ("hevc", "h265", "av1") and is_hd_or_smaller:
                progress_cb(75.0, f"Converting {vcodec.upper()} -> universal H.264...")
                qa_info = ffmpeg_normalize_h264_in_place(
                    p,
                    duration_s=qa_info.get("duration") or 1.0,
                    progress_cb=progress_cb,
                    cancel_check=cancel_check,
                )
                final_p = p.with_suffix(".mp4")
            normalized_paths.append(final_p)
            clip_records.append(
                {
                    "filename": final_p.name,
                    "range_label": "Full Video" if not is_mp3 else "Full Audio",
                    "duration": qa_info["duration"],
                }
            )
        produced_paths = normalized_paths

    if not produced_paths:
        raise RuntimeError("Download finished but no output file was produced.")

    if segments and segment_mode == "concat" and len(produced_paths) >= 2:
        progress_cb(96.0, f"Joining {len(produced_paths)} clips into 1 video (Hard Cut)...")
        merged_name = f"{safe_title}_merged_{len(produced_paths)}clips.{ext}"
        merged_path = job_dir / merged_name
        expected_total_dur = sum(
            float(rec["duration"]) for rec in clip_records if isinstance(rec.get("duration"), (int, float))
        )
        ffmpeg_concat_segments(produced_paths, merged_path, is_mp3=is_mp3)
        merged_qa = verify_media_file(
            merged_path,
            expect_audio_only=is_mp3,
            expected_duration=expected_total_dur if expected_total_dur > 0 else None,
        )
        for p in produced_paths:
            p.unlink(missing_ok=True)
        produced_paths = [merged_path]
        clip_records.append(
            {
                "filename": merged_path.name,
                "range_label": f"MERGED ({len(clip_records)} clips · Hard Cut)",
                "duration": merged_qa["duration"],
            }
        )

    credits_path = _write_credits_file(
        job_dir=job_dir,
        url=url,
        platform=meta["platform"],
        title=final_title,
        uploader=meta.get("uploader") or "",
        upload_date=meta.get("upload_date") or "",
        clip_records=clip_records,
        is_mp3=is_mp3,
    )

    output_files: list[OutputFile] = []
    for p in produced_paths:
        mime, _ = mimetypes.guess_type(p.name)
        output_files.append(
            OutputFile(
                name=p.name,
                path=p,
                size_bytes=p.stat().st_size,
                mime_type=mime or "application/octet-stream",
                is_zip=False,
            )
        )

    output_files.append(
        OutputFile(
            name=credits_path.name,
            path=credits_path,
            size_bytes=credits_path.stat().st_size,
            mime_type="text/plain; charset=utf-8",
            is_zip=False,
        )
    )

    if len(produced_paths) >= 2:
        progress_cb(98.0, "Packaging ZIP bundle (clips + credits.txt)...")
        output_files.append(_create_zip_bundle(job_dir, [*produced_paths, credits_path], safe_title))

    progress_cb(100.0, "Completed (QA Verified)")
    return final_title, output_files


def download_images_job(
    title: str,
    image_urls: list[dict[str, Any]],
    job_dir: Path,
    progress_cb: Callable[[float, str], None],
    cancel_check: Callable[[], bool],
) -> tuple[str, list[OutputFile]]:
    """Download 1 or more images/media URLs and optionally create a ZIP bundle."""
    safe_title = sanitize_filename(title, 65)
    total = len(image_urls)
    if total == 0:
        raise RuntimeError("No media items selected")

    headers = {
        "User-Agent": (
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
            "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
        )
    }
    client_kwargs: dict[str, Any] = {"timeout": 45.0, "follow_redirects": True, "headers": headers}
    if settings.PROXY_URL:
        client_kwargs["proxy"] = settings.PROXY_URL

    produced_paths: list[Path] = []
    with httpx.Client(**client_kwargs) as client:
        for idx, item in enumerate(image_urls, start=1):
            if cancel_check():
                raise InterruptedError("Download cancelled by user")
            media_url = item["url"]
            ext = (item.get("ext") or "jpg").lower().lstrip(".")
            if ext not in ("jpg", "jpeg", "png", "webp", "gif", "mp4"):
                ext = "jpg"
            progress_cb(((idx - 1) / total) * 95.0, f"Downloading item {idx}/{total}...")
            resp = client.get(media_url)
            resp.raise_for_status()

            content_type = resp.headers.get("content-type", "").split(";")[0].strip().lower()
            guessed_ext = mimetypes.guess_extension(content_type)
            if guessed_ext:
                ext = guessed_ext.lstrip(".")
                if ext == "jpe":
                    ext = "jpg"

            filename = f"{safe_title}_{idx:02d}.{ext}" if total > 1 else f"{safe_title}.{ext}"
            out_path = job_dir / filename
            out_path.write_bytes(resp.content)
            produced_paths.append(out_path)

    output_files: list[OutputFile] = []
    for p in produced_paths:
        mime, _ = mimetypes.guess_type(p.name)
        output_files.append(
            OutputFile(
                name=p.name,
                path=p,
                size_bytes=p.stat().st_size,
                mime_type=mime or "application/octet-stream",
                is_zip=False,
            )
        )

    if len(produced_paths) >= 2:
        progress_cb(97.0, "Packaging ZIP bundle...")
        output_files.append(_create_zip_bundle(job_dir, produced_paths, safe_title))

    progress_cb(100.0, "Completed")
    return title, output_files


def download_smart_batch_job(
    url: str,
    format_id: str,
    job_dir: Path,
    progress_cb: Callable[[float, str], None],
    cancel_check: Callable[[], bool],
    filename_prefix: str = "",
) -> tuple[str, str, list[OutputFile]]:
    """
    Auto-detect whether a batch URL is a video or photo/carousel post,
    populate the inspection cache once, and execute the right downloader.
    Returns (final_title, resolved_media_type, output_files).
    """
    if cancel_check():
        raise InterruptedError("Download cancelled by user")

    progress_cb(3.0, "Inspecting URL...")
    info = inspect_media(url)
    if cancel_check():
        raise InterruptedError("Download cancelled by user")

    real_title = (info.get("title") or "").strip() or url
    prefix = filename_prefix.strip()
    custom_name = f"{prefix} {real_title}".strip() if prefix else ""

    if info.get("media_type") != "video" and info.get("items"):
        chosen_title = custom_name or real_title
        final_title, output_files = download_images_job(
            title=chosen_title,
            image_urls=info["items"],
            job_dir=job_dir,
            progress_cb=progress_cb,
            cancel_check=cancel_check,
        )
        return final_title, "images", output_files

    final_title, output_files = download_video_job(
        url=url,
        title=real_title,
        format_id=format_id,
        segments=[],
        job_dir=job_dir,
        progress_cb=progress_cb,
        cancel_check=cancel_check,
        segment_mode="separate",
        custom_filename=custom_name,
    )
    return final_title, "video", output_files
