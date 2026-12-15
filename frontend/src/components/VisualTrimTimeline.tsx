import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api } from "../api";
import type { Lang } from "../i18n";
import type { SegmentRange } from "../types";
import {
  computeRulerTicks,
  extractYoutubeIdFromUrl,
  formatTimecode,
  loadYouTubeIframeApi,
  parseTimeToSeconds,
  snapTimeToTargets,
  type YTPlayerInstance,
} from "./timelineUtils";
import { TimelinePreviewStage } from "./timeline/TimelinePreviewStage";
import { TimelineTrack, type TimelineDragMode } from "./timeline/TimelineTrack";
import { SegmentListPanel } from "./timeline/SegmentListPanel";

interface Props {
  lang: Lang;
  duration: number;
  thumbnail: string;
  previewUrl?: string | null;
  youtubeId?: string | null;
  sourceUrl?: string;
  customFilename?: string;
  segments: SegmentRange[];
  onChangeSegments: (next: SegmentRange[]) => void;
  onSnapshotNotice?: (msg: string, isErr?: boolean) => void;
}

const MAX_UNDO = 40;
const SEEK_THROTTLE_MS = 75;

function cloneSegments(list: SegmentRange[]): SegmentRange[] {
  return list.map((s) => ({ start: s.start, end: s.end, label: s.label || "" }));
}

function segmentsEqual(a: SegmentRange[], b: SegmentRange[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (
      a[i].start !== b[i].start ||
      a[i].end !== b[i].end ||
      (a[i].label || "") !== (b[i].label || "")
    ) {
      return false;
    }
  }
  return true;
}

export const VisualTrimTimeline: React.FC<Props> = ({
  lang,
  duration,
  thumbnail,
  previewUrl,
  youtubeId,
  sourceUrl,
  customFilename,
  segments,
  onChangeSegments,
  onSnapshotNotice,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const ytContainerRef = useRef<HTMLDivElement | null>(null);
  const ytPlayerRef = useRef<YTPlayerInstance | null>(null);
  const scrollViewportRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const segmentsRef = useRef<SegmentRange[]>(segments);
  segmentsRef.current = segments;
  const lastVideoSeekAtRef = useRef<number>(0);
  const pendingSeekTimeRef = useRef<number | null>(null);
  const pendingZoomAnchorRef = useRef<{ timeRatio: number; cursorX: number } | null>(null);

  const resolvedYoutubeId = useMemo(
    () => youtubeId || extractYoutubeIdFromUrl(sourceUrl),
    [youtubeId, sourceUrl]
  );

  const [currentTime, setCurrentTime] = useState(0);
  const [actualDuration, setActualDuration] = useState(Math.max(1, duration));
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [loopActive, setLoopActive] = useState(false);
  const [snapEnabled, setSnapEnabled] = useState(true);
  const [videoError, setVideoError] = useState(false);
  const [ytReady, setYtReady] = useState(false);
  const [ytError, setYtError] = useState(false);
  const [bufferedPct, setBufferedPct] = useState(0);

  const [zoom, setZoom] = useState(1);
  const [activeIndex, setActiveIndex] = useState<number | null>(segments.length > 0 ? 0 : null);
  const [draftIn, setDraftIn] = useState<number | null>(null);
  const [draftOut, setDraftOut] = useState<number | null>(null);
  const [dragMode, setDragMode] = useState<TimelineDragMode | null>(null);
  const [snapGuideSec, setSnapGuideSec] = useState<number | null>(null);
  const [hoverTime, setHoverTime] = useState<{ sec: number; pct: number } | null>(null);
  const [grabbingSnap, setGrabbingSnap] = useState(false);

  const [undoStack, setUndoStack] = useState<SegmentRange[][]>([]);
  const [redoStack, setRedoStack] = useState<SegmentRange[][]>([]);

  const useYoutubePlayer = Boolean(resolvedYoutubeId) && !ytError;
  const hasActivePlayer = useYoutubePlayer ? ytReady : Boolean(previewUrl) && !videoError;

  useEffect(() => {
    setActualDuration(Math.max(1, duration));
    setCurrentTime(0);
    setIsPlaying(false);
    setVideoError(false);
    setYtReady(false);
    setYtError(false);
    setDraftIn(null);
    setDraftOut(null);
    setZoom(1);
    setUndoStack([]);
    setRedoStack([]);
    setSnapGuideSec(null);
    setHoverTime(null);
  }, [duration, previewUrl, resolvedYoutubeId]);

  useLayoutEffect(() => {
    const anchor = pendingZoomAnchorRef.current;
    const vp = scrollViewportRef.current;
    if (!anchor || !vp) return;
    pendingZoomAnchorRef.current = null;
    const newContentWidth = vp.scrollWidth;
    const targetScrollLeft = anchor.timeRatio * newContentWidth - anchor.cursorX;
    vp.scrollLeft = Math.max(0, Math.min(vp.scrollWidth - vp.clientWidth, targetScrollLeft));
  }, [zoom]);

  useEffect(() => {
    const vp = scrollViewportRef.current;
    if (!vp) return;
    const onWheel = (e: WheelEvent) => {
      if (e.altKey) {
        e.preventDefault();
        const rect = vp.getBoundingClientRect();
        const cursorX = Math.max(0, Math.min(rect.width, e.clientX - rect.left));
        const contentWidth = Math.max(1, vp.scrollWidth);
        const timeRatio = Math.max(0, Math.min(1, (vp.scrollLeft + cursorX) / contentWidth));
        const factor = e.deltaY < 0 ? 1.24 : 1 / 1.24;
        setZoom((prev) => {
          const next = Math.max(1, Math.min(20, Math.round(prev * factor * 10) / 10));
          if (next !== prev) {
            pendingZoomAnchorRef.current = { timeRatio, cursorX };
          }
          return next;
        });
      } else if (e.shiftKey) {
        e.preventDefault();
        vp.scrollLeft += e.deltaY !== 0 ? e.deltaY : e.deltaX;
      }
    };
    vp.addEventListener("wheel", onWheel, { passive: false });
    return () => vp.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    if (!resolvedYoutubeId) return;
    let cancelled = false;
    setYtReady(false);
    setYtError(false);

    loadYouTubeIframeApi().then((YT) => {
      if (cancelled || !ytContainerRef.current) return;
      ytContainerRef.current.innerHTML = "";
      const mountNode = document.createElement("div");
      ytContainerRef.current.appendChild(mountNode);

      const player = new YT.Player(mountNode, {
        videoId: resolvedYoutubeId,
        width: "100%",
        height: "100%",
        playerVars: {
          controls: 0,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          enablejsapi: 1,
          origin: window.location.origin,
        },
        events: {
          onReady: (e) => {
            if (cancelled) return;
            ytPlayerRef.current = e.target;
            setYtReady(true);
            const d = e.target.getDuration();
            if (Number.isFinite(d) && d > 0) setActualDuration(d);
          },
          onStateChange: (e) => {
            if (cancelled) return;
            setIsPlaying(e.data === 1);
          },
          onError: () => {
            if (cancelled) return;
            setYtError(true);
            setYtReady(false);
          },
        },
      });
      ytPlayerRef.current = player;
    });

    return () => {
      cancelled = true;
      try {
        ytPlayerRef.current?.destroy();
      } catch {
        // ignore
      }
      ytPlayerRef.current = null;
    };
  }, [resolvedYoutubeId]);

  const parsedSegments = useMemo(
    () =>
      segments.map((seg) => {
        const s = parseTimeToSeconds(seg.start);
        const e = parseTimeToSeconds(seg.end);
        const valid = s !== null && e !== null && e > s;
        return {
          startSec: s ?? 0,
          endSec: e ?? 0,
          valid,
        };
      }),
    [segments]
  );

  const commitSegmentsChange = useCallback(
    (next: SegmentRange[]) => {
      const snapshot = cloneSegments(segmentsRef.current);
      if (segmentsEqual(snapshot, next)) return;
      setUndoStack((prev) => [...prev.slice(-(MAX_UNDO - 1)), snapshot]);
      setRedoStack([]);
      onChangeSegments(next);
    },
    [onChangeSegments]
  );

  const handleUndo = useCallback(() => {
    setUndoStack((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      const currentSnap = cloneSegments(segmentsRef.current);
      setRedoStack((r) => [...r.slice(-(MAX_UNDO - 1)), currentSnap]);
      onChangeSegments(previous);
      setActiveIndex((idx) => (idx !== null && idx >= previous.length ? Math.max(0, previous.length - 1) : idx));
      return prev.slice(0, -1);
    });
  }, [onChangeSegments]);

  const handleRedo = useCallback(() => {
    setRedoStack((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[prev.length - 1];
      const currentSnap = cloneSegments(segmentsRef.current);
      setUndoStack((u) => [...u.slice(-(MAX_UNDO - 1)), currentSnap]);
      onChangeSegments(next);
      return prev.slice(0, -1);
    });
  }, [onChangeSegments]);

  const applyVideoSeek = useCallback(
    (clamped: number) => {
      if (useYoutubePlayer && ytPlayerRef.current && ytReady) {
        try {
          ytPlayerRef.current.seekTo(clamped, true);
        } catch {
          // ignore
        }
        return;
      }
      if (videoRef.current && !videoError) {
        try {
          videoRef.current.currentTime = clamped;
        } catch {
          // ignore
        }
      }
    },
    [useYoutubePlayer, ytReady, videoError]
  );

  const seekTo = useCallback(
    (timeSec: number, immediate = true) => {
      const clamped = Math.max(0, Math.min(actualDuration, timeSec));
      setCurrentTime(clamped);
      pendingSeekTimeRef.current = clamped;

      const now = performance.now();
      if (immediate || now - lastVideoSeekAtRef.current >= SEEK_THROTTLE_MS) {
        lastVideoSeekAtRef.current = now;
        applyVideoSeek(clamped);
      }
    },
    [actualDuration, applyVideoSeek]
  );

  useEffect(() => {
    if (!useYoutubePlayer || !ytReady || !isPlaying || dragMode) return;
    const timer = window.setInterval(() => {
      const p = ytPlayerRef.current;
      if (!p) return;
      try {
        const t = p.getCurrentTime();
        if (Number.isFinite(t)) {
          setCurrentTime(t);
          if (loopActive && activeIndex !== null) {
            const active = parsedSegments[activeIndex];
            if (active?.valid && t >= active.endSec) {
              p.seekTo(active.startSec, true);
              setCurrentTime(active.startSec);
            }
          }
        }
      } catch {
        // ignore
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [useYoutubePlayer, ytReady, isPlaying, dragMode, loopActive, activeIndex, parsedSegments]);

  const togglePlay = useCallback(() => {
    if (useYoutubePlayer && ytPlayerRef.current && ytReady) {
      try {
        if (isPlaying) ytPlayerRef.current.pauseVideo();
        else ytPlayerRef.current.playVideo();
      } catch {
        // ignore
      }
      return;
    }
    const vid = videoRef.current;
    if (!vid || videoError || !previewUrl) return;
    if (vid.paused) void vid.play().catch(() => {});
    else vid.pause();
  }, [useYoutubePlayer, ytReady, isPlaying, previewUrl, videoError]);

  const handleSpeedChange = (rate: number) => {
    setPlaybackRate(rate);
    if (useYoutubePlayer && ytPlayerRef.current && ytReady) {
      try {
        ytPlayerRef.current.setPlaybackRate(rate);
      } catch {
        // ignore
      }
    }
    if (videoRef.current) videoRef.current.playbackRate = rate;
  };

  const toggleMute = () => {
    setIsMuted((prev) => {
      const next = !prev;
      if (useYoutubePlayer && ytPlayerRef.current && ytReady) {
        try {
          if (next) ytPlayerRef.current.mute();
          else ytPlayerRef.current.unMute();
        } catch {
          // ignore
        }
      }
      if (videoRef.current) videoRef.current.muted = next;
      return next;
    });
  };

  const handleMarkIn = useCallback(() => {
    const t = Math.round(currentTime * 10) / 10;
    setDraftIn(t);
    if (draftOut !== null && draftOut <= t) setDraftOut(null);
  }, [currentTime, draftOut]);

  const handleMarkOut = useCallback(() => {
    const t = Math.round(currentTime * 10) / 10;
    if (draftIn !== null && t <= draftIn) {
      setDraftOut(draftIn);
      setDraftIn(t);
    } else {
      setDraftOut(t);
    }
  }, [currentTime, draftIn]);

  const canCommitDraft = draftIn !== null && draftOut !== null && draftOut > draftIn + 0.1;

  const commitDraftSegment = useCallback(() => {
    if (!canCommitDraft || draftIn === null || draftOut === null) return;
    const newSeg: SegmentRange = {
      start: formatTimecode(draftIn, draftIn % 1 !== 0),
      end: formatTimecode(draftOut, draftOut % 1 !== 0),
    };
    const next = [...segmentsRef.current, newSeg];
    commitSegmentsChange(next);
    setActiveIndex(next.length - 1);
    setDraftIn(null);
    setDraftOut(null);
  }, [canCommitDraft, draftIn, draftOut, commitSegmentsChange]);

  const playSegment = (idx: number) => {
    const parsed = parsedSegments[idx];
    if (!parsed?.valid) return;
    setActiveIndex(idx);
    seekTo(parsed.startSec, true);
    if (useYoutubePlayer && ytPlayerRef.current && ytReady) {
      try {
        ytPlayerRef.current.playVideo();
      } catch {
        // ignore
      }
      return;
    }
    if (videoRef.current && previewUrl && !videoError) {
      void videoRef.current.play().catch(() => {});
    }
  };

  const updateSegmentText = (idx: number, field: "start" | "end" | "label", value: string) => {
    commitSegmentsChange(segments.map((s, i) => (i === idx ? { ...s, [field]: value } : s)));
  };

  const handleGrabSnapshot = useCallback(async () => {
    if (!sourceUrl || grabbingSnap) return;
    setGrabbingSnap(true);
    try {
      const savedName = await api.grabSnapshot({
        url: sourceUrl,
        timestamp_sec: currentTime,
        filename_base: customFilename || "",
      });
      onSnapshotNotice?.(
        lang === "th" ? `แคปภาพนิ่ง HD แล้ว: ${savedName}` : `Captured HD frame: ${savedName}`
      );
    } catch (err) {
      onSnapshotNotice?.(
        err instanceof Error ? err.message : "Failed to capture HD frame",
        true
      );
    } finally {
      setGrabbingSnap(false);
    }
  }, [sourceUrl, grabbingSnap, currentTime, customFilename, onSnapshotNotice, lang]);

  const removeSegment = useCallback(
    (idx: number) => {
      if (segmentsRef.current.length <= 1) return;
      const next = segmentsRef.current.filter((_, i) => i !== idx);
      commitSegmentsChange(next);
      setActiveIndex((cur) => {
        if (cur === idx) return next.length > 0 ? Math.min(idx, next.length - 1) : null;
        if (cur !== null && cur > idx) return cur - 1;
        return cur;
      });
    },
    [commitSegmentsChange]
  );

  const moveSegmentOrder = (idx: number, delta: -1 | 1) => {
    const target = idx + delta;
    if (target < 0 || target >= segments.length) return;
    const next = [...segments];
    [next[idx], next[target]] = [next[target], next[idx]];
    commitSegmentsChange(next);
    setActiveIndex(target);
  };

  const handleTimeUpdate = () => {
    const vid = videoRef.current;
    if (!vid || dragMode) return;
    const t = vid.currentTime;
    setCurrentTime(t);

    if (vid.buffered.length > 0 && actualDuration > 0) {
      const endBuf = vid.buffered.end(vid.buffered.length - 1);
      setBufferedPct(Math.min(100, (endBuf / actualDuration) * 100));
    }

    if (loopActive && activeIndex !== null) {
      const active = parsedSegments[activeIndex];
      if (active?.valid && t >= active.endSec) {
        vid.currentTime = active.startSec;
      }
    }
  };

  const timeFromClientX = useCallback(
    (clientX: number): number => {
      const el = trackRef.current;
      if (!el) return 0;
      const rect = el.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
      return ratio * actualDuration;
    },
    [actualDuration]
  );

  const getSnapThresholdSec = useCallback((): number => {
    const widthPx = trackRef.current?.getBoundingClientRect().width || 800;
    return (10 / widthPx) * actualDuration;
  }, [actualDuration]);

  useEffect(() => {
    if (!dragMode) return;
    const handleMove = (e: PointerEvent) => {
      const rawT = timeFromClientX(e.clientX);
      const bypassSnap = !snapEnabled || e.ctrlKey;
      const thresholdSec = getSnapThresholdSec();

      if (dragMode.kind === "playhead") {
        const targets: number[] = [0, actualDuration];
        for (const p of parsedSegments) {
          if (p.valid) targets.push(p.startSec, p.endSec);
        }
        const snapped = snapTimeToTargets(rawT, targets, thresholdSec * 0.8, bypassSnap);
        setSnapGuideSec(snapped.snappedTo);
        seekTo(Math.round(snapped.value * 10) / 10, false);
        return;
      }

      const idx = dragMode.index;
      const current = parsedSegments[idx];
      if (!current) return;

      const targets: number[] = [0, actualDuration, currentTime];
      parsedSegments.forEach((p, i) => {
        if (i !== idx && p.valid) targets.push(p.startSec, p.endSec);
      });

      if (dragMode.kind === "start") {
        const snapped = snapTimeToTargets(rawT, targets, thresholdSec, bypassSnap);
        const clamped = Math.round(Math.max(0, Math.min(snapped.value, current.endSec - 0.5)) * 10) / 10;
        setSnapGuideSec(snapped.snappedTo !== null && Math.abs(clamped - snapped.snappedTo) < 0.2 ? snapped.snappedTo : null);
        seekTo(clamped, false);
        onChangeSegments(
          segmentsRef.current.map((seg, i) =>
            i === idx ? { ...seg, start: formatTimecode(clamped, clamped % 1 !== 0) } : seg
          )
        );
      } else if (dragMode.kind === "end") {
        const snapped = snapTimeToTargets(rawT, targets, thresholdSec, bypassSnap);
        const clamped = Math.round(Math.min(actualDuration, Math.max(snapped.value, current.startSec + 0.5)) * 10) / 10;
        setSnapGuideSec(snapped.snappedTo !== null && Math.abs(clamped - snapped.snappedTo) < 0.2 ? snapped.snappedTo : null);
        seekTo(clamped, false);
        onChangeSegments(
          segmentsRef.current.map((seg, i) =>
            i === idx ? { ...seg, end: formatTimecode(clamped, clamped % 1 !== 0) } : seg
          )
        );
      } else if (dragMode.kind === "move") {
        const dur = dragMode.clipDurSec;
        let newStart = Math.max(0, Math.min(actualDuration - dur, rawT - dragMode.grabOffsetSec));
        let newEnd = newStart + dur;

        const snapIn = snapTimeToTargets(newStart, targets, thresholdSec, bypassSnap);
        const snapOut = snapTimeToTargets(newEnd, targets, thresholdSec, bypassSnap);
        let guide: number | null = null;

        if (snapIn.snappedTo !== null && snapOut.snappedTo !== null) {
          if (Math.abs(newStart - snapIn.snappedTo) <= Math.abs(newEnd - snapOut.snappedTo)) {
            newStart = Math.max(0, Math.min(actualDuration - dur, snapIn.snappedTo));
            guide = snapIn.snappedTo;
          } else {
            newStart = Math.max(0, Math.min(actualDuration - dur, snapOut.snappedTo - dur));
            guide = snapOut.snappedTo;
          }
        } else if (snapIn.snappedTo !== null) {
          newStart = Math.max(0, Math.min(actualDuration - dur, snapIn.snappedTo));
          guide = snapIn.snappedTo;
        } else if (snapOut.snappedTo !== null) {
          newStart = Math.max(0, Math.min(actualDuration - dur, snapOut.snappedTo - dur));
          guide = snapOut.snappedTo;
        }

        newStart = Math.round(newStart * 10) / 10;
        newEnd = Math.round(Math.min(actualDuration, newStart + dur) * 10) / 10;
        setSnapGuideSec(guide);
        seekTo(newStart, false);
        onChangeSegments(
          segmentsRef.current.map((seg, i) =>
            i === idx
              ? {
                  ...seg,
                  start: formatTimecode(newStart, newStart % 1 !== 0),
                  end: formatTimecode(newEnd, newEnd % 1 !== 0),
                }
              : seg
          )
        );
      }
    };

    const handleUp = () => {
      if (pendingSeekTimeRef.current !== null) {
        applyVideoSeek(pendingSeekTimeRef.current);
      }
      if (dragMode.kind !== "playhead" && !segmentsEqual(dragMode.initialSegments, segmentsRef.current)) {
        setUndoStack((prev) => [...prev.slice(-(MAX_UNDO - 1)), dragMode.initialSegments]);
        setRedoStack([]);
      }
      setSnapGuideSec(null);
      setDragMode(null);
    };

    window.addEventListener("pointermove", handleMove);
    window.addEventListener("pointerup", handleUp);
    return () => {
      window.removeEventListener("pointermove", handleMove);
      window.removeEventListener("pointerup", handleUp);
    };
  }, [
    dragMode,
    timeFromClientX,
    snapEnabled,
    getSnapThresholdSec,
    actualDuration,
    parsedSegments,
    currentTime,
    seekTo,
    applyVideoSeek,
    onChangeSegments,
  ]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if ((e.ctrlKey || e.metaKey) && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === "z" && !e.shiftKey) {
          e.preventDefault();
          handleUndo();
          return;
        }
        if (k === "y" || (k === "z" && e.shiftKey)) {
          e.preventDefault();
          handleRedo();
          return;
        }
        return;
      }

      if (e.altKey) return;

      if (e.code === "Space") {
        e.preventDefault();
        togglePlay();
      } else if (e.key === "i" || e.key === "I") {
        e.preventDefault();
        handleMarkIn();
      } else if (e.key === "o" || e.key === "O") {
        e.preventDefault();
        handleMarkOut();
      } else if (e.key === "Enter" && canCommitDraft) {
        e.preventDefault();
        commitDraftSegment();
      } else if (e.key === "Delete" || e.key === "Backspace") {
        if (activeIndex !== null && segmentsRef.current.length > 1) {
          e.preventDefault();
          removeSegment(activeIndex);
        }
      } else if (e.key === "ArrowLeft") {
        e.preventDefault();
        seekTo(currentTime - (e.shiftKey ? 5 : 1), true);
      } else if (e.key === "ArrowRight") {
        e.preventDefault();
        seekTo(currentTime + (e.shiftKey ? 5 : 1), true);
      } else if (e.key === ",") {
        e.preventDefault();
        seekTo(currentTime - 0.04, true);
      } else if (e.key === ".") {
        e.preventDefault();
        seekTo(currentTime + 0.04, true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    handleUndo,
    handleRedo,
    togglePlay,
    handleMarkIn,
    handleMarkOut,
    canCommitDraft,
    commitDraftSegment,
    activeIndex,
    removeSegment,
    seekTo,
    currentTime,
  ]);

  const rulerTicks = useMemo(() => computeRulerTicks(actualDuration, zoom), [actualDuration, zoom]);

  const totalSelectedSeconds = useMemo(
    () =>
      parsedSegments.reduce(
        (acc, seg) => (seg.valid ? acc + (seg.endSec - seg.startSec) : acc),
        0
      ),
    [parsedSegments]
  );

  const playheadPct = Math.min(100, Math.max(0, (currentTime / actualDuration) * 100));

  const adjustZoomAnchoredCenter = (delta: number) => {
    const vp = scrollViewportRef.current;
    if (vp) {
      const cursorX = vp.clientWidth / 2;
      const timeRatio = Math.max(0, Math.min(1, (vp.scrollLeft + cursorX) / Math.max(1, vp.scrollWidth)));
      pendingZoomAnchorRef.current = { timeRatio, cursorX };
    }
    setZoom((z) => Math.max(1, Math.min(20, Math.round((z + delta) * 10) / 10)));
  };

  const handleSliderZoomChange = (val: number) => {
    const vp = scrollViewportRef.current;
    if (vp) {
      const cursorX = vp.clientWidth / 2;
      const timeRatio = Math.max(0, Math.min(1, (vp.scrollLeft + cursorX) / Math.max(1, vp.scrollWidth)));
      pendingZoomAnchorRef.current = { timeRatio, cursorX };
    }
    setZoom(val);
  };

  return (
    <div className="space-y-4">
      <TimelinePreviewStage
        lang={lang}
        useYoutubePlayer={useYoutubePlayer}
        ytContainerRef={ytContainerRef}
        videoRef={videoRef}
        previewUrl={previewUrl}
        videoError={videoError}
        thumbnail={thumbnail}
        currentTime={currentTime}
        actualDuration={actualDuration}
        loopActive={loopActive}
        activeIndex={activeIndex}
        hasActivePlayer={hasActivePlayer}
        isPlaying={isPlaying}
        playbackRate={playbackRate}
        isMuted={isMuted}
        sourceUrl={sourceUrl}
        grabbingSnap={grabbingSnap}
        draftIn={draftIn}
        draftOut={draftOut}
        canCommitDraft={canCommitDraft}
        onTogglePlay={togglePlay}
        onVideoPlay={() => setIsPlaying(true)}
        onVideoPause={() => setIsPlaying(false)}
        onVideoTimeUpdate={handleTimeUpdate}
        onVideoDuration={setActualDuration}
        onVideoError={() => setVideoError(true)}
        onSeekTo={seekTo}
        onSpeedChange={handleSpeedChange}
        onToggleLoop={() => setLoopActive((v) => !v)}
        onToggleMute={toggleMute}
        onGrabSnapshot={handleGrabSnapshot}
        onMarkIn={handleMarkIn}
        onMarkOut={handleMarkOut}
        onCommitDraft={commitDraftSegment}
      />

      <TimelineTrack
        lang={lang}
        scrollViewportRef={scrollViewportRef}
        trackRef={trackRef}
        undoCount={undoStack.length}
        redoCount={redoStack.length}
        snapEnabled={snapEnabled}
        zoom={zoom}
        rulerTicks={rulerTicks}
        actualDuration={actualDuration}
        currentTime={currentTime}
        bufferedPct={bufferedPct}
        draftIn={draftIn}
        draftOut={draftOut}
        segments={segments}
        parsedSegments={parsedSegments}
        activeIndex={activeIndex}
        dragMode={dragMode}
        snapGuideSec={snapGuideSec}
        hoverTime={hoverTime}
        playheadPct={playheadPct}
        timeFromClientX={timeFromClientX}
        onUndo={handleUndo}
        onRedo={handleRedo}
        onToggleSnap={() => setSnapEnabled((s) => !s)}
        onAdjustZoomCenter={adjustZoomAnchoredCenter}
        onSliderZoomChange={handleSliderZoomChange}
        onSeekTo={seekTo}
        onSetDragMode={setDragMode}
        onSetHoverTime={setHoverTime}
        onSelectSegment={setActiveIndex}
        onCloneSegments={() => cloneSegments(segmentsRef.current)}
      />

      <SegmentListPanel
        lang={lang}
        segments={segments}
        parsedSegments={parsedSegments}
        activeIndex={activeIndex}
        totalSelectedSeconds={totalSelectedSeconds}
        actualDuration={actualDuration}
        hasActivePlayer={hasActivePlayer}
        onSelectSegment={setActiveIndex}
        onAddQuick30s={() => {
          const s = Math.round(currentTime * 10) / 10;
          const e = Math.min(actualDuration, s + 30);
          const next = [...segments, { start: formatTimecode(s), end: formatTimecode(e) }];
          commitSegmentsChange(next);
          setActiveIndex(next.length - 1);
        }}
        onUpdateSegmentText={updateSegmentText}
        onPlaySegment={playSegment}
        onMoveSegmentOrder={moveSegmentOrder}
        onRemoveSegment={removeSegment}
      />
    </div>
  );
};
