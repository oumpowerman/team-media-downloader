import React from "react";
import { Magnet, Redo2, Scissors, Undo2, ZoomIn, ZoomOut } from "lucide-react";
import type { Lang } from "../../i18n";
import type { SegmentRange } from "../../types";
import { CLIP_COLORS, formatTimecode } from "../timelineUtils";

export interface ParsedSegmentItem {
  startSec: number;
  endSec: number;
  valid: boolean;
}

export type TimelineDragMode =
  | { kind: "playhead" }
  | { kind: "start"; index: number; initialSegments: SegmentRange[] }
  | { kind: "end"; index: number; initialSegments: SegmentRange[] }
  | {
      kind: "move";
      index: number;
      grabOffsetSec: number;
      clipDurSec: number;
      initialSegments: SegmentRange[];
    };

interface Props {
  lang: Lang;
  scrollViewportRef: React.RefObject<HTMLDivElement>;
  trackRef: React.RefObject<HTMLDivElement>;
  undoCount: number;
  redoCount: number;
  snapEnabled: boolean;
  zoom: number;
  rulerTicks: number[];
  actualDuration: number;
  currentTime: number;
  bufferedPct: number;
  draftIn: number | null;
  draftOut: number | null;
  segments: SegmentRange[];
  parsedSegments: ParsedSegmentItem[];
  activeIndex: number | null;
  dragMode: TimelineDragMode | null;
  snapGuideSec: number | null;
  hoverTime: { sec: number; pct: number } | null;
  playheadPct: number;
  timeFromClientX: (clientX: number) => number;
  onUndo: () => void;
  onRedo: () => void;
  onToggleSnap: () => void;
  onAdjustZoomCenter: (delta: number) => void;
  onSliderZoomChange: (val: number) => void;
  onSeekTo: (sec: number, immediate: boolean) => void;
  onSetDragMode: (mode: TimelineDragMode | null) => void;
  onSetHoverTime: (val: { sec: number; pct: number } | null) => void;
  onSelectSegment: (idx: number) => void;
  onCloneSegments: () => SegmentRange[];
}

export const TimelineTrack: React.FC<Props> = ({
  lang,
  scrollViewportRef,
  trackRef,
  undoCount,
  redoCount,
  snapEnabled,
  zoom,
  rulerTicks,
  actualDuration,
  currentTime,
  bufferedPct,
  draftIn,
  draftOut,
  segments,
  parsedSegments,
  activeIndex,
  dragMode,
  snapGuideSec,
  hoverTime,
  playheadPct,
  timeFromClientX,
  onUndo,
  onRedo,
  onToggleSnap,
  onAdjustZoomCenter,
  onSliderZoomChange,
  onSeekTo,
  onSetDragMode,
  onSetHoverTime,
  onSelectSegment,
  onCloneSegments,
}) => {
  return (
    <div className="glass-subcard p-3.5 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-extrabold text-[var(--ink-2)] flex items-center gap-1.5">
          <Scissors className="w-3.5 h-3.5 text-[#3b66f5]" />
          {lang === "th"
            ? "ไทม์ไลน์ (Alt+Scroll ซูม · ลากแท่งเพื่อย้ายทั้งช่วง · ลากขอบปรับ In/Out)"
            : "Timeline (Alt+Scroll zoom · Drag body to move · Drag edges for In/Out)"}
        </span>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onUndo}
            disabled={undoCount === 0}
            className="glass-btn !p-1.5"
            title="Undo (Ctrl+Z)"
          >
            <Undo2 className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={redoCount === 0}
            className="glass-btn !p-1.5"
            title="Redo (Ctrl+Y)"
          >
            <Redo2 className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={onToggleSnap}
            className={`glass-btn !py-1 !px-2 !text-[11px] ${
              snapEnabled ? "!border-[#3b66f5]/60 !text-[#3b66f5]" : "opacity-60"
            }`}
            title={
              lang === "th"
                ? "Magnetic Snap (กด Ctrl ค้างตอนลากเพื่อปิดชั่วคราว)"
                : "Magnetic Snap (hold Ctrl while dragging to bypass)"
            }
          >
            <Magnet className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Snap</span>
          </button>

          <button
            type="button"
            onClick={() => onAdjustZoomCenter(-1)}
            className="glass-btn !p-1"
            title="Zoom Out (Alt + Scroll)"
          >
            <ZoomOut className="w-3.5 h-3.5" />
          </button>
          <input
            type="range"
            min={1}
            max={20}
            step={0.5}
            value={zoom}
            onChange={(e) => onSliderZoomChange(Number(e.target.value))}
            className="w-20 accent-[#3b66f5]"
          />
          <button
            type="button"
            onClick={() => onAdjustZoomCenter(1)}
            className="glass-btn !p-1"
            title="Zoom In (Alt + Scroll)"
          >
            <ZoomIn className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono font-bold tabular-nums text-[11px] w-9 text-right">
            {zoom}x
          </span>
        </div>
      </div>

      {/* Scrollable Cursor-Anchored Zoom Viewport */}
      <div
        ref={scrollViewportRef}
        className="timeline-scroll-2px overflow-x-auto pb-1.5 pt-5 -mt-4"
      >
        <div style={{ width: `${zoom * 100}%`, minWidth: "100%" }}>
          {/* Time Ruler */}
          <div className="relative h-5 select-none text-[10px] font-mono text-[var(--ink-2)] tabular-nums mb-1">
            {rulerTicks.map((tick) => {
              const leftPct = (tick / actualDuration) * 100;
              const alignClass =
                leftPct <= 2
                  ? "translate-x-0 items-start"
                  : leftPct >= 96
                    ? "-translate-x-full items-end"
                    : "-translate-x-1/2 items-center";
              return (
                <div
                  key={tick}
                  style={{ left: `${leftPct}%` }}
                  className={`absolute top-0 flex flex-col ${alignClass}`}
                >
                  <span>{formatTimecode(tick)}</span>
                  <span className="w-px h-1.5 bg-[var(--ink-2)]/40 mt-0.5" />
                </div>
              );
            })}
          </div>

          {/* Main Interactive Track */}
          <div
            ref={trackRef}
            onPointerDown={(e) => {
              const t = timeFromClientX(e.clientX);
              onSeekTo(Math.round(t * 10) / 10, true);
              onSetDragMode({ kind: "playhead" });
            }}
            onPointerMove={(e) => {
              if (dragMode) return;
              const sec = timeFromClientX(e.clientX);
              onSetHoverTime({
                sec,
                pct: Math.max(0, Math.min(100, (sec / actualDuration) * 100)),
              });
            }}
            onPointerLeave={() => onSetHoverTime(null)}
            className="relative h-14 rounded-xl bg-slate-900/10 dark:bg-slate-950/80 border border-[var(--line-soft)] select-none cursor-crosshair"
          >
            {hoverTime && !dragMode && (
              <div
                style={{ left: `${hoverTime.pct}%` }}
                className="absolute inset-y-0 w-px bg-[#3b66f5]/45 pointer-events-none z-20"
              >
                <span className="absolute -top-6 -translate-x-1/2 px-2 py-0.5 rounded-md bg-slate-900/90 text-white font-mono text-[10px] font-bold tabular-nums whitespace-nowrap shadow">
                  {formatTimecode(hoverTime.sec, true)}
                </span>
              </div>
            )}

            <div className="absolute inset-0 rounded-xl overflow-hidden">
              <div
                className="absolute inset-y-0 left-0 bg-indigo-500/10 pointer-events-none"
                style={{ width: `${bufferedPct}%` }}
              />

              {draftIn !== null && (
                <div
                  className="absolute inset-y-1 rounded-lg border-2 border-dashed border-[#ff5e9a] bg-[#ff5e9a]/18 pointer-events-none"
                  style={{
                    left: `${(Math.min(draftIn, draftOut ?? currentTime) / actualDuration) * 100}%`,
                    width: `${Math.max(
                      0.5,
                      (Math.abs((draftOut ?? currentTime) - draftIn) / actualDuration) * 100
                    )}%`,
                  }}
                />
              )}

              {parsedSegments.map((seg, idx) => {
                if (!seg.valid) return null;
                const color = CLIP_COLORS[idx % CLIP_COLORS.length];
                const leftPct = Math.max(0, (seg.startSec / actualDuration) * 100);
                const widthPct = Math.max(
                  0.8,
                  ((seg.endSec - seg.startSec) / actualDuration) * 100
                );
                const isSelected = activeIndex === idx;
                const isMovingThis = dragMode?.kind === "move" && dragMode.index === idx;

                return (
                  <div
                    key={idx}
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      onSelectSegment(idx);
                      const clickT = timeFromClientX(e.clientX);
                      onSetDragMode({
                        kind: "move",
                        index: idx,
                        grabOffsetSec: Math.max(0, clickT - seg.startSec),
                        clipDurSec: seg.endSec - seg.startSec,
                        initialSegments: onCloneSegments(),
                      });
                    }}
                    style={{
                      left: `${leftPct}%`,
                      width: `${widthPct}%`,
                      background: color.bg,
                      borderColor: color.border,
                    }}
                    className={`absolute inset-y-1.5 rounded-lg border-2 flex items-center justify-center transition-shadow ${
                      isMovingThis ? "cursor-grabbing" : "cursor-grab"
                    } ${isSelected ? "ring-2 ring-white/85 shadow-md z-10" : "z-[5]"}`}
                    title={
                      lang === "th"
                        ? `Clip #${idx + 1}: ลากเพื่อย้ายทั้งช่วง`
                        : `Clip #${idx + 1}: Drag to move segment`
                    }
                  >
                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        onSelectSegment(idx);
                        onSetDragMode({
                          kind: "start",
                          index: idx,
                          initialSegments: onCloneSegments(),
                        });
                      }}
                      style={{ background: color.border }}
                      className="absolute left-0 inset-y-0 w-2.5 cursor-ew-resize rounded-l-md flex items-center justify-center hover:brightness-110"
                      title="Drag In point"
                    >
                      <span className="w-0.5 h-4 rounded-full bg-white/90" />
                    </div>

                    <span className="px-3 text-[11px] font-extrabold text-[var(--ink)] truncate pointer-events-none">
                      #{idx + 1}
                      {segments[idx]?.label ? ` · ${segments[idx].label}` : ""}
                    </span>

                    <div
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        onSelectSegment(idx);
                        onSetDragMode({
                          kind: "end",
                          index: idx,
                          initialSegments: onCloneSegments(),
                        });
                      }}
                      style={{ background: color.border }}
                      className="absolute right-0 inset-y-0 w-2.5 cursor-ew-resize rounded-r-md flex items-center justify-center hover:brightness-110"
                      title="Drag Out point"
                    >
                      <span className="w-0.5 h-4 rounded-full bg-white/90" />
                    </div>
                  </div>
                );
              })}

              {snapGuideSec !== null && (
                <div
                  style={{ left: `${(snapGuideSec / actualDuration) * 100}%` }}
                  className="absolute inset-y-0 w-0.5 bg-cyan-400 z-30 pointer-events-none shadow-[0_0_8px_rgba(34,211,238,0.9)]"
                />
              )}
            </div>

            {/* Playhead Needle */}
            <div
              style={{ left: `${playheadPct}%` }}
              className="absolute inset-y-0 w-0.5 bg-[#ff5e9a] z-20 pointer-events-none shadow-[0_0_8px_rgba(255,94,154,0.85)]"
            >
              <div className="w-3 h-3 rounded-full bg-[#ff5e9a] border-2 border-white -translate-x-[5px] -translate-y-1 shadow" />
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
