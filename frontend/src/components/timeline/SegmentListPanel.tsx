import React from "react";
import { ArrowDown, ArrowUp, Keyboard, Play, Plus, Trash2 } from "lucide-react";
import type { Lang } from "../../i18n";
import type { SegmentRange } from "../../types";
import { CLIP_COLORS, formatTimecode } from "../timelineUtils";
import type { ParsedSegmentItem } from "./TimelineTrack";

interface Props {
  lang: Lang;
  segments: SegmentRange[];
  parsedSegments: ParsedSegmentItem[];
  activeIndex: number | null;
  totalSelectedSeconds: number;
  actualDuration: number;
  hasActivePlayer: boolean;
  onSelectSegment: (idx: number) => void;
  onAddQuick30s: () => void;
  onUpdateSegmentText: (idx: number, field: "start" | "end" | "label", value: string) => void;
  onPlaySegment: (idx: number) => void;
  onMoveSegmentOrder: (idx: number, delta: -1 | 1) => void;
  onRemoveSegment: (idx: number) => void;
}

export const SegmentListPanel: React.FC<Props> = ({
  lang,
  segments,
  parsedSegments,
  activeIndex,
  totalSelectedSeconds,
  actualDuration,
  hasActivePlayer,
  onSelectSegment,
  onAddQuick30s,
  onUpdateSegmentText,
  onPlaySegment,
  onMoveSegmentOrder,
  onRemoveSegment,
}) => {
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="font-extrabold text-[var(--ink-2)] tabular-nums">
          {lang === "th"
            ? `ช่วงที่เลือก: ${segments.length} คลิป · รวม ${formatTimecode(totalSelectedSeconds)} จาก ${formatTimecode(actualDuration)}`
            : `Selected: ${segments.length} clips · Total ${formatTimecode(totalSelectedSeconds)} / ${formatTimecode(actualDuration)}`}
        </span>
        <button
          type="button"
          onClick={onAddQuick30s}
          className="glass-btn !py-1 !px-3 !text-xs text-[#3b66f5]"
        >
          <Plus className="w-3.5 h-3.5" />
          {lang === "th" ? "เพิ่มช่วง +30 วิ จากจุดนี้" : "Add +30s from playhead"}
        </button>
      </div>

      <div className="space-y-2">
        {segments.map((seg, idx) => {
          const color = CLIP_COLORS[idx % CLIP_COLORS.length];
          const parsed = parsedSegments[idx];
          const clipDur = parsed?.valid ? parsed.endSec - parsed.startSec : 0;
          const isSelected = activeIndex === idx;

          return (
            <div
              key={idx}
              onClick={() => onSelectSegment(idx)}
              className={`flex flex-wrap sm:flex-nowrap items-center gap-2 p-2.5 rounded-2xl border transition ${
                isSelected
                  ? "bg-[var(--glass-strong)] border-[#3b66f5]/50 shadow-sm"
                  : "bg-[var(--glass-soft)] border-[var(--line-soft)]"
              }`}
            >
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0 ml-1"
                style={{ background: color.dot }}
              />
              <span className="text-xs font-extrabold w-14 shrink-0 tabular-nums">
                Clip #{idx + 1}
              </span>

              <input
                type="text"
                value={seg.start}
                onChange={(e) => onUpdateSegmentText(idx, "start", e.target.value)}
                placeholder="00:00"
                className="glass-input w-[84px] sm:w-[92px] font-mono tabular-nums !py-1.5 !px-2.5 !text-xs shrink-0"
              />
              <span className="text-[var(--ink-2)] font-extrabold">→</span>
              <input
                type="text"
                value={seg.end}
                onChange={(e) => onUpdateSegmentText(idx, "end", e.target.value)}
                placeholder="01:00"
                className="glass-input w-[84px] sm:w-[92px] font-mono tabular-nums !py-1.5 !px-2.5 !text-xs shrink-0"
              />
              <input
                type="text"
                value={seg.label || ""}
                onChange={(e) => onUpdateSegmentText(idx, "label", e.target.value)}
                placeholder={lang === "th" ? "ชื่อคลิป (ไม่บังคับ)" : "Clip name (optional)"}
                maxLength={50}
                className="glass-input flex-1 min-w-[115px] !py-1.5 !px-2.5 !text-xs"
              />

              <span className="px-2.5 py-1 rounded-full text-[11px] font-bold tabular-nums bg-[var(--glass-strong)] border border-[var(--line-soft)] shrink-0">
                {parsed?.valid ? formatTimecode(clipDur, clipDur % 1 !== 0) : "Invalid"}
              </span>

              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onPlaySegment(idx);
                }}
                disabled={!parsed?.valid || !hasActivePlayer}
                className="glass-btn !py-1.5 !px-2.5 !text-xs shrink-0"
                title={lang === "th" ? "เล่นพรีวิวช่วงนี้" : "Preview this clip"}
              >
                <Play className="w-3.5 h-3.5 text-[#3b66f5]" />
              </button>

              {segments.length > 1 && (
                <>
                  <button
                    type="button"
                    disabled={idx === 0}
                    onClick={(e) => {
                      e.stopPropagation();
                      onMoveSegmentOrder(idx, -1);
                    }}
                    className="glass-btn !p-1.5 shrink-0"
                    title={lang === "th" ? "เลื่อนขึ้น" : "Move up"}
                  >
                    <ArrowUp className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={idx === segments.length - 1}
                    onClick={(e) => {
                      e.stopPropagation();
                      onMoveSegmentOrder(idx, 1);
                    }}
                    className="glass-btn !p-1.5 shrink-0"
                    title={lang === "th" ? "เลื่อนลง" : "Move down"}
                  >
                    <ArrowDown className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemoveSegment(idx);
                    }}
                    className="glass-btn glass-btn-danger !p-1.5 shrink-0"
                    title="Delete (Del)"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          );
        })}
      </div>

      {/* Keyboard Shortcuts Legend */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pt-1 text-[11px] text-[var(--ink-2)]">
        <span className="inline-flex items-center gap-1 font-bold">
          <Keyboard className="w-3.5 h-3.5" /> Shortcuts:
        </span>
        <span><kbd className="font-mono font-bold">Alt+Scroll</kbd> Zoom</span>
        <span><kbd className="font-mono font-bold">Shift+Scroll</kbd> Pan</span>
        <span><kbd className="font-mono font-bold">Ctrl</kbd> Bypass Snap</span>
        <span><kbd className="font-mono font-bold">Space</kbd> Play</span>
        <span><kbd className="font-mono font-bold">I / O</kbd> In/Out</span>
        <span><kbd className="font-mono font-bold">Ctrl+Z/Y</kbd> Undo/Redo</span>
        <span><kbd className="font-mono font-bold">Del</kbd> Remove</span>
        <span><kbd className="font-mono font-bold">, / .</kbd> ±1f</span>
      </div>
    </div>
  );
};
