import React, { Suspense, lazy, useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import {
  Clock,
  Download,
  Globe,
  LogOut,
  Moon,
  Shield,
  Sparkles,
  Sun,
} from "lucide-react";
import { api } from "./api";
import { AmbientPastelBackground } from "./components/AmbientPastelBackground";
import { AppUpdateModals, type UpdateModalKind } from "./components/AppUpdateModals";
import { CapacityBar } from "./components/CapacityBar";
import { DownloaderView } from "./components/DownloaderView";
import { LoginView } from "./components/LoginView";
import { QueuePanel } from "./components/QueuePanel";
import type { MascotReaction } from "./components/mascot/AvatarMascotWalker";
import { translations, type Lang } from "./i18n";
import type { AppUpdateInfo, CapacityStatus, DownloadJob, User } from "./types";

const HistoryView = lazy(() =>
  import("./components/HistoryView").then((m) => ({ default: m.HistoryView }))
);
const AdminView = lazy(() =>
  import("./components/AdminView").then((m) => ({ default: m.AdminView }))
);
const AvatarMascotWalker = lazy(() =>
  import("./components/mascot/AvatarMascotWalker").then((m) => ({
    default: m.AvatarMascotWalker,
  }))
);

type Tab = "download" | "history" | "admin";

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [tab, setTab] = useState<Tab>("download");
  const [lang, setLang] = useState<Lang>(
    () => (localStorage.getItem("tmd_lang") as Lang) || "th"
  );
  // Default to Apple iOS Pastel Light Glassmorphism (matching QuickFX Admin)
  const [dark, setDark] = useState<boolean>(
    () => localStorage.getItem("tmd_theme") === "dark"
  );

  const [jobs, setJobs] = useState<DownloadJob[]>([]);
  const [capacity, setCapacity] = useState<CapacityStatus | null>(null);
  const [prefillUrl, setPrefillUrl] = useState<string>("");
  const [toast, setToast] = useState<{ msg: string; err: boolean } | null>(null);
  const [mascotReaction, setMascotReaction] = useState<MascotReaction | null>(null);
  const [appUpdateInfo, setAppUpdateInfo] = useState<AppUpdateInfo | null>(null);
  const [updateModal, setUpdateModal] = useState<UpdateModalKind>(null);
  const prevJobStatusesRef = useRef<Record<string, string>>({});

  const t = translations[lang];

  const showToast = useCallback((msg: string, err = false) => {
    setToast({ msg, err });
    setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    localStorage.setItem("tmd_theme", dark ? "dark" : "light");
  }, [dark]);

  useEffect(() => {
    localStorage.setItem("tmd_lang", lang);
  }, [lang]);

  useEffect(() => {
    api
      .me()
      .then((res) => setUser(res.user))
      .catch(() => setUser(null))
      .finally(() => setAuthChecked(true));
  }, []);

  const refreshQueueAndCapacity = useCallback(async () => {
    if (!user) return;
    try {
      const [jobsRes, capRes] = await Promise.all([api.listJobs(), api.getCapacity()]);
      const nextJobs = jobsRes.jobs;
      const prevMap = prevJobStatusesRef.current;
      const newlyCompleted = nextJobs.filter(
        (j) =>
          j.status === "completed" &&
          (prevMap[j.job_id] === "queued" || prevMap[j.job_id] === "running")
      );
      const nextMap: Record<string, string> = {};
      for (const j of nextJobs) {
        nextMap[j.job_id] = j.status;
      }
      prevJobStatusesRef.current = nextMap;

      setJobs(nextJobs);
      setCapacity(capRes);

      if (newlyCompleted.length > 0) {
        const latest = newlyCompleted[0];
        showToast(
          lang === "th"
            ? newlyCompleted.length === 1
              ? `"${latest.title}" เตรียมเสร็จแล้ว — กดบันทึกลงเครื่องด้านล่างได้เลย!`
              : `เตรียมไฟล์เสร็จพร้อมกัน ${newlyCompleted.length} งาน — กดบันทึกลงเครื่องด้านล่างได้เลย!`
            : newlyCompleted.length === 1
              ? `"${latest.title}" is ready — click Save to your device below!`
              : `${newlyCompleted.length} files are ready — click Save below!`
        );
        setMascotReaction({
          id: Date.now(),
          type: "celebrate",
          label:
            lang === "th"
              ? "เสร็จแล้ว! กดบันทึกลงเครื่องเลย 👇"
              : "Ready! Click Save below 👇",
        });
      }
    } catch {
      // ignore transient errors
    }
  }, [user, lang, showToast]);

  const hasActiveJobs = jobs.some((j) => j.status === "queued" || j.status === "running");

  useEffect(() => {
    if (!user) return;
    refreshQueueAndCapacity();
    const interval = setInterval(refreshQueueAndCapacity, hasActiveJobs ? 1500 : 8000);
    return () => clearInterval(interval);
  }, [user, hasActiveJobs, refreshQueueAndCapacity]);

  useEffect(() => {
    if (!user) return;
    let active = true;
    api
      .appVersionStatus()
      .then((info) => {
        if (!active) return;
        setAppUpdateInfo(info);
        const dismissedVer = localStorage.getItem("tmd_dismissed_update_version");
        const lastSeenVer = localStorage.getItem("tmd_last_seen_version");
        if (info.update_available && info.download_url && dismissedVer !== info.latest_version) {
          setUpdateModal("update_available");
        } else if (lastSeenVer !== info.current_version) {
          setUpdateModal("whats_new");
        }
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [user]);

  const handleLogout = async () => {
    await api.logout().catch(() => {});
    setUser(null);
    setJobs([]);
    setCapacity(null);
  };

  const handleDeleteJob = async (jobId: string) => {
    await api.deleteJob(jobId).catch(() => {});
    refreshQueueAndCapacity();
  };

  const handleClearFinished = async () => {
    await api.clearFinishedJobs().catch(() => {});
    refreshQueueAndCapacity();
  };

  const handleReuseUrl = (url: string) => {
    setPrefillUrl(url);
    setTab("download");
  };

  if (!authChecked) {
    return (
      <div className="min-h-dvh flex items-center justify-center text-sm font-semibold text-[var(--ink-2)]">
        Loading...
      </div>
    );
  }

  if (!user) {
    return <LoginView lang={lang} onLogin={(u) => setUser(u)} />;
  }

  return (
    <div className="relative min-h-dvh flex flex-col">
      <AmbientPastelBackground />

      {/* Frosted Glass Sticky Navbar */}
      <header className="glass-nav">
        <div className="max-w-[1180px] mx-auto px-4 h-[62px] flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="brand-badge">
              <Sparkles className="w-[18px] h-[18px]" />
            </div>
            <div className="min-w-0">
              <div className="font-extrabold text-sm sm:text-[15.5px] leading-tight truncate">
                {t.appName}
              </div>
              <div className="text-[11px] font-medium text-[var(--ink-2)] hidden sm:block truncate">
                {t.subtitle}
              </div>
            </div>
          </div>

          {/* Floating Nav Pills with Framer Motion Shared-Element Morph */}
          <nav className="nav-pills">
            {(
              [
                { id: "download" as const, label: t.tabDownload, icon: Download, show: true },
                { id: "history" as const, label: t.tabHistory, icon: Clock, show: true },
                { id: "admin" as const, label: t.tabAdmin, icon: Shield, show: user.role === "admin" },
              ] as const
            )
              .filter((item) => item.show)
              .map((item) => {
                const Icon = item.icon;
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setTab(item.id)}
                    className={`nav-pill ${active ? "is-active" : ""}`}
                  >
                    {active && (
                      <motion.span
                        layoutId="activeNavPill"
                        className="nav-pill-bg"
                        transition={{ type: "spring", stiffness: 380, damping: 32, mass: 0.85 }}
                      />
                    )}
                    <Icon className="w-4 h-4 relative z-10" />
                    <span className="hidden sm:inline relative z-10">{item.label}</span>
                  </button>
                );
              })}
          </nav>

          {/* Right Action Controls */}
          <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setLang(lang === "th" ? "en" : "th")}
              className="glass-btn !py-1.5 !px-3 !text-xs"
              title="Switch Language"
            >
              <Globe className="w-3.5 h-3.5" />
              {lang.toUpperCase()}
            </button>
            <button
              type="button"
              onClick={() => setDark(!dark)}
              className="glass-btn !p-2"
              title="Toggle Theme"
            >
              {dark ? <Sun className="w-4 h-4 text-amber-400" /> : <Moon className="w-4 h-4" />}
            </button>
            <span className="hidden md:inline-flex items-center px-3 py-1 rounded-full text-xs font-bold bg-[var(--glass-soft)] border border-[var(--line-soft)]">
              {user.display_name}
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="glass-btn glass-btn-danger !p-2"
              title={t.logout}
            >
              <LogOut className="w-4 h-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Shell */}
      <main className="relative z-10 flex-1 max-w-[1180px] w-full mx-auto px-4 py-6 pb-16 space-y-5">
        <CapacityBar capacity={capacity} lang={lang} />

        <AnimatePresence mode="wait">
          {tab === "download" && (
            <motion.div
              key="tab-download"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="space-y-5"
            >
              <DownloaderView
                lang={lang}
                prefillUrl={prefillUrl}
                onClearPrefill={() => setPrefillUrl("")}
                onNotify={showToast}
                onBatchCreated={(count) => {
                  refreshQueueAndCapacity();
                  showToast(
                    lang === "th"
                      ? `ส่งเข้าคิวพร้อมกัน ${count} งานเรียบร้อย!`
                      : `Queued ${count} batch download(s)!`
                  );
                  setMascotReaction({
                    id: Date.now(),
                    type: "celebrate",
                    label: lang === "th" ? `จัดไป ${count} คลิป! 🚀` : `${count} queued! 🚀`,
                  });
                }}
                onJobCreated={() => {
                  refreshQueueAndCapacity();
                  showToast(t.queueAddedHint);
                  setMascotReaction({
                    id: Date.now(),
                    type: "celebrate",
                    label: lang === "th" ? "ส่งเข้าคิวแล้ว! 🚀" : "Queued! 🚀",
                  });
                }}
              />
              <QueuePanel
                jobs={jobs}
                lang={lang}
                onDeleteJob={handleDeleteJob}
                onClearFinished={handleClearFinished}
                onNotify={showToast}
              />
            </motion.div>
          )}

          {tab === "history" && (
            <motion.div
              key="tab-history"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            >
              <Suspense
                fallback={
                  <div className="glass-card p-8 text-center text-sm font-semibold text-[var(--ink-2)]">
                    Loading...
                  </div>
                }
              >
                <HistoryView lang={lang} onReuseUrl={handleReuseUrl} />
              </Suspense>
            </motion.div>
          )}

          {tab === "admin" && user.role === "admin" && (
            <motion.div
              key="tab-admin"
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -8 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
            >
              <Suspense
                fallback={
                  <div className="glass-card p-8 text-center text-sm font-semibold text-[var(--ink-2)]">
                    Loading...
                  </div>
                }
              >
                <AdminView lang={lang} currentUser={user} onToast={showToast} />
              </Suspense>
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      <AnimatePresence>
        {toast && (
          <motion.div
            key="toast"
            initial={{ opacity: 0, y: 16, x: "-50%", scale: 0.94 }}
            animate={{ opacity: 1, y: 0, x: "-50%", scale: 1 }}
            exit={{ opacity: 0, y: 12, x: "-50%", scale: 0.95 }}
            transition={{ type: "spring", stiffness: 420, damping: 30 }}
            className={`toast-float ${toast.err ? "toast-err" : "toast-ok"}`}
          >
            {toast.msg}
          </motion.div>
        )}
      </AnimatePresence>

      <AppUpdateModals
        lang={lang}
        modalKind={updateModal}
        info={appUpdateInfo}
        onCloseWhatsNew={() => {
          if (appUpdateInfo) {
            localStorage.setItem("tmd_last_seen_version", appUpdateInfo.current_version);
          }
          setUpdateModal(null);
        }}
        onRemindLater={() => setUpdateModal(null)}
        onSkipVersion={(ver) => {
          localStorage.setItem("tmd_dismissed_update_version", ver);
          setUpdateModal(null);
        }}
      />

      {/* 3D Chibi Avatar Mascot patrolling the bottom edge of the viewport (lazy-loaded) */}
      <Suspense fallback={null}>
        <AvatarMascotWalker
          mode="viewport-bottom"
          lang={lang}
          reaction={mascotReaction}
        />
      </Suspense>
    </div>
  );
}
