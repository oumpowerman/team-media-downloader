import React, { useEffect } from "react";
import Hls from "hls.js";
import {
  Camera,
  ChevronLeft,
  ChevronRight,
  FastForward,
  Loader2,
  Pause,
  Play,
  Plus,
  Repeat,
  Rewind,
  Volume2,
  VolumeX,
} from "lucide-react";
import { proxyImageUrl } from "../../api";
import type { Lang } from "../../i18n";
import { SPEEDS, formatTimecode } from "../timelineUtils";

interface Props {
  lang: Lang;
  useYoutubePlayer: boolean;
  ytContainerRef: React.RefObject<HTMLDivElement>;
  videoRef: React.RefObject<HTMLVideoElement>;
  previewUrl?: string | null;
  previewIsHls?: boolean;
  videoError: boolean;
  thumbnail: string;
  currentTime: number;
  actualDuration: number;
  loopActive: boolean;
  activeIndex: number | null;
  hasActivePlayer: boolean;
  isPlaying: boolean;
  playbackRate: number;
  isMuted: boolean;
  sourceUrl?: string;
  grabbingSnap: boolean;
  draftIn: number | null;
  draftOut: number | null;
  canCommitDraft: boolean;
  onTogglePlay: () => void;
  onVideoPlay: () => void;
  onVideoPause: () => void;
  onVideoTimeUpdate: () => void;
  onVideoDuration: (dur: number) => void;
  onVideoError: () => void;
  onSeekTo: (timeSec: number, immediate: boolean) => void;
  onSpeedChange: (rate: number) => void;
  onToggleLoop: () => void;
  onToggleMute: () => void;
  onGrabSnapshot: () => void;
  onMarkIn: () => void;
  onMarkOut: () => void;
  onCommitDraft: () => void;
}

export const TimelinePreviewStage: React.FC<Props> = ({
  lang,
  useYoutubePlayer,
  ytContainerRef,
  videoRef,
  previewUrl,
  previewIsHls,
  videoError,
  thumbnail,
  currentTime,
  actualDuration,
  loopActive,
  activeIndex,
  hasActivePlayer,
  isPlaying,
  playbackRate,
  isMuted,
  sourceUrl,
  grabbingSnap,
  draftIn,
  draftOut,
  canCommitDraft,
  onTogglePlay,
  onVideoPlay,
  onVideoPause,
  onVideoTimeUpdate,
  onVideoDuration,
  onVideoError,
  onSeekTo,
  onSpeedChange,
  onToggleLoop,
  onToggleMute,
  onGrabSnapshot,
  onMarkIn,
  onMarkOut,
  onCommitDraft,
}) => {
  useEffect(() => {
    const video = videoRef.current;
    if (useYoutubePlayer || !previewUrl || videoError || !video) return;

    if (!previewIsHls) {
      if (video.getAttribute("src") !== previewUrl) {
        video.src = previewUrl;
      }
      return;
    }

    if (video.canPlayType("application/vnd.apple.mpegurl")) {
      video.src = previewUrl;
      return;
    }

    if (!Hls.isSupported()) {
      onVideoError();
      return;
    }

    const hls = new Hls({
      enableWorker: true,
      xhrSetup: (xhr) => {
        xhr.withCredentials = true;
      },
    });
    hls.loadSource(previewUrl);
    hls.attachMedia(video);
    hls.on(Hls.Events.ERROR, (_evt, data) => {
      if (data.fatal) {
        hls.destroy();
        onVideoError();
      }
    });

    return () => {
      hls.destroy();
    };
  }, [useYoutubePlayer, previewUrl, previewIsHls, videoError, videoRef, onVideoError]);

  return (
    <>
      {/* 1. Video Preview Stage */}
      <div className="rounded-2xl overflow-hidden bg-slate-950 border border-[var(--glass-border)] shadow-lg relative">
        {useYoutubePlayer ? (
          <div className="w-full aspect-video max-h-[380px] mx-auto bg-black relative">
            <div ref={ytContainerRef} className="w-full h-full" />
          </div>
        ) : previewUrl && !videoError ? (
          <video
            ref={videoRef}
            poster={thumbnail ? proxyImageUrl(thumbnail) : undefined}
            preload="metadata"
            playsInline
            onClick={onTogglePlay}
            onPlay={onVideoPlay}
            onPause={onVideoPause}
            onTimeUpdate={onVideoTimeUpdate}
            onLoadedMetadata={(e) => {
              const d = e.currentTarget.duration;
              if (Number.isFinite(d) && d > 0) onVideoDuration(d);
            }}
            onError={onVideoError}
            className="w-full max-h-[360px] object-contain bg-black cursor-pointer"
          />
        ) : (
          <div className="relative w-full h-48 sm:h-56 bg-slate-900 flex flex-col items-center justify-center text-center px-4">
            {thumbnail && (
              <img
                src={proxyImageUrl(thumbnail)}
                alt="Video poster"
                className="absolute inset-0 w-full h-full object-cover opacity-30 blur-[2px]"
              />
            )}
            <div className="relative z-10 space-y-1.5">
              <span className="pill-tag !bg-black/60 !text-white !border-white/20">
                {lang === "th" ? "โหมดไทม์ไลน์ (ไม่มีสตรีมพรีวิว)" : "Timeline Mode (No Direct Preview)"}
              </span>
              <p className="text-xs text-slate-200 max-w-md">
                {lang === "th"
                  ? "ยังสามารถลากแถบไทม์ไลน์ ปักหมุด Mark In/Out และตัดหลายช่วงเวลาได้ตามปกติ"
                  : "You can still scrub the timeline, Mark In/Out, and add multiple cut segments below."}
              </p>
            </div>
          </div>
        )}

        {/* Floating Timecode HUD */}
        <div className="absolute top-3 left-3 flex items-center gap-2 pointer-events-none z-10">
          <span className="px-3 py-1 rounded-full bg-black/75 backdrop-blur-md text-white font-mono text-xs font-bold tabular-nums border border-white/15">
            {formatTimecode(currentTime, true)}
            <span className="text-white/55"> / {formatTimecode(actualDuration)}</span>
          </span>
          {loopActive && activeIndex !== null && (
            <span className="px-2.5 py-1 rounded-full bg-[#3b66f5]/90 backdrop-blur-md text-white text-[11px] font-bold">
              Loop Clip #{activeIndex + 1}
            </span>
          )}
        </div>
      </div>

      {/* 2. NLE Transport + Mark In / Mark Out Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onTogglePlay}
            disabled={!hasActivePlayer}
            className="glass-btn glass-btn-primary !py-2 !px-3.5 !text-xs"
            title="Play / Pause (Space)"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
            <span>{isPlaying ? "Pause" : "Play"}</span>
          </button>

          <button
            type="button"
            onClick={() => onSeekTo(currentTime - 5, true)}
            className="glass-btn !py-1.5 !px-2.5 !text-xs tabular-nums"
            title="-5s (Shift + ←)"
          >
            <Rewind className="w-3.5 h-3.5" /> -5s
          </button>
          <button
            type="button"
            onClick={() => onSeekTo(currentTime - 0.04, true)}
            className="glass-btn !py-1.5 !px-2 !text-xs tabular-nums"
            title="-1 frame (,)"
          >
            <ChevronLeft className="w-3.5 h-3.5" /> 1f
          </button>
          <button
            type="button"
            onClick={() => onSeekTo(currentTime + 0.04, true)}
            className="glass-btn !py-1.5 !px-2 !text-xs tabular-nums"
            title="+1 frame (.)"
          >
            1f <ChevronRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => onSeekTo(currentTime + 5, true)}
            className="glass-btn !py-1.5 !px-2.5 !text-xs tabular-nums"
            title="+5s (Shift + →)"
          >
            +5s <FastForward className="w-3.5 h-3.5" />
          </button>

          <div className="inline-flex items-center rounded-full bg-[var(--glass-strong)] border border-[var(--line-soft)] p-0.5">
            {SPEEDS.map((spd) => (
              <button
                key={spd}
                type="button"
                onClick={() => onSpeedChange(spd)}
                className={`px-2 py-1 rounded-full text-[11px] font-bold tabular-nums transition ${
                  playbackRate === spd
                    ? "bg-[#3b66f5] text-white"
                    : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                }`}
              >
                {spd}x
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onToggleLoop}
            className={`glass-btn !py-1.5 !px-2.5 !text-xs ${
              loopActive ? "!border-[#3b66f5] !text-[#3b66f5]" : ""
            }`}
            title={lang === "th" ? "เล่นวนช่วงที่เลือก" : "Loop selected clip"}
          >
            <Repeat className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Loop</span>
          </button>

          <button
            type="button"
            onClick={onToggleMute}
            className="glass-btn !p-1.5"
            title="Mute / Unmute"
          >
            {isMuted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>

          {sourceUrl && (
            <button
              type="button"
              onClick={onGrabSnapshot}
              disabled={grabbingSnap}
              className="glass-btn !py-1.5 !px-3 !text-xs text-[#3b66f5]"
              title={
                lang === "th"
                  ? "แคปภาพนิ่งความละเอียดสูง (JPEG) ณ เวลาปัจจุบัน"
                  : "Capture HD still frame (JPEG) at current timecode"
              }
            >
              {grabbingSnap ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Camera className="w-3.5 h-3.5" />
              )}
              <span>{lang === "th" ? "แคปภาพ HD" : "Frame Grab"}</span>
            </button>
          )}
        </div>

        {/* Mark In / Mark Out Actions */}
        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onMarkIn}
            className="glass-btn !py-1.5 !px-3 !text-xs !border-[#3b66f5]/40 text-[#3b66f5]"
            title="Mark In (I)"
          >
            [ Mark In {draftIn !== null ? `(${formatTimecode(draftIn, true)})` : "(I)"}
          </button>
          <button
            type="button"
            onClick={onMarkOut}
            className="glass-btn !py-1.5 !px-3 !text-xs !border-[#ff5e9a]/40 text-[#ff5e9a]"
            title="Mark Out (O)"
          >
            Mark Out {draftOut !== null ? `(${formatTimecode(draftOut, true)})` : "(O)"} ]
          </button>
          <button
            type="button"
            onClick={onCommitDraft}
            disabled={!canCommitDraft}
            className="glass-btn glass-btn-success !py-1.5 !px-3.5 !text-xs"
            title="Add Segment (Enter)"
          >
            <Plus className="w-3.5 h-3.5" />
            {lang === "th" ? "เพิ่มช่วงนี้" : "Add Clip"}
          </button>
        </div>
      </div>
    </>
  );
};
