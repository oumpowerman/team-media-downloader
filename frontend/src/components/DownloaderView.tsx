import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  AlertTriangle,
  Archive,
  ArrowLeft,
  ChevronDown,
  Download,
  FileEdit,
  Film,
  Image as ImageIcon,
  Layers,
  Loader2,
  Music,
  Scissors,
} from "lucide-react";
import { api, formatBytes, formatDuration, proxyImageUrl } from "../api";
import { translations, type Lang } from "../i18n";
import type { DownloadJob, InspectResult, MediaItem, SegmentRange } from "../types";
import { CarouselItemsGrid } from "./CarouselItemsGrid";
import { UrlInputCard } from "./UrlInputCard";

const VisualTrimTimeline = lazy(() =>
  import("./VisualTrimTimeline").then((m) => ({ default: m.VisualTrimTimeline }))
);

interface Props {
  lang: Lang;
  prefillUrl?: string;
  onClearPrefill?: () => void;
  onJobCreated: (job: DownloadJob) => void;
  onBatchCreated?: (count: number) => void;
  onNotify?: (msg: string, isErr?: boolean) => void;
}

function extractFirstPublicUrl(rawText: string): string | null {
  const match = rawText.match(/https?:\/\/[^\s<>"'`]+/i);
  if (!match) return null;
  const candidate = match[0].replace(/[),.;!?\]}>]+$/g, "");
  try {
    const parsed = new URL(candidate);
    if ((parsed.protocol === "http:" || parsed.protocol === "https:") && parsed.hostname) {
      return parsed.toString();
    }
  } catch {
    // invalid URL
  }
  return null;
}

export const DownloaderView: React.FC<Props> = ({
  lang,
  prefillUrl,
  onClearPrefill,
  onJobCreated,
  onBatchCreated,
  onNotify,
}) => {
  const t = translations[lang];
  const urlInputRef = useRef<HTMLInputElement | null>(null);
  const filenameInputRef = useRef<HTMLInputElement | null>(null);
  const filenameHighlightTimerRef = useRef<number | null>(null);
  const inspectingRef = useRef(false);
  const lastAutoUrlRef = useRef<string>("");
  const [inputMode, setInputMode] = useState<"single" | "batch">("single");
  const [url, setUrl] = useState("");
  const [inspecting, setInspecting] = useState(false);
  const [inspectSeq, setInspectSeq] = useState(0);
  const [inspectError, setInspectError] = useState("");
  const [media, setMedia] = useState<InspectResult | null>(null);
  const [carouselBackup, setCarouselBackup] = useState<InspectResult | null>(null);
  const [trimmingItemIndex, setTrimmingItemIndex] = useState<number | null>(null);
  const [customFilename, setCustomFilename] = useState("");
  const [filenameSpotlight, setFilenameSpotlight] = useState(false);

  const [selectedFormatId, setSelectedFormatId] = useState("best_mp4");
  const [enableTrim, setEnableTrim] = useState(false);
  const [segmentMode, setSegmentMode] = useState<"separate" | "concat">("separate");
  const [segments, setSegments] = useState<SegmentRange[]>([{ start: "00:00", end: "01:00" }]);

  const [selectedIndexes, setSelectedIndexes] = useState<Set<number>>(new Set());

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");

  const runInspect = useCallback(async (rawUrl: string, isAuto = false) => {
    const extracted = extractFirstPublicUrl(rawUrl) || rawUrl.trim();
    if (!extracted || inspectingRef.current) return;
    if (isAuto && lastAutoUrlRef.current === extracted) return;

    inspectingRef.current = true;
    lastAutoUrlRef.current = extracted;
    setUrl(extracted);
    setInspectError("");
    setSubmitError("");
    setInspecting(true);
    try {
      const data = await api.inspect(extracted);
      setCarouselBackup(null);
      setMedia(data);
      setCustomFilename(data.title || "");
      setInspectSeq((n) => n + 1);
      setFilenameSpotlight(true);
      if (filenameHighlightTimerRef.current !== null) {
        window.clearTimeout(filenameHighlightTimerRef.current);
      }
      filenameHighlightTimerRef.current = window.setTimeout(() => {
        setFilenameSpotlight(false);
        filenameHighlightTimerRef.current = null;
      }, 2400);
      window.setTimeout(() => {
        const el = filenameInputRef.current;
        if (!el) return;
        el.scrollIntoView({ behavior: "smooth", block: "nearest" });
        el.focus({ preventScroll: true });
        el.select();
      }, 220);
      if (data.media_type === "video") {
        setSelectedFormatId(data.formats[0]?.id || "best_mp4");
        setEnableTrim(false);
        setSegmentMode("separate");
        const defaultEnd =
          data.duration && data.duration < 60
            ? formatDuration(data.duration)
            : "01:00";
        setSegments([{ start: "00:00", end: defaultEnd }]);
      } else {
        setSelectedIndexes(new Set(data.items.map((item) => item.index)));
      }
    } catch (err) {
      setMedia(null);
      setCarouselBackup(null);
      lastAutoUrlRef.current = "";
      setInspectError(err instanceof Error ? err.message : "Failed to inspect URL");
    } finally {
      inspectingRef.current = false;
      setInspecting(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      urlInputRef.current?.focus();
    }, 60);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (prefillUrl) {
      setInputMode("single");
      onClearPrefill?.();
      urlInputRef.current?.focus();
      void runInspect(prefillUrl, true);
    }
  }, [prefillUrl, onClearPrefill, runInspect]);

  const handlePaste = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (!text) return;
      const extracted = extractFirstPublicUrl(text);
      if (extracted) {
        void runInspect(extracted, true);
      } else {
        setUrl(text.trim());
      }
    } catch {
      // Clipboard API may be blocked on HTTP
    }
  };

  const handleInputPaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pastedText = e.clipboardData?.getData("text") || "";
    const extracted = extractFirstPublicUrl(pastedText);
    if (extracted) {
      e.preventDefault();
      void runInspect(extracted, true);
    }
  };

  const handleInspect = async (e?: React.FormEvent) => {
    e?.preventDefault();
    await runInspect(url, false);
  };

  const handleTrimCarouselVideo = async (item: MediaItem) => {
    if (!media || trimmingItemIndex !== null) return;
    setTrimmingItemIndex(item.index);
    setSubmitError("");
    try {
      const clipTitle = `${media.title || "Clip"} #${item.index}`;
      const promoted = await api.inspectDirect({
        url: item.url,
        title: clipTitle,
        uploader: media.uploader || "",
        thumbnail: item.thumbnail || media.thumbnail || "",
        platform: media.platform,
      });
      setCarouselBackup(media);
      setMedia(promoted);
      setCustomFilename(promoted.title || clipTitle);
      setSelectedFormatId(promoted.formats[0]?.id || "best_mp4");
      setSegmentMode("separate");
      const defaultEnd =
        promoted.duration && promoted.duration < 60
          ? formatDuration(promoted.duration)
          : "01:00";
      setSegments([{ start: "00:00", end: defaultEnd }]);
      setEnableTrim(Boolean(promoted.supports_trim));
      setInspectSeq((n) => n + 1);
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Could not open this clip for trimming"
      );
    } finally {
      setTrimmingItemIndex(null);
    }
  };

  const handleBackToCarousel = () => {
    if (!carouselBackup) return;
    setMedia(carouselBackup);
    setCustomFilename(carouselBackup.title || "");
    setCarouselBackup(null);
    setEnableTrim(false);
    setSubmitError("");
    setInspectSeq((n) => n + 1);
  };

  const toggleImageIndex = (index: number) => {
    setSelectedIndexes((prev) => {
      const next = new Set(prev);
      if (next.has(index)) next.delete(index);
      else next.add(index);
      return next;
    });
  };

  const handleEnqueue = async () => {
    if (!media) return;
    setSubmitError("");
    setSubmitting(true);

    try {
      if (media.media_type === "video") {
        const chosenFmt = media.formats.find((f) => f.id === selectedFormatId);
        const activeSegments = enableTrim
          ? segments.filter((s) => s.start.trim() && s.end.trim())
          : [];
        if (enableTrim && activeSegments.length === 0) {
          throw new Error(
            lang === "th"
              ? "กรุณากรอกเวลาเริ่มต้นและสิ้นสุดอย่างน้อย 1 ช่วง"
              : "Please enter at least one valid start and end time"
          );
        }

        const res = await api.createJob({
          url: media.url,
          title: media.title,
          custom_filename: customFilename.trim(),
          media_type: "video",
          format_id: selectedFormatId,
          format_label: chosenFmt?.label || "Best Quality (MP4)",
          segment_mode: segmentMode,
          segments: activeSegments,
          image_items: [],
        });
        onJobCreated(res.job);
      } else {
        const chosenItems = media.items.filter((item) => selectedIndexes.has(item.index));
        if (chosenItems.length === 0) {
          throw new Error(
            lang === "th" ? "กรุณาเลือกอย่างน้อย 1 รายการ" : "Please select at least 1 item"
          );
        }
        const res = await api.createJob({
          url: media.url,
          title: media.title,
          custom_filename: customFilename.trim(),
          media_type: "images",
          format_id: "images",
          format_label: `${chosenItems.length} ${t.files}`,
          segments: [],
          image_items: chosenItems.map((i) => ({ url: i.url, ext: i.ext })),
        });
        onJobCreated(res.job);
      }

      setUrl("");
      lastAutoUrlRef.current = "";
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : "Failed to queue download");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="space-y-4">
      <UrlInputCard
        lang={lang}
        inputMode={inputMode}
        onChangeMode={setInputMode}
        url={url}
        onChangeUrl={setUrl}
        urlInputRef={urlInputRef}
        inspecting={inspecting}
        inspectError={inspectError}
        onInspect={handleInspect}
        onPaste={handlePaste}
        onInputPaste={handleInputPaste}
        onBatchCreated={onBatchCreated}
        onNotify={onNotify}
      />

      {/* Inspected Media Preview & Options */}
      <AnimatePresence initial={false}>
        {inputMode === "single" && media && (
          <motion.div
            key={`${media.url}-${inspectSeq}`}
            initial={{ opacity: 0, y: 12, scale: 0.99 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -8, scale: 0.99 }}
            transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="glass-card rim-light-card rim-light-once p-5 space-y-5"
          >
          {carouselBackup && (
            <div className="flex items-center justify-between gap-2 pb-1 border-b border-[var(--line-soft)]">
              <button
                type="button"
                onClick={handleBackToCarousel}
                className="glass-btn !py-1.5 !px-3 text-xs font-extrabold"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-[#3b66f5]" />
                {lang === "th"
                  ? "← กลับไปหน้ารวมโพสต์ (เลือกไฟล์อื่น)"
                  : "Back to Carousel items"}
              </button>
              <span className="text-[11px] font-bold text-[var(--ink-2)]">
                {lang === "th" ? "กำลังตัดเฉพาะคลิปที่เลือกจากโพสต์" : "Trimming selected carousel clip"}
              </span>
            </div>
          )}
          <div className="flex flex-col sm:flex-row gap-4">
            {media.thumbnail && (
              <div className="w-full sm:w-56 aspect-video rounded-2xl overflow-hidden bg-slate-900 shrink-0 relative border border-[var(--glass-border)] shadow-md">
                <img
                  src={proxyImageUrl(media.thumbnail)}
                  alt={media.title}
                  className="w-full h-full object-cover"
                />
                {media.duration != null && (
                  <span className="absolute bottom-2 right-2 px-2.5 py-0.5 rounded-full bg-black/75 backdrop-blur-md text-white text-xs font-bold tabular-nums">
                    {formatDuration(media.duration)}
                  </span>
                )}
              </div>
            )}
            <div className="flex-1 min-w-0 space-y-1.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="pill-tag uppercase">{media.platform}</span>
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11.5px] font-bold bg-[var(--glass-soft)] border border-[var(--line-soft)] text-[var(--ink-2)]">
                  {media.media_type === "video" ? (
                    <Film className="w-3 h-3" />
                  ) : (
                    <ImageIcon className="w-3 h-3" />
                  )}
                  {media.media_type}
                </span>
              </div>
              <h2 className="text-base sm:text-lg font-extrabold leading-snug line-clamp-2">
                {media.title}
              </h2>
              {media.uploader && (
                <p className="text-xs font-semibold text-[var(--ink-2)]">{media.uploader}</p>
              )}
            </div>
          </div>

          {/* Duplicate Link Alert (when team already downloaded this URL) */}
          {media.previous_download_count != null && media.previous_download_count > 0 && (
            <div className="flex items-start gap-2.5 rounded-2xl bg-amber-500/12 border border-amber-500/35 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
              <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <div className="space-y-0.5">
                <div className="font-extrabold">
                  {lang === "th"
                    ? `ลิงก์นี้เคยถูกดาวน์โหลดในทีมแล้ว ${media.previous_download_count} ครั้ง`
                    : `This link was already downloaded ${media.previous_download_count} time(s) by your team`}
                </div>
                {media.previous_downloads?.[0] && (
                  <div className="text-[11px] opacity-90">
                    {lang === "th" ? "ล่าสุดโดย" : "Latest by"}{" "}
                    <span className="font-bold">@{media.previous_downloads[0].username}</span> ·{" "}
                    {media.previous_downloads[0].format_label} ·{" "}
                    {new Date(media.previous_downloads[0].created_at).toLocaleString()}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Custom Filename Editor + Quick Newsroom Prefix Chips */}
          <motion.div
            key={`fn-box-${inspectSeq}`}
            animate={
              filenameSpotlight
                ? {
                    scale: [1, 1.012, 1],
                    boxShadow: [
                      "0 0 0 0px rgba(59,102,245,0)",
                      "0 0 0 4px rgba(59,102,245,0.22), 0 10px 26px rgba(59,102,245,0.16)",
                      "0 0 0 2px rgba(59,102,245,0.14)",
                    ],
                  }
                : { scale: 1, boxShadow: "0 0 0 0px rgba(59,102,245,0)" }
            }
            transition={{ duration: 0.65, ease: [0.22, 1, 0.36, 1] }}
            className={`glass-subcard p-3.5 space-y-2 rounded-2xl transition-colors ${
              filenameSpotlight
                ? "filename-spotlight border-[#3b66f5]/60 bg-indigo-50/40 dark:bg-indigo-950/25"
                : ""
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <label
                  htmlFor="output-filename-input"
                  className="inline-flex items-center gap-1.5 text-xs font-extrabold text-[var(--ink-2)]"
                >
                  <FileEdit className="w-3.5 h-3.5 text-[#3b66f5]" />
                  {lang === "th" ? "ตั้งชื่อไฟล์ที่บันทึก" : "Output Filename"}
                </label>
                <AnimatePresence>
                  {filenameSpotlight && (
                    <motion.span
                      initial={{ opacity: 0, scale: 0.85, x: -6 }}
                      animate={{ opacity: 1, scale: 1, x: 0 }}
                      exit={{ opacity: 0, scale: 0.9 }}
                      transition={{ duration: 0.22 }}
                      className="inline-flex items-center px-2 py-0.5 rounded-full text-[10.5px] font-extrabold bg-gradient-to-r from-[#3b66f5] to-[#ff5e9a] text-white shadow-sm"
                    >
                      {lang === "th" ? "✨ พร้อมตั้งชื่อ" : "✨ Ready to rename"}
                    </motion.span>
                  )}
                </AnimatePresence>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const d = new Date().toISOString().slice(0, 10);
                    setCustomFilename((cur) =>
                      cur.startsWith(`[${d}]`) ? cur : `[${d}] ${cur}`.trim()
                    );
                    filenameInputRef.current?.focus();
                  }}
                  className="glass-btn !py-1 !px-2.5 !text-[11px]"
                >
                  + {new Date().toISOString().slice(0, 10)}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCustomFilename((cur) =>
                      cur.startsWith("ข่าวด่วน_") ? cur : `ข่าวด่วน_${cur}`.trim()
                    );
                    filenameInputRef.current?.focus();
                  }}
                  className="glass-btn !py-1 !px-2.5 !text-[11px]"
                >
                  + ข่าวด่วน
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCustomFilename(media.title || "");
                    filenameInputRef.current?.focus();
                  }}
                  className="glass-btn !py-1 !px-2.5 !text-[11px] text-[var(--ink-2)]"
                >
                  Reset
                </button>
              </div>
            </div>
            <div className={filenameSpotlight ? "filename-shimmer rounded-xl" : "rounded-xl"}>
              <input
                id="output-filename-input"
                ref={filenameInputRef}
                type="text"
                value={customFilename}
                onChange={(e) => setCustomFilename(e.target.value)}
                onBlur={() => setFilenameSpotlight(false)}
                maxLength={140}
                placeholder={media.title}
                className={`glass-input !py-2 !text-xs font-semibold transition-all duration-300 focus:!border-[#3b66f5] focus:!ring-2 focus:!ring-[#3b66f5]/35 ${
                  filenameSpotlight
                    ? "!border-[#3b66f5] !ring-2 !ring-[#3b66f5]/35 bg-white/95 dark:bg-slate-900/95"
                    : ""
                }`}
              />
            </div>
          </motion.div>

          {/* VIDEO MODE */}
          {media.media_type === "video" && (
            <div className="space-y-4">
              <div>
                <label className="block text-xs font-extrabold uppercase tracking-wide text-[var(--ink-2)] mb-2">
                  {t.selectQuality}
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                  {media.formats.map((fmt) => {
                    const active = selectedFormatId === fmt.id;
                    return (
                      <button
                        key={fmt.id}
                        type="button"
                        onClick={() => setSelectedFormatId(fmt.id)}
                        className={`flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-2xl border text-left text-xs sm:text-sm font-bold transition ${
                          active
                            ? "border-transparent bg-gradient-to-br from-[#3b66f5] to-[#5e5ce6] text-white shadow-md shadow-indigo-500/25"
                            : "border-[var(--line-soft)] bg-[var(--glass-strong)] hover:border-[#4361ee]/40"
                        }`}
                      >
                        <span className="flex items-center gap-1.5 truncate">
                          {fmt.type === "audio" ? (
                            <Music className="w-3.5 h-3.5 shrink-0" />
                          ) : (
                            <Film className="w-3.5 h-3.5 shrink-0" />
                          )}
                          <span className="truncate">{fmt.label}</span>
                        </span>
                        {fmt.filesize > 0 && (
                          <span
                            className={`text-[11px] tabular-nums shrink-0 ${
                              active ? "text-white/80" : "text-[var(--ink-2)]"
                            }`}
                          >
                            ~{formatBytes(fmt.filesize)}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Multi-Segment Trimming (Click anywhere on header card to toggle + Slide Down) */}
              {media.supports_trim && (
                <div className="glass-subcard overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setEnableTrim((v) => !v)}
                    aria-expanded={enableTrim}
                    className="w-full p-4 text-left space-y-2 hover:bg-white/30 dark:hover:bg-white/5 transition cursor-pointer select-none"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5">
                        <span
                          className={`w-4 h-4 rounded flex items-center justify-center border transition ${
                            enableTrim
                              ? "bg-[#3b66f5] border-[#3b66f5] text-white"
                              : "bg-white/80 dark:bg-slate-900 border-slate-400/50"
                          }`}
                        >
                          {enableTrim && (
                            <svg viewBox="0 0 12 10" className="w-2.5 h-2.5 stroke-current fill-none" strokeWidth="2">
                              <polyline points="1.5 5.2 4.5 8.2 10.5 1.8" />
                            </svg>
                          )}
                        </span>
                        <span className="inline-flex items-center gap-1.5 text-sm font-extrabold">
                          <Scissors className="w-4 h-4 text-[#3b66f5]" />
                          {t.trimToggle}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {media.duration != null && (
                          <span className="pill-tag tabular-nums">
                            Total {formatDuration(media.duration)}
                          </span>
                        )}
                        <ChevronDown
                          className={`w-4 h-4 text-[var(--ink-2)] transition-transform duration-200 ${
                            enableTrim ? "rotate-180" : ""
                          }`}
                        />
                      </div>
                    </div>

                    <p className="text-xs text-[var(--ink-2)]">{t.trimHint}</p>
                  </button>

                  <AnimatePresence initial={false}>
                    {enableTrim && media.duration != null && (
                      <motion.div
                        key="trim-slide-down"
                        initial={{ height: 0, opacity: 0 }}
                        animate={{ height: "auto", opacity: 1 }}
                        exit={{ height: 0, opacity: 0 }}
                        transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
                        className="overflow-hidden"
                      >
                        <div className="px-4 pb-4 pt-3 border-t border-[var(--line-soft)]">
                          <Suspense
                            fallback={
                              <div className="py-8 text-center text-xs font-semibold text-[var(--ink-2)]">
                                Loading NLE Timeline...
                              </div>
                            }
                          >
                            <VisualTrimTimeline
                              lang={lang}
                              duration={media.duration}
                              thumbnail={media.thumbnail}
                              previewUrl={media.preview_url}
                              previewIsHls={media.preview_is_hls}
                              youtubeId={media.youtube_id}
                              sourceUrl={media.url}
                              customFilename={customFilename}
                              segments={segments}
                              onChangeSegments={setSegments}
                              onSnapshotNotice={onNotify}
                            />
                          </Suspense>
                        </div>
                      </motion.div>
                    )}
                  </AnimatePresence>
                </div>
              )}
            </div>
          )}

          {/* IMAGES / CAROUSEL MODE */}
          {media.media_type !== "video" && media.items.length > 0 && (
            <CarouselItemsGrid
              lang={lang}
              items={media.items}
              selectedIndexes={selectedIndexes}
              trimmingItemIndex={trimmingItemIndex}
              onToggleIndex={toggleImageIndex}
              onSelectAll={() => setSelectedIndexes(new Set(media.items.map((i) => i.index)))}
              onDeselectAll={() => setSelectedIndexes(new Set())}
              onTrimVideoItem={handleTrimCarouselVideo}
            />
          )}

          {submitError && (
            <div className="flex items-center gap-2 rounded-xl bg-rose-500/12 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-semibold px-3.5 py-2.5">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{submitError}</span>
            </div>
          )}

          {/* Output Mode Switch (animated right above Download button when trimming) */}
          <AnimatePresence initial={false}>
            {media.media_type === "video" && media.supports_trim && enableTrim && (
              <motion.div
                key="bottom-output-mode-bar"
                initial={{ opacity: 0, y: 10, scale: 0.98 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.98 }}
                transition={{ type: "spring", stiffness: 360, damping: 28 }}
                className="flex flex-wrap items-center justify-between gap-2.5 p-3 rounded-2xl bg-[var(--glass-strong)] border border-[var(--line-soft)] shadow-sm"
              >
                <span className="text-xs font-extrabold text-[var(--ink-2)] px-1">
                  {lang === "th" ? "รูปแบบไฟล์เมื่อตัดหลายช่วง:" : "Multi-clip output mode:"}
                </span>
                <div className="inline-flex items-center gap-1 bg-[var(--glass-soft)] p-1 rounded-full border border-[var(--line-soft)]">
                  <button
                    type="button"
                    onClick={() => setSegmentMode("separate")}
                    className={`relative inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors ${
                      segmentMode === "separate"
                        ? "text-white"
                        : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {segmentMode === "separate" && (
                      <motion.span
                        layoutId="segmentOutputModePill"
                        transition={{ type: "spring", stiffness: 420, damping: 30 }}
                        className="absolute inset-0 rounded-full bg-gradient-to-r from-[#3b66f5] to-[#6c8cff] shadow-sm"
                      />
                    )}
                    <Archive className="w-3.5 h-3.5 relative z-10" />
                    <span className="relative z-10">
                      {lang === "th" ? "แยกไฟล์ (ZIP)" : "Separate (ZIP)"}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSegmentMode("concat")}
                    className={`relative inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-full text-xs font-bold transition-colors ${
                      segmentMode === "concat"
                        ? "text-white"
                        : "text-[var(--ink-2)] hover:text-[var(--ink)]"
                    }`}
                  >
                    {segmentMode === "concat" && (
                      <motion.span
                        layoutId="segmentOutputModePill"
                        transition={{ type: "spring", stiffness: 420, damping: 30 }}
                        className="absolute inset-0 rounded-full bg-gradient-to-r from-[#3b66f5] to-[#ff5e9a] shadow-sm"
                      />
                    )}
                    <Layers className="w-3.5 h-3.5 relative z-10" />
                    <span className="relative z-10">
                      {lang === "th" ? "ต่อเป็นคลิปเดียว (Concat)" : "Join as 1 Video (Concat)"}
                    </span>
                  </button>
                </div>
              </motion.div>
            )}
          </AnimatePresence>

          <div className="flex justify-end">
            <motion.button
              type="button"
              whileTap={{ scale: 0.97 }}
              onClick={handleEnqueue}
              disabled={submitting}
              className="glass-btn glass-btn-success w-full sm:w-auto !px-6 !py-3 text-sm"
            >
              {submitting ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  {t.addingToQueue}
                </>
              ) : (
                <>
                  <Download className="w-4 h-4" />
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span
                      key={
                        media.media_type === "video" && enableTrim
                          ? `${segmentMode}-${segments.filter((s) => s.start && s.end).length}`
                          : "default-dl"
                      }
                      initial={{ opacity: 0, y: 4 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, y: -4 }}
                      transition={{ duration: 0.16 }}
                    >
                      {media.media_type === "video"
                        ? enableTrim
                          ? segmentMode === "concat" && segments.filter((s) => s.start && s.end).length >= 2
                            ? lang === "th"
                              ? `รวม ${segments.filter((s) => s.start && s.end).length} ช่วงเป็น 1 คลิป (Concat)`
                              : `Join ${segments.filter((s) => s.start && s.end).length} clips into 1 video`
                            : `${t.addToQueue} (${segments.filter((s) => s.start && s.end).length} clips)`
                          : t.addToQueue
                        : `${t.downloadSelected} (${selectedIndexes.size})`}
                    </motion.span>
                  </AnimatePresence>
                </>
              )}
            </motion.button>
          </div>
        </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
