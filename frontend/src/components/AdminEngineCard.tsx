import React, { useEffect, useState } from "react";
import {
  AlertTriangle,
  CheckCircle2,
  Cpu,
  DownloadCloud,
  ExternalLink,
  Film,
  GitBranch,
  Loader2,
  RefreshCw,
  Wrench,
} from "lucide-react";
import { api } from "../api";
import type { Lang } from "../i18n";
import type { AppUpdateInfo, EngineStatus, EngineUpdateResult } from "../types";

interface Props {
  lang: Lang;
  onToast?: (msg: string, isErr?: boolean) => void;
}

export const AdminEngineCard: React.FC<Props> = ({ lang, onToast }) => {
  const isTh = lang === "th";
  const [status, setStatus] = useState<EngineStatus | null>(null);
  const [appUpdate, setAppUpdate] = useState<AppUpdateInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [checkingApp, setCheckingApp] = useState(false);
  const [updating, setUpdating] = useState(false);
  const [lastResult, setLastResult] = useState<EngineUpdateResult | null>(null);

  const fetchStatus = async (forceAppCheck = false) => {
    if (forceAppCheck) setCheckingApp(true);
    else setLoading(true);
    try {
      const [engRes, appRes] = await Promise.all([
        api.adminEngineStatus(),
        api.adminAppUpdateCheck(forceAppCheck),
      ]);
      setStatus(engRes);
      setAppUpdate(appRes);
      if (forceAppCheck) {
        if (!appRes.configured) {
          onToast?.(
            isTh
              ? "ยังไม่ได้ตั้งค่า github_repo ใน update_source.json หรือ .env"
              : "Set github_repo in update_source.json or .env first"
          );
        } else if (appRes.error) {
          onToast?.(`GitHub Check: ${appRes.error}`, true);
        } else if (appRes.update_available) {
          onToast?.(
            isTh
              ? `พบเวอร์ชันใหม่ v${appRes.latest_version} พร้อมให้อัปเดต!`
              : `New version v${appRes.latest_version} available!`
          );
        } else {
          onToast?.(
            isTh
              ? `แอปเป็นเวอร์ชันล่าสุดแล้ว (v${appRes.current_version})`
              : `App is up to date (v${appRes.current_version})`
          );
        }
      }
    } catch {
      // ignore
    } finally {
      setLoading(false);
      setCheckingApp(false);
    }
  };

  useEffect(() => {
    fetchStatus(false);
  }, []);

  const handleUpdate = async () => {
    if (updating) return;
    setUpdating(true);
    try {
      const res = await api.adminUpdateEngines();
      setLastResult(res);
      setStatus(res.status);
      if (res.changed_ytdlp || res.changed_gallery_dl) {
        onToast?.(
          isTh
            ? `อัปเดต Engine สำเร็จ (yt-dlp ${res.after.yt_dlp} · gallery-dl ${res.after.gallery_dl})`
            : `Updated engines (yt-dlp ${res.after.yt_dlp} · gallery-dl ${res.after.gallery_dl})`
        );
      } else {
        onToast?.(
          isTh
            ? "ตัวดูดคลิปทั้งหมดเป็นเวอร์ชันล่าสุดแล้ว"
            : "All download engines are already up to date"
        );
      }
    } catch (err) {
      onToast?.(
        err instanceof Error ? err.message : "Engine update failed",
        true
      );
    } finally {
      setUpdating(false);
    }
  };

  const restartNeeded =
    status?.yt_dlp.restart_needed || lastResult?.restart_recommended;

  return (
    <div className="glass-card p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div
            className="kpi-ic !w-8 !h-8 !rounded-xl"
            style={{ background: "linear-gradient(135deg, #0ea5e9, #3b66f5)" }}
          >
            <Wrench className="w-4 h-4" />
          </div>
          <div>
            <h2 className="text-base font-extrabold">
              {isTh
                ? "สถานะระบบ & ตัวดูดคลิป (Engine Health)"
                : "System Runtime & Engine Updater"}
            </h2>
            <p className="text-xs text-[var(--ink-2)]">
              {isTh
                ? "เช็กเวอร์ชันและอัปเดต yt-dlp / gallery-dl ภายใน .venv ได้ทันทีเมื่อแพลตฟอร์มเปลี่ยนโครงสร้างเว็บ"
                : "Check GPU/FFmpeg status and upgrade yt-dlp / gallery-dl inside .venv in one click"}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {appUpdate && (
            <span className="pill-tag tabular-nums">App v{appUpdate.current_version}</span>
          )}
          <button
            type="button"
            onClick={() => fetchStatus(true)}
            disabled={loading || checkingApp || updating}
            className="glass-btn !py-2 !px-3 text-xs"
            title={isTh ? "เช็กเวอร์ชันใหม่จาก GitHub Releases" : "Check App Update"}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading || checkingApp ? "animate-spin" : ""}`} />
            {isTh ? "เช็กอัปเดตแอป" : "Check Update"}
          </button>
          <button
            type="button"
            onClick={handleUpdate}
            disabled={updating}
            className="glass-btn glass-btn-primary !py-2 !px-4 text-xs sm:text-sm"
          >
            {updating ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin" />
                {isTh ? "กำลังอัปเดตใน .venv..." : "Updating .venv..."}
              </>
            ) : (
              <>
                <DownloadCloud className="w-4 h-4" />
                {isTh
                  ? "อัปเดต Engine (yt-dlp / gallery-dl)"
                  : "Update Engines (yt-dlp / gallery-dl)"}
              </>
            )}
          </button>
        </div>
      </div>

      {status && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <div className="glass-subcard p-3 space-y-1">
            <div className="text-[11px] font-bold text-[var(--ink-2)]">yt-dlp (Video Core)</div>
            <div className="text-sm font-extrabold tabular-nums">{status.yt_dlp.version}</div>
            <div className="text-[10.5px] text-[var(--ink-2)]">
              Loaded: {status.yt_dlp.loaded_version}
            </div>
          </div>

          <div className="glass-subcard p-3 space-y-1">
            <div className="text-[11px] font-bold text-[var(--ink-2)]">gallery-dl (Photo/Album)</div>
            <div className="text-sm font-extrabold tabular-nums">{status.gallery_dl.version}</div>
            <div className="text-[10.5px] text-[var(--ink-2)]">
              {isTh ? "พร้อมใช้ทันทีหลังอัปเดต" : "Hot-ready subprocess"}
            </div>
          </div>

          <div className="glass-subcard p-3 space-y-1">
            <div className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--ink-2)]">
              <Cpu className="w-3 h-3 text-[#3b66f5]" />
              GPU / Hardware Encoder
            </div>
            <div className="text-sm font-extrabold truncate" title={status.ffmpeg.hw_encoder}>
              {status.ffmpeg.hw_encoder}
            </div>
            <div className="text-[10.5px] text-[var(--ink-2)]">
              {isTh
                ? `${status.runtime.max_concurrent_jobs} คิว · FFmpeg max ${status.runtime.max_ffmpeg_concurrency}`
                : `${status.runtime.max_concurrent_jobs} slots · FFmpeg max ${status.runtime.max_ffmpeg_concurrency}`}
            </div>
          </div>

          <div className="glass-subcard p-3 space-y-1">
            <div className="inline-flex items-center gap-1 text-[11px] font-bold text-[var(--ink-2)]">
              <Film className="w-3 h-3 text-[#3b66f5]" />
              FFmpeg & Python
            </div>
            <div className="text-xs font-extrabold truncate" title={status.ffmpeg.version}>
              {status.ffmpeg.version}
            </div>
            <div className="text-[10.5px] text-[var(--ink-2)]">
              Python {status.runtime.python} ({status.runtime.os})
            </div>
          </div>
        </div>
      )}

      {appUpdate && (
        <div
          className={`flex flex-wrap items-center justify-between gap-2.5 rounded-2xl px-4 py-3 text-xs border ${
            appUpdate.update_available
              ? "bg-[#3b66f5]/10 border-[#3b66f5]/35 text-[var(--ink)]"
              : "bg-[var(--glass-soft)] border-[var(--line-soft)] text-[var(--ink-2)]"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <GitBranch className="w-4 h-4 text-[#3b66f5] shrink-0" />
            {!appUpdate.configured ? (
              <span>
                {isTh
                  ? "Auto-Update (GitHub Releases): ยังไม่ได้ระบุชื่อ repo ใน update_source.json หรือ GITHUB_UPDATE_REPO ใน .env"
                  : "Auto-Update (GitHub Releases): Set github_repo in update_source.json or GITHUB_UPDATE_REPO in .env"}
              </span>
            ) : appUpdate.error ? (
              <span className="text-amber-600 dark:text-amber-400 font-semibold">
                {isTh
                  ? `เช็กอัปเดตจาก ${appUpdate.github_repo} ไม่สำเร็จ (${appUpdate.error})`
                  : `Update check failed for ${appUpdate.github_repo} (${appUpdate.error})`}
              </span>
            ) : appUpdate.update_available ? (
              <span className="font-bold text-[#3b66f5]">
                {isTh
                  ? `พบเวอร์ชันใหม่ v${appUpdate.latest_version} (ปัจจุบัน v${appUpdate.current_version}) — ปิดแล้วเปิด start-windows.bat / start-mac.command เพื่ออัปเดตอัตโนมัติได้เลย!`
                  : `Update available: v${appUpdate.latest_version} (current v${appUpdate.current_version}) — restart the launcher to auto-update!`}
              </span>
            ) : (
              <span>
                {isTh
                  ? `แอปเป็นเวอร์ชันล่าสุดแล้ว (v${appUpdate.current_version} · ${appUpdate.github_repo})`
                  : `Up to date (v${appUpdate.current_version} · ${appUpdate.github_repo})`}
              </span>
            )}
          </div>
          {appUpdate.configured && appUpdate.release_url && (
            <a
              href={appUpdate.release_url}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1 font-bold text-[#3b66f5] hover:underline shrink-0"
            >
              <span>GitHub Releases</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          )}
        </div>
      )}

      {lastResult && (
        <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-emerald-500/12 border border-emerald-500/30 px-4 py-2.5 text-xs font-bold text-emerald-700 dark:text-emerald-300">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>
            yt-dlp: {lastResult.before.yt_dlp} → {lastResult.after.yt_dlp} · gallery-dl:{" "}
            {lastResult.before.gallery_dl} → {lastResult.after.gallery_dl}
          </span>
        </div>
      )}

      {restartNeeded && (
        <div className="flex items-start gap-2.5 rounded-2xl bg-amber-500/12 border border-amber-500/35 px-4 py-3 text-xs text-amber-800 dark:text-amber-200">
          <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
          <div className="space-y-0.5">
            <div className="font-extrabold">
              {isTh
                ? "อัปเดต yt-dlp รุ่นใหม่ลง .venv แล้ว — แนะนำรีสตาร์ตโปรแกรม 1 รอบ"
                : "New yt-dlp installed — please restart the launcher once"}
            </div>
            <div className="text-[11px] opacity-90">
              {isTh
                ? "ปิดหน้าต่าง Command Prompt / Terminal แล้วเปิด start-windows.bat (หรือ start-mac.command) ใหม่อีกครั้งเพื่อให้ yt-dlp รุ่นใหม่โหลดเข้าหน่วยความจำ"
                : "Close the launcher window and double-click start-windows.bat / start-mac.command again so the new yt-dlp module loads cleanly."}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
