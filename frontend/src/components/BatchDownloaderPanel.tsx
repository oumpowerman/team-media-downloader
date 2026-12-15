import React, { useMemo, useState } from "react";
import {
  AlertCircle,
  Calendar,
  ClipboardPaste,
  FileEdit,
  Film,
  Layers,
  Loader2,
  Music,
  Rocket,
  Trash2,
} from "lucide-react";
import { api } from "../api";
import type { Lang } from "../i18n";

interface Props {
  lang: Lang;
  onBatchCreated: (count: number) => void;
  onNotify?: (msg: string, isErr?: boolean) => void;
}

const MAX_BATCH_URLS = 30;

const FORMAT_PRESETS = [
  { id: "best_mp4", labelTh: "วิดีโอชัดสุด (สูงสุด 4K · MP4)", labelEn: "Best Quality (up to 4K · MP4)", isAudio: false },
  { id: "mp4_1080", labelTh: "Full HD 1080p (MP4)", labelEn: "Full HD 1080p (MP4)", isAudio: false },
  { id: "mp4_720", labelTh: "HD 720p (ไฟล์เล็ก · MP4)", labelEn: "HD 720p (MP4)", isAudio: false },
  { id: "audio_mp3", labelTh: "เสียงล้วน MP3 (192kbps)", labelEn: "Audio Only MP3 (192kbps)", isAudio: true },
] as const;

function detectPlatformLabel(url: string): string {
  const low = url.toLowerCase();
  if (low.includes("tiktok.com")) return "TikTok";
  if (low.includes("youtube.com") || low.includes("youtu.be")) return "YouTube";
  if (low.includes("facebook.com") || low.includes("fb.watch") || low.includes("fb.com")) return "FB";
  if (low.includes("instagram.com") || low.includes("instagr.am")) return "IG";
  if (low.includes("twitter.com") || low.includes("x.com")) return "X";
  return "Web";
}

function parseBatchText(raw: string): {
  urls: string[];
  duplicates: number;
  overflow: number;
  platformCounts: Record<string, number>;
} {
  const matches = raw.match(/https?:\/\/[^\s<>"'`]+/gi) || [];
  const seen = new Set<string>();
  const unique: string[] = [];
  let duplicates = 0;

  for (const item of matches) {
    const clean = item.replace(/[),.;!?\]}>]+$/g, "");
    try {
      const parsed = new URL(clean);
      if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || !parsed.hostname) {
        continue;
      }
      const norm = parsed.toString();
      if (seen.has(norm)) {
        duplicates++;
        continue;
      }
      seen.add(norm);
      unique.push(norm);
    } catch {
      // ignore invalid fragment
    }
  }

  const capped = unique.slice(0, MAX_BATCH_URLS);
  const overflow = Math.max(0, unique.length - MAX_BATCH_URLS);
  const platformCounts: Record<string, number> = {};
  for (const u of capped) {
    const p = detectPlatformLabel(u);
    platformCounts[p] = (platformCounts[p] || 0) + 1;
  }
  return { urls: capped, duplicates, overflow, platformCounts };
}

export const BatchDownloaderPanel: React.FC<Props> = ({
  lang,
  onBatchCreated,
  onNotify,
}) => {
  const isTh = lang === "th";
  const [rawText, setRawText] = useState("");
  const [formatId, setFormatId] = useState<string>("best_mp4");
  const [prefix, setPrefix] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState("");

  const parsed = useMemo(() => parseBatchText(rawText), [rawText]);
  const selectedPreset =
    FORMAT_PRESETS.find((f) => f.id === formatId) || FORMAT_PRESETS[0];

  const handlePasteClipboard = async () => {
    try {
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) return;
      setRawText((prev) => (prev.trim() ? `${prev.trim()}\n${clip.trim()}` : clip.trim()));
    } catch {
      // clipboard blocked
    }
  };

  const applyDatePrefix = () => {
    const today = new Date().toISOString().slice(0, 10);
    setPrefix((prev) => {
      const cleaned = prev.replace(/^\[\d{4}-\d{2}-\d{2}\]\s*/, "").trim();
      return cleaned ? `[${today}] ${cleaned}` : `[${today}]`;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (parsed.urls.length === 0 || submitting) return;
    setErrorMsg("");
    setSubmitting(true);
    try {
      const res = await api.createBatchJobs({
        urls: parsed.urls,
        format_id: selectedPreset.id,
        format_label: isTh ? selectedPreset.labelTh : selectedPreset.labelEn,
        filename_prefix: prefix.trim(),
      });
      setRawText("");
      onBatchCreated(res.queued_count);
      if (res.skipped_duplicates > 0) {
        onNotify?.(
          isTh
            ? `ตัดลิงก์ซ้ำออก ${res.skipped_duplicates} ลิงก์`
            : `Skipped ${res.skipped_duplicates} duplicate link(s)`
        );
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : "Failed to queue batch");
    } finally {
      setSubmitting(false);
    }
  };

  const platformEntries = Object.entries(parsed.platformCounts);

  return (
    <form onSubmit={handleSubmit} className="space-y-3.5">
      <div className="relative">
        <textarea
          value={rawText}
          onChange={(e) => setRawText(e.target.value)}
          rows={5}
          autoFocus
          placeholder={
            isTh
              ? "วางหลายลิงก์พร้อมกันที่นี่ (ก๊อปข้อความจากแชท Line / กลุ่มข่าวที่มีหลายลิงก์ปนมาได้เลย ระบบดึงเฉพาะลิงก์และตัดลิงก์ซ้ำให้อัตโนมัติ สูงสุด 30 ลิงก์/รอบ)..."
              : "Paste multiple links here (messy chat/Line text allowed — URLs are auto-extracted & deduplicated, max 30 links per batch)..."
          }
          className="glass-input !py-3 !px-3.5 !pr-24 text-xs sm:text-sm leading-relaxed resize-y min-h-[116px]"
        />
        <div className="absolute right-2.5 top-2.5 flex items-center gap-1.5">
          {rawText.trim() && (
            <button
              type="button"
              onClick={() => setRawText("")}
              className="glass-btn !py-1 !px-2 text-[11px]"
              title={isTh ? "ล้างช่อง" : "Clear"}
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={handlePasteClipboard}
            className="glass-btn !py-1 !px-2.5 !text-xs"
          >
            <ClipboardPaste className="w-3.5 h-3.5" />
            {isTh ? "วางต่อท้าย" : "Paste"}
          </button>
        </div>
      </div>

      {/* Live parsed stats row */}
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full font-extrabold bg-[#3b66f5]/12 text-[#3b66f5] border border-[#3b66f5]/25 tabular-nums">
          <Layers className="w-3.5 h-3.5" />
          {isTh
            ? `พบ ${parsed.urls.length} ลิงก์พร้อมโหลด`
            : `${parsed.urls.length} unique URL(s) ready`}
        </span>
        {parsed.duplicates > 0 && (
          <span className="px-2.5 py-1 rounded-full font-bold bg-amber-500/12 text-amber-700 dark:text-amber-300 tabular-nums">
            {isTh ? `ตัดซ้ำอัตโนมัติ ${parsed.duplicates}` : `${parsed.duplicates} duplicate(s) skipped`}
          </span>
        )}
        {parsed.overflow > 0 && (
          <span className="px-2.5 py-1 rounded-full font-bold bg-rose-500/12 text-rose-600 dark:text-rose-400 tabular-nums">
            {isTh
              ? `เกินโควตา ${MAX_BATCH_URLS} ลิงก์ (ตัดเกิน ${parsed.overflow})`
              : `Capped at ${MAX_BATCH_URLS} (+${parsed.overflow} omitted)`}
          </span>
        )}
        {platformEntries.map(([name, count]) => (
          <span key={name} className="pill-tag !py-0.5 !px-2.5 !text-[11px] tabular-nums">
            {name} × {count}
          </span>
        ))}
      </div>

      {/* Format + Optional Prefix */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="glass-subcard p-3 space-y-2">
          <div className="text-[11px] font-extrabold text-[var(--ink-2)]">
            {isTh
              ? "คุณภาพหลักสำหรับทุกคลิป (ลิงก์รูปภาพสลับดึงอัลบั้มให้เอง)"
              : "Default video preset (image links auto-switch to album mode)"}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {FORMAT_PRESETS.map((fmt) => {
              const active = formatId === fmt.id;
              return (
                <button
                  key={fmt.id}
                  type="button"
                  onClick={() => setFormatId(fmt.id)}
                  className={`flex items-center gap-1.5 px-2.5 py-2 rounded-xl border text-left text-[11.5px] font-bold transition ${
                    active
                      ? "border-transparent bg-gradient-to-br from-[#3b66f5] to-[#5e5ce6] text-white shadow-sm"
                      : "border-[var(--line-soft)] bg-[var(--glass-strong)] hover:border-[#4361ee]/40"
                  }`}
                >
                  {fmt.isAudio ? (
                    <Music className="w-3.5 h-3.5 shrink-0" />
                  ) : (
                    <Film className="w-3.5 h-3.5 shrink-0" />
                  )}
                  <span className="truncate">{isTh ? fmt.labelTh : fmt.labelEn}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="glass-subcard p-3 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-[var(--ink-2)]">
              <FileEdit className="w-3.5 h-3.5 text-[#3b66f5]" />
              {isTh ? "คำนำหน้าชื่อไฟล์ทั้งหมด (ไม่บังคับ)" : "Filename prefix (optional)"}
            </label>
            <button
              type="button"
              onClick={applyDatePrefix}
              className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10.5px] font-bold bg-[var(--glass-strong)] border border-[var(--line-soft)] hover:border-[#3b66f5]/50 transition"
            >
              <Calendar className="w-3 h-3 text-[#3b66f5]" />
              {isTh ? "+ วันที่วันนี้" : "+ Today"}
            </button>
          </div>
          <input
            type="text"
            value={prefix}
            onChange={(e) => setPrefix(e.target.value)}
            maxLength={70}
            placeholder={isTh ? "เช่น [ข่าวด่วน] หรือ [2026-12-15]" : "e.g. [Breaking] or [2026-12-15]"}
            className="glass-input !py-2 !text-xs font-semibold"
          />
        </div>
      </div>

      {errorMsg && (
        <div className="flex items-center gap-2 rounded-xl bg-rose-500/12 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-semibold px-3.5 py-2.5">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      <button
        type="submit"
        disabled={parsed.urls.length === 0 || submitting}
        className="glass-btn glass-btn-primary w-full py-3 text-sm"
      >
        {submitting ? (
          <>
            <Loader2 className="w-4 h-4 animate-spin" />
            {isTh ? "กำลังส่งเข้าคิวทั้งหมด..." : "Queueing batch..."}
          </>
        ) : (
          <>
            <Rocket className="w-4 h-4" />
            {isTh
              ? `ส่งเข้าคิวโหลดพร้อมกัน (${parsed.urls.length} ลิงก์)`
              : `Queue All (${parsed.urls.length} links)`}
          </>
        )}
      </button>
    </form>
  );
};
