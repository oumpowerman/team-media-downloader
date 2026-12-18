import React from "react";
import { CheckSquare, Film, Loader2, Scissors, Square } from "lucide-react";
import { proxyImageUrl } from "../api";
import { translations, type Lang } from "../i18n";
import type { MediaItem } from "../types";

interface Props {
  lang: Lang;
  items: MediaItem[];
  selectedIndexes: Set<number>;
  trimmingItemIndex: number | null;
  onToggleIndex: (index: number) => void;
  onSelectAll: () => void;
  onDeselectAll: () => void;
  onTrimVideoItem: (item: MediaItem) => void;
}

export const CarouselItemsGrid: React.FC<Props> = ({
  lang,
  items,
  selectedIndexes,
  trimmingItemIndex,
  onToggleIndex,
  onSelectAll,
  onDeselectAll,
  onTrimVideoItem,
}) => {
  const t = translations[lang];
  const isTh = lang === "th";

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-extrabold tabular-nums">
          {t.selectedCount}: {selectedIndexes.size} / {items.length}
        </span>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onSelectAll}
            className="glass-btn !py-1.5 !px-3 !text-xs"
          >
            {t.selectAll}
          </button>
          <button
            type="button"
            onClick={onDeselectAll}
            className="glass-btn !py-1.5 !px-3 !text-xs"
          >
            {t.deselectAll}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-3">
        {items.map((item) => {
          const checked = selectedIndexes.has(item.index);
          const isVideo = item.type === "video";
          const isLoadingTrim = trimmingItemIndex === item.index;
          return (
            <div
              key={item.index}
              role="button"
              tabIndex={0}
              onClick={() => onToggleIndex(item.index)}
              onKeyDown={(e) => {
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onToggleIndex(item.index);
                }
              }}
              className={`group relative aspect-square rounded-2xl overflow-hidden border-2 transition cursor-pointer select-none ${
                checked
                  ? "border-[#3b66f5] ring-2 ring-[#3b66f5]/30 shadow-md"
                  : "border-[var(--line-soft)] opacity-70 hover:opacity-100"
              }`}
            >
              <img
                src={proxyImageUrl(item.thumbnail || item.url)}
                alt={`Item ${item.index}`}
                className="w-full h-full object-cover"
                loading="lazy"
              />
              <span className="absolute top-2 left-2 p-1 rounded-lg bg-black/60 backdrop-blur-sm text-white">
                {checked ? (
                  <CheckSquare className="w-4 h-4 text-sky-300" />
                ) : (
                  <Square className="w-4 h-4" />
                )}
              </span>

              {isVideo && (
                <button
                  type="button"
                  disabled={trimmingItemIndex !== null}
                  onClick={(e) => {
                    e.stopPropagation();
                    onTrimVideoItem(item);
                  }}
                  className="absolute top-2 right-2 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-gradient-to-r from-[#3b66f5] to-[#5e5ce6] text-white text-[10.5px] font-extrabold shadow-md hover:brightness-110 transition disabled:opacity-60"
                  title={isTh ? "เปิดคลิปนี้ในหน้าตัด Timeline" : "Open clip in Trim Timeline"}
                >
                  {isLoadingTrim ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Scissors className="w-3 h-3" />
                  )}
                  <span>{isTh ? "ตัดช่วง" : "Trim"}</span>
                </button>
              )}

              <span className="absolute bottom-2 right-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-black/70 text-white text-[10px] font-bold uppercase tabular-nums">
                {isVideo && <Film className="w-2.5 h-2.5 text-sky-300" />}
                #{item.index} · {item.ext}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
};
