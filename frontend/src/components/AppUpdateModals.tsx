import React from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  ArrowRight,
  CheckCircle2,
  ExternalLink,
  Rocket,
  Sparkles,
  X,
} from "lucide-react";
import type { Lang } from "../i18n";
import type { AppUpdateInfo } from "../types";

export type UpdateModalKind = "update_available" | "whats_new" | null;

interface Props {
  lang: Lang;
  modalKind: UpdateModalKind;
  info: AppUpdateInfo | null;
  onCloseWhatsNew: () => void;
  onRemindLater: () => void;
  onSkipVersion: (version: string) => void;
}

function parseBulletLines(raw: string): string[] {
  return raw
    .split(/\r?\n/)
    .map((line) => line.replace(/^[-*•]\s*/, "").trim())
    .filter(Boolean)
    .slice(0, 8);
}

export const AppUpdateModals: React.FC<Props> = ({
  lang,
  modalKind,
  info,
  onCloseWhatsNew,
  onRemindLater,
  onSkipVersion,
}) => {
  const isTh = lang === "th";
  const isOpen = Boolean(modalKind && info);
  const isUpdateAvailable = modalKind === "update_available";
  const bullets =
    info && modalKind
      ? parseBulletLines(
          isUpdateAvailable
            ? info.release_notes || ""
            : info.local_changelog || info.release_notes || ""
        )
      : [];

  const handleClose = () => {
    if (isUpdateAvailable) {
      onRemindLater();
    } else {
      onCloseWhatsNew();
    }
  };

  return (
    <AnimatePresence>
      {isOpen && info && (
      <motion.div
        key={`modal-backdrop-${modalKind}`}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.2 }}
        onClick={handleClose}
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/50 backdrop-blur-sm"
      >
        <motion.div
          key={`modal-card-${modalKind}`}
          initial={{ opacity: 0, y: 18, scale: 0.95 }}
          animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, y: 12, scale: 0.96 }}
          transition={{ type: "spring", stiffness: 360, damping: 28 }}
          onClick={(e) => e.stopPropagation()}
          className="glass-card rim-light-card rim-light-once w-full max-w-md p-6 space-y-4 shadow-2xl"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className="kpi-ic !w-10 !h-10 !rounded-2xl shrink-0"
                style={{
                  background: isUpdateAvailable
                    ? "linear-gradient(135deg, #3b66f5, #ff5e9a)"
                    : "linear-gradient(135deg, #10b981, #3b66f5)",
                }}
              >
                {isUpdateAvailable ? (
                  <Rocket className="w-5 h-5" />
                ) : (
                  <Sparkles className="w-5 h-5" />
                )}
              </div>
              <div>
                <h3 className="text-base font-extrabold leading-snug">
                  {isUpdateAvailable
                    ? isTh
                      ? "มีอัปเดตเวอร์ชันใหม่พร้อมใช้งาน!"
                      : "New App Update Available!"
                    : isTh
                      ? `อัปเดตเป็น v${info.current_version} แล้ว!`
                      : `Updated to v${info.current_version}!`}
                </h3>
                <div className="flex flex-wrap items-center gap-1.5 mt-1 text-xs font-bold">
                  {isUpdateAvailable ? (
                    <>
                      <span className="pill-tag !py-0.5 !px-2 text-[11px] tabular-nums">
                        v{info.current_version}
                      </span>
                      <ArrowRight className="w-3.5 h-3.5 text-[var(--ink-2)]" />
                      <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-gradient-to-r from-[#3b66f5] to-[#ff5e9a] text-white shadow-sm tabular-nums">
                        v{info.latest_version}
                      </span>
                    </>
                  ) : (
                    <span className="text-[var(--ink-2)]">
                      {isTh
                        ? "สรุปฟีเจอร์และสิ่งที่ปรับปรุงในเวอร์ชันนี้"
                        : "Here is what's new in this version"}
                    </span>
                  )}
                </div>
              </div>
            </div>

            <button
              type="button"
              onClick={handleClose}
              className="glass-btn !p-1.5 shrink-0"
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {bullets.length > 0 && (
            <div className="glass-subcard p-3.5 space-y-2 max-h-56 overflow-y-auto">
              <div className="text-[11px] font-extrabold uppercase tracking-wide text-[var(--ink-2)]">
                {isTh ? "มีอะไรใหม่บ้าง" : "Release Highlights"}
              </div>
              <ul className="space-y-1.5 text-xs font-semibold text-[var(--ink)]">
                {bullets.map((line, i) => (
                  <li key={i} className="flex items-start gap-2 leading-relaxed">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500 shrink-0 mt-0.5" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {isUpdateAvailable && (
            <div className="rounded-2xl bg-[#3b66f5]/10 border border-[#3b66f5]/25 px-3.5 py-2.5 text-xs font-semibold text-[var(--ink)] leading-relaxed">
              {isTh
                ? "วิธีอัปเดตอัตโนมัติ: ปิดหน้าต่างโปรแกรมแล้วดับเบิลคลิก start-windows.bat (หรือ start-mac.command) ใหม่แล้วกด Y ระบบจะโหลดมาทับให้เองโดยไฟล์ .env และประวัติทั้งหมดยังอยู่ครบครับ"
                : "How to auto-update: Close the app launcher window, re-open start-windows.bat / start-mac.command, and press Y. Your .env and history stay intact."}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
            {isUpdateAvailable ? (
              <>
                <button
                  type="button"
                  onClick={() => onSkipVersion(info.latest_version)}
                  className="glass-btn !py-2 !px-3 text-xs text-[var(--ink-2)]"
                >
                  {isTh ? "ข้ามเวอร์ชันนี้" : "Skip this version"}
                </button>
                <button
                  type="button"
                  onClick={onRemindLater}
                  className="glass-btn !py-2 !px-3.5 text-xs"
                >
                  {isTh ? "เตือนรอบหน้า" : "Remind later"}
                </button>
                {info.release_url && (
                  <a
                    href={info.release_url}
                    target="_blank"
                    rel="noreferrer"
                    className="glass-btn glass-btn-primary !py-2 !px-4 text-xs"
                  >
                    <span>{isTh ? "ดู GitHub Release" : "Open Release"}</span>
                    <ExternalLink className="w-3.5 h-3.5" />
                  </a>
                )}
              </>
            ) : (
              <button
                type="button"
                onClick={onCloseWhatsNew}
                className="glass-btn glass-btn-primary !py-2.5 !px-5 text-xs sm:text-sm w-full sm:w-auto"
              >
                <Sparkles className="w-4 h-4" />
                {isTh ? "รับทราบ · เริ่มใช้งานเลย!" : "Got it · Let's go!"}
              </button>
            )}
          </div>
        </motion.div>
      </motion.div>
      )}
    </AnimatePresence>
  );
};
