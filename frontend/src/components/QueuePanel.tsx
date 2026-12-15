import React, { useEffect, useMemo, useState } from "react";
import { motion } from "framer-motion";
import {
  Archive,
  Check,
  CheckCircle2,
  Clock,
  Download,
  FileDown,
  FolderCheck,
  FolderInput,
  FolderOpen,
  Layers,
  Loader2,
  Save,
  Scissors,
  Sparkles,
  Trash2,
  X,
  XCircle,
} from "lucide-react";
import { formatBytes, formatDuration } from "../api";
import { translations, type Lang } from "../i18n";
import type { DownloadJob } from "../types";
import {
  type FsDirectoryHandle,
  isDirectoryPickerSupported,
  isSaveAsSupported,
  loadPersistedDirectoryHandle,
  persistDirectoryHandle,
  pickOutputDirectory,
  saveUrlToDirectory,
  saveUrlWithSaveAsDialog,
  triggerBrowserDownload,
} from "../utils/fileSaver";

interface Props {
  jobs: DownloadJob[];
  lang: Lang;
  onDeleteJob: (jobId: string) => void;
  onClearFinished: () => void;
  onNotify?: (msg: string, isErr?: boolean) => void;
}

const SAVED_KEYS_STORAGE = "tmd_saved_file_keys";

function loadSavedFileKeys(): Set<string> {
  try {
    const raw = localStorage.getItem(SAVED_KEYS_STORAGE);
    if (!raw) return new Set();
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? new Set(arr.filter((v): v is string => typeof v === "string")) : new Set();
  } catch {
    return new Set();
  }
}

export const QueuePanel: React.FC<Props> = ({
  jobs,
  lang,
  onDeleteJob,
  onClearFinished,
  onNotify,
}) => {
  const isTh = lang === "th";
  const t = translations[lang];
  const hasFinished = jobs.some((j) =>
    ["completed", "failed", "cancelled"].includes(j.status)
  );
  const canPickDir = isDirectoryPickerSupported();
  const canSaveAs = isSaveAsSupported();

  const [dirHandle, setDirHandle] = useState<FsDirectoryHandle | null>(null);
  const [savingKey, setSavingKey] = useState<string | null>(null);
  const [savedKeys, setSavedKeys] = useState<Set<string>>(() => loadSavedFileKeys());

  const markFilesSaved = (jobId: string, filenames: string[]) => {
    setSavedKeys((prev) => {
      const next = new Set(prev);
      for (const name of filenames) {
        next.add(`${jobId}::${name}`);
      }
      try {
        const trimmed = Array.from(next).slice(-250);
        localStorage.setItem(SAVED_KEYS_STORAGE, JSON.stringify(trimmed));
      } catch {
        // ignore storage quota
      }
      return next;
    });
  };

  const isJobPendingSave = (job: DownloadJob): boolean => {
    if (job.status !== "completed" || job.files.length === 0) return false;
    const normal = job.files.filter((f) => !f.is_zip);
    const primaryMedia = normal.filter((f) => f.name !== "credits.txt");
    const targets = primaryMedia.length > 0 ? primaryMedia : normal;
    return targets.some((f) => !savedKeys.has(`${job.job_id}::${f.name}`));
  };

  const pendingSaveCount = useMemo(
    () => jobs.filter(isJobPendingSave).length,
    [jobs, savedKeys]
  );

  useEffect(() => {
    let active = true;
    loadPersistedDirectoryHandle().then((h) => {
      if (active && h) setDirHandle(h);
    });
    return () => {
      active = false;
    };
  }, []);

  const handleChooseFolder = async () => {
    try {
      const picked = await pickOutputDirectory();
      if (!picked) return;
      setDirHandle(picked);
      onNotify?.(
        isTh
          ? `ตั้งโฟลเดอร์ปลายทางเป็น "${picked.name}" แล้ว (กดโหลดจะบันทึกลงโฟลเดอร์นี้ทันที)`
          : `Default output folder set to "${picked.name}"`
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : "Could not select folder", true);
    }
  };

  const handleClearFolder = async () => {
    setDirHandle(null);
    await persistDirectoryHandle(null);
    onNotify?.(
      isTh
        ? "กลับไปใช้โฟลเดอร์ Downloads ปกติของเบราว์เซอร์แล้ว"
        : "Switched back to default browser Downloads"
    );
  };

  const handlePrimaryDownload = async (
    key: string,
    job: DownloadJob,
    url: string,
    filename: string,
    isZip = false
  ) => {
    const namesToMark = isZip
      ? [filename, ...job.files.filter((f) => !f.is_zip).map((f) => f.name)]
      : [filename];

    if (!dirHandle) {
      triggerBrowserDownload(url, filename);
      markFilesSaved(job.job_id, namesToMark);
      return;
    }
    setSavingKey(key);
    try {
      await saveUrlToDirectory(dirHandle, url, filename);
      markFilesSaved(job.job_id, namesToMark);
      onNotify?.(
        isTh
          ? `บันทึก "${filename}" ลงโฟลเดอร์ "${dirHandle.name}" เรียบร้อย`
          : `Saved "${filename}" to "${dirHandle.name}"`
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : "Save failed", true);
    } finally {
      setSavingKey(null);
    }
  };

  const handleSaveAs = async (
    key: string,
    job: DownloadJob,
    url: string,
    filename: string,
    isZip = false
  ) => {
    setSavingKey(key);
    try {
      const saved = await saveUrlWithSaveAsDialog(url, filename);
      if (saved) {
        const namesToMark = isZip
          ? [filename, ...job.files.filter((f) => !f.is_zip).map((f) => f.name)]
          : [filename];
        markFilesSaved(job.job_id, namesToMark);
        onNotify?.(
          isTh ? `บันทึก "${filename}" เรียบร้อย` : `Saved "${filename}"`
        );
      }
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : "Save As failed", true);
    } finally {
      setSavingKey(null);
    }
  };

  const handleSaveAllToFolder = async (job: DownloadJob) => {
    if (!dirHandle) return;
    const files = job.files.filter((f) => !f.is_zip);
    if (files.length === 0) return;
    setSavingKey(`all:${job.job_id}`);
    try {
      for (const f of files) {
        await saveUrlToDirectory(dirHandle, f.download_url, f.name);
      }
      markFilesSaved(
        job.job_id,
        files.map((f) => f.name)
      );
      onNotify?.(
        isTh
          ? `บันทึกครบ ${files.length} ไฟล์ลงโฟลเดอร์ "${dirHandle.name}" เรียบร้อย`
          : `Saved all ${files.length} files to "${dirHandle.name}"`
      );
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : "Batch save failed", true);
    } finally {
      setSavingKey(null);
    }
  };

  return (
    <div className="glass-card p-5">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex items-center gap-2.5">
          <div
            className="kpi-ic !w-8 !h-8 !rounded-xl"
            style={{ background: "linear-gradient(135deg, #3b66f5, #ff5e9a)" }}
          >
            <FileDown className="w-4 h-4" />
          </div>
          <h3 className="text-base font-extrabold">{t.queueTitle}</h3>
          <span className="pill-tag tabular-nums">{jobs.length}</span>
          {pendingSaveCount > 0 && (
            <motion.span
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: [1, 1.04, 1] }}
              transition={{
                opacity: { duration: 0.2 },
                scale: { repeat: Infinity, duration: 2.2, ease: "easeInOut" },
              }}
              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[11px] font-extrabold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/35 tabular-nums shadow-sm"
            >
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-ping" />
              {isTh
                ? `รอคุณกดบันทึก ${pendingSaveCount} งาน`
                : `${pendingSaveCount} ready to save`}
            </motion.span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canPickDir && (
            dirHandle ? (
              <div className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 border border-emerald-500/35 pl-2.5 pr-1 py-1 text-xs font-bold text-emerald-700 dark:text-emerald-300">
                <button
                  type="button"
                  onClick={handleChooseFolder}
                  className="inline-flex items-center gap-1.5 hover:underline"
                  title={isTh ? "เปลี่ยนโฟลเดอร์ปลายทาง" : "Change output folder"}
                >
                  <FolderCheck className="w-3.5 h-3.5 shrink-0" />
                  <span className="max-w-[140px] truncate">{dirHandle.name}</span>
                </button>
                <button
                  type="button"
                  onClick={handleClearFolder}
                  className="p-0.5 rounded-full hover:bg-emerald-500/20 transition"
                  title={isTh ? "ล้างโฟลเดอร์ (กลับไปใช้ Downloads)" : "Reset to browser Downloads"}
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={handleChooseFolder}
                className="glass-btn !py-1.5 !px-3 !text-xs"
                title={
                  isTh
                    ? "ตั้งโฟลเดอร์ปลายทางประจำ (เช่น โฟลเดอร์งานข่าว / SSD)"
                    : "Choose default save folder"
                }
              >
                <FolderInput className="w-3.5 h-3.5 text-[#3b66f5]" />
                {isTh ? "เลือกโฟลเดอร์เซฟ" : "Output Folder"}
              </button>
            )
          )}
          {hasFinished && (
            <button
              type="button"
              onClick={onClearFinished}
              className="glass-btn !py-1.5 !px-3.5 !text-xs"
            >
              <Trash2 className="w-3.5 h-3.5" />
              {t.clearFinished}
            </button>
          )}
        </div>
      </div>

      {jobs.length === 0 ? (
        <div className="text-center py-9 text-sm font-medium text-[var(--ink-2)] border border-dashed border-[var(--line-soft)] rounded-2xl bg-[var(--glass-soft)]">
          {t.noJobs}
        </div>
      ) : (
        <div className="space-y-3">
          {jobs.map((job) => {
            const zipFile = job.files.find((f) => f.is_zip);
            const normalFiles = job.files.filter((f) => !f.is_zip);
            const pendingSave = isJobPendingSave(job);
            return (
              <div
                key={job.job_id}
                className={`glass-subcard p-4 space-y-2.5 transition-all duration-300 ${
                  pendingSave ? "ready-cta-card bg-emerald-50/35 dark:bg-emerald-950/15" : ""
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5 mb-1">
                      <span className="pill-tag uppercase !py-0.5 !px-2 !text-[10.5px]">
                        {job.platform}
                      </span>
                      <span className="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[var(--glass-strong)] border border-[var(--line-soft)] text-[var(--ink-2)]">
                        {job.format_label}
                      </span>
                      {job.segments.length > 0 && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-amber-500/15 text-amber-700 dark:text-amber-300 tabular-nums">
                          <Scissors className="w-3 h-3" />
                          {job.segments
                            .map((s) => `${formatDuration(s.start)}-${formatDuration(s.end)}`)
                            .join(", ")}
                        </span>
                      )}
                      {job.segment_mode === "concat" && job.segments.length >= 2 && (
                        <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-pink-500/15 text-pink-600 dark:text-pink-300">
                          <Layers className="w-3 h-3" />
                          Concat · {job.segments.length} clips
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-extrabold truncate" title={job.title}>
                      {job.title}
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => onDeleteJob(job.job_id)}
                    className="glass-btn glass-btn-danger !p-1.5 shrink-0"
                    title={job.status === "running" || job.status === "queued" ? t.cancel : t.remove}
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* Progress Bar */}
                {(job.status === "queued" || job.status === "running") && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-semibold text-[var(--ink-2)]">
                      <span className="inline-flex items-center gap-1.5">
                        {job.status === "running" ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin text-[#3b66f5]" />
                        ) : (
                          <Clock className="w-3.5 h-3.5 text-amber-500" />
                        )}
                        {job.status_text}
                      </span>
                      <span className="tabular-nums font-extrabold text-[var(--ink)]">
                        {Math.round(job.progress)}%
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-slate-400/20 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-[#3b66f5] via-[#6c8cff] to-[#ff5e9a] transition-all duration-300"
                        style={{ width: `${Math.max(4, job.progress)}%` }}
                      />
                    </div>
                  </div>
                )}

                {job.status === "failed" && (
                  <div className="flex items-start gap-2 text-xs font-semibold text-rose-600 dark:text-rose-400 bg-rose-500/12 border border-rose-500/25 rounded-xl px-3 py-2">
                    <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span className="break-all">{job.error || "Download failed"}</span>
                  </div>
                )}

                {job.status === "cancelled" && (
                  <div className="text-xs font-semibold text-[var(--ink-2)]">Cancelled</div>
                )}

                {/* Completed File Buttons */}
                {job.status === "completed" && (
                  <div className="space-y-2.5 pt-1">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      {pendingSave ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-extrabold bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30">
                          <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse" />
                          <Sparkles className="w-3.5 h-3.5 text-emerald-500" />
                          {isTh
                            ? `พร้อมแล้ว! กดบันทึกลงเครื่องเลย (${normalFiles.length} ${t.files})`
                            : `Ready! Click Save to device (${normalFiles.length} ${t.files})`}
                          {dirHandle && ` → ${dirHandle.name}`}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-600 dark:text-emerald-400 tabular-nums">
                          <CheckCircle2 className="w-4 h-4" />
                          {isTh
                            ? `บันทึกลงเครื่องแล้ว (${normalFiles.length} ${t.files})`
                            : `Saved to device (${normalFiles.length} ${t.files})`}
                        </span>
                      )}
                      <div className="flex flex-wrap items-center gap-1.5">
                        {dirHandle && normalFiles.length >= 2 && (
                          <button
                            type="button"
                            disabled={savingKey === `all:${job.job_id}`}
                            onClick={() => handleSaveAllToFolder(job)}
                            className={`glass-btn glass-btn-success !py-1.5 !px-3 !text-xs ${
                              pendingSave ? "btn-shimmer-cta" : ""
                            }`}
                          >
                            {savingKey === `all:${job.job_id}` ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <FolderOpen className="w-3.5 h-3.5" />
                            )}
                            {isTh ? `เซฟทั้งหมดลง "${dirHandle.name}"` : `Save All → ${dirHandle.name}`}
                          </button>
                        )}
                        {zipFile && (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              disabled={savingKey === `zip:${job.job_id}`}
                              onClick={() =>
                                handlePrimaryDownload(
                                  `zip:${job.job_id}`,
                                  job,
                                  zipFile.download_url,
                                  zipFile.name,
                                  true
                                )
                              }
                              className={`glass-btn glass-btn-primary !py-1.5 !px-3.5 !text-xs ${
                                pendingSave ? "btn-shimmer-cta" : ""
                              }`}
                            >
                              {savingKey === `zip:${job.job_id}` ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              ) : (
                                <Archive className="w-3.5 h-3.5" />
                              )}
                              {t.downloadZip} ({formatBytes(zipFile.size_bytes)})
                            </button>
                            {canSaveAs && (
                              <button
                                type="button"
                                disabled={savingKey === `zip-as:${job.job_id}`}
                                onClick={() =>
                                  handleSaveAs(
                                    `zip-as:${job.job_id}`,
                                    job,
                                    zipFile.download_url,
                                    zipFile.name,
                                    true
                                  )
                                }
                                className="glass-btn !py-1.5 !px-2.5 !text-xs"
                                title={isTh ? "Save As (เลือกที่เซฟไฟล์ ZIP เอง)" : "Save ZIP As..."}
                              >
                                {savingKey === `zip-as:${job.job_id}` ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <Save className="w-3.5 h-3.5 text-[#3b66f5]" />
                                )}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {normalFiles.map((file) => {
                        const dlKey = `dl:${job.job_id}:${file.name}`;
                        const asKey = `as:${job.job_id}:${file.name}`;
                        const fileSaved = savedKeys.has(`${job.job_id}::${file.name}`);
                        const isCreditTxt = file.name === "credits.txt";
                        const highlightCta = !fileSaved && !isCreditTxt;
                        return (
                          <div key={file.name} className="inline-flex items-center gap-1 max-w-full">
                            <button
                              type="button"
                              disabled={savingKey === dlKey}
                              onClick={() =>
                                handlePrimaryDownload(
                                  dlKey,
                                  job,
                                  file.download_url,
                                  file.name,
                                  false
                                )
                              }
                              className={`glass-btn !py-1.5 !px-3.5 !text-xs max-w-full transition-all ${
                                highlightCta
                                  ? "glass-btn-success btn-shimmer-cta font-extrabold shadow-md shadow-emerald-500/20"
                                  : fileSaved
                                    ? "!bg-emerald-500/10 !border-emerald-500/30 text-[var(--ink)]"
                                    : ""
                              }`}
                              title={
                                dirHandle
                                  ? isTh
                                    ? `คลิกเพื่อเซฟลงโฟลเดอร์ "${dirHandle.name}"`
                                    : `Save directly into "${dirHandle.name}"`
                                  : isTh
                                    ? "คลิกเพื่อบันทึกลงเครื่อง"
                                    : "Click to save to your device"
                              }
                            >
                              {savingKey === dlKey ? (
                                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                              ) : fileSaved ? (
                                <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                              ) : (
                                <Download
                                  className={`w-3.5 h-3.5 shrink-0 ${
                                    highlightCta ? "text-white animate-bounce" : "text-emerald-500"
                                  }`}
                                />
                              )}
                              {highlightCta && (
                                <span className="shrink-0">
                                  {dirHandle
                                    ? isTh
                                      ? `เซฟลง ${dirHandle.name}:`
                                      : `Save → ${dirHandle.name}:`
                                    : isTh
                                      ? "บันทึกลงเครื่อง:"
                                      : "Save:"}
                                </span>
                              )}
                              {fileSaved && (
                                <span className="text-emerald-600 dark:text-emerald-400 font-bold shrink-0">
                                  {isTh ? "บันทึกแล้ว ·" : "Saved ·"}
                                </span>
                              )}
                              <span className="truncate max-w-[200px]">{file.name}</span>
                              <span
                                className={`tabular-nums shrink-0 ${
                                  highlightCta ? "text-white/85" : "text-[var(--ink-2)]"
                                }`}
                              >
                                ({formatBytes(file.size_bytes)})
                              </span>
                            </button>
                            {canSaveAs && (
                              <button
                                type="button"
                                disabled={savingKey === asKey}
                                onClick={() =>
                                  handleSaveAs(asKey, job, file.download_url, file.name, false)
                                }
                                className="glass-btn !py-1.5 !px-2.5 !text-[11px] shrink-0"
                                title={isTh ? "Save As... (เลือกโฟลเดอร์เซฟเอง)" : "Save As..."}
                              >
                                {savingKey === asKey ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <>
                                    <Save className="w-3.5 h-3.5 text-[#3b66f5]" />
                                    <span className="hidden sm:inline">Save As</span>
                                  </>
                                )}
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
