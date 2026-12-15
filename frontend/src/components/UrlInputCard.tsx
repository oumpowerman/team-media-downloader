import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  AlertCircle,
  ClipboardPaste,
  Layers,
  Loader2,
  Search,
} from "lucide-react";
import { translations, type Lang } from "../i18n";
import { BatchDownloaderPanel } from "./BatchDownloaderPanel";

interface Props {
  lang: Lang;
  inputMode: "single" | "batch";
  onChangeMode: (mode: "single" | "batch") => void;
  url: string;
  onChangeUrl: (next: string) => void;
  urlInputRef: React.RefObject<HTMLInputElement>;
  inspecting: boolean;
  inspectError: string;
  onInspect: (e?: React.FormEvent) => void;
  onPaste: () => void;
  onInputPaste: (e: React.ClipboardEvent<HTMLInputElement>) => void;
  onBatchCreated?: (count: number) => void;
  onNotify?: (msg: string, isErr?: boolean) => void;
}

export const UrlInputCard: React.FC<Props> = ({
  lang,
  inputMode,
  onChangeMode,
  url,
  onChangeUrl,
  urlInputRef,
  inspecting,
  inspectError,
  onInspect,
  onPaste,
  onInputPaste,
  onBatchCreated,
  onNotify,
}) => {
  const t = translations[lang];

  return (
    <div className={`glass-card rim-light-card p-5 space-y-3.5 ${inspecting ? "rim-light-loop" : ""}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <AnimatePresence mode="wait" initial={false}>
          <motion.span
            key={inputMode}
            initial={{ opacity: 0, y: -5 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 5 }}
            transition={{ duration: 0.16, ease: "easeOut" }}
            className="text-xs font-extrabold text-[var(--ink-2)]"
          >
            {inputMode === "single"
              ? lang === "th"
                ? "โหมดวางลิงก์เดียว (ปรับแต่ง & ตัดช่วงได้)"
                : "Single URL Mode (Inspect & Multi-Trim)"
              : lang === "th"
                ? "โหมดวางหลายลิงก์ (ส่งเข้าคิว 10 ช่องพร้อมกัน)"
                : "Batch Multi-URL Mode (Up to 30 links at once)"}
          </motion.span>
        </AnimatePresence>

        <div className="inline-flex items-center gap-1 bg-[var(--glass-soft)] p-1 rounded-full border border-[var(--line-soft)]">
          {(
            [
              { id: "single" as const, icon: Search, label: lang === "th" ? "ลิงก์เดียว" : "Single" },
              { id: "batch" as const, icon: Layers, label: lang === "th" ? "หลายลิงก์ (Batch)" : "Batch URLs" },
            ] as const
          ).map((opt) => {
            const Icon = opt.icon;
            const active = inputMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeMode(opt.id)}
                className={`relative inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold transition-colors ${
                  active ? "text-white" : "text-[var(--ink-2)] hover:text-[var(--ink-1)]"
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="urlInputModePill"
                    className="absolute inset-0 rounded-full bg-gradient-to-br from-[#3b66f5] to-[#5e5ce6] shadow-sm shadow-indigo-500/25"
                    transition={{ type: "spring", stiffness: 420, damping: 32, mass: 0.85 }}
                  />
                )}
                <Icon className="w-3 h-3 relative z-10" />
                <span className="relative z-10">{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <AnimatePresence mode="wait" initial={false}>
        {inputMode === "single" ? (
          <motion.div
            key="mode-single"
            initial={{ height: 0, opacity: 0, y: -6 }}
            animate={{
              height: "auto",
              opacity: 1,
              y: 0,
              transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
            }}
            exit={{
              height: 0,
              opacity: 0,
              y: -4,
              transition: { duration: 0.18, ease: [0.4, 0, 1, 1] },
            }}
            className="overflow-hidden"
          >
            <form onSubmit={onInspect} className="space-y-3 pt-0.5">
              <div className="flex flex-col sm:flex-row gap-2.5">
                <div className="relative flex-1">
                  <input
                    ref={urlInputRef}
                    type="url"
                    value={url}
                    onChange={(e) => onChangeUrl(e.target.value)}
                    onPaste={onInputPaste}
                    placeholder={t.pastePlaceholder}
                    required
                    autoFocus
                    className="glass-input !pr-24 !py-3"
                  />
                  <button
                    type="button"
                    onClick={onPaste}
                    className="glass-btn !py-1.5 !px-3 !text-xs absolute right-2 top-1/2 -translate-y-1/2"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    {t.pasteBtn}
                  </button>
                </div>
                <button
                  type="submit"
                  disabled={inspecting || !url.trim()}
                  className="glass-btn glass-btn-primary !px-6 !py-3 text-sm shrink-0"
                >
                  {inspecting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      {t.inspecting}
                    </>
                  ) : (
                    <>
                      <Search className="w-4 h-4" />
                      {t.inspectBtn}
                    </>
                  )}
                </button>
              </div>

              <p className="text-xs font-medium text-[var(--ink-2)]">{t.supportedPlatforms}</p>

              {inspectError && (
                <div className="flex items-center gap-2 rounded-xl bg-rose-500/12 border border-rose-500/30 text-rose-600 dark:text-rose-400 text-xs font-semibold px-3.5 py-2.5">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{inspectError}</span>
                </div>
              )}
            </form>
          </motion.div>
        ) : (
          <motion.div
            key="mode-batch"
            initial={{ height: 0, opacity: 0, y: -6 }}
            animate={{
              height: "auto",
              opacity: 1,
              y: 0,
              transition: { duration: 0.28, ease: [0.22, 1, 0.36, 1] },
            }}
            exit={{
              height: 0,
              opacity: 0,
              y: -4,
              transition: { duration: 0.18, ease: [0.4, 0, 1, 1] },
            }}
            className="overflow-hidden"
          >
            <div className="pt-0.5">
              <BatchDownloaderPanel
                lang={lang}
                onNotify={onNotify}
                onBatchCreated={(count) => {
                  onBatchCreated?.(count);
                }}
              />
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
