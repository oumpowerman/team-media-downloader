import React from "react";
import { Activity, Clock, Cpu, HardDrive } from "lucide-react";
import { translations, type Lang } from "../i18n";
import type { CapacityStatus } from "../types";

interface Props {
  capacity: CapacityStatus | null;
  lang: Lang;
}

interface PlatformVisual {
  label: string;
  bg: string;
  icon: React.ReactNode;
}

const PLATFORM_VISUALS: Record<string, PlatformVisual> = {
  facebook: {
    label: "Facebook",
    bg: "linear-gradient(135deg, #1877F2, #0d5bd9)",
    icon: (
      <svg viewBox="0 0 24 24" className="w-[17px] h-[17px] fill-white" aria-hidden="true">
        <path d="M13.5 21v-7.6h2.55l.38-2.96H13.5V8.55c0-.86.24-1.44 1.47-1.44h1.57V4.46c-.27-.04-1.2-.12-2.28-.12-2.26 0-3.8 1.38-3.8 3.91v2.19H8v2.96h2.46V21h3.04z" />
      </svg>
    ),
  },
  youtube: {
    label: "YouTube",
    bg: "linear-gradient(135deg, #FF0033, #D90429)",
    icon: (
      <svg viewBox="0 0 24 24" className="w-[18px] h-[18px] fill-white" aria-hidden="true">
        <path d="M21.58 7.19a2.51 2.51 0 0 0-1.77-1.78C18.25 5 12 5 12 5s-6.25 0-7.81.41a2.51 2.51 0 0 0-1.77 1.78A26.2 26.2 0 0 0 2 12a26.2 26.2 0 0 0 .42 4.81 2.51 2.51 0 0 0 1.77 1.78C5.75 19 12 19 12 19s6.25 0 7.81-.41a2.51 2.51 0 0 0 1.77-1.78A26.2 26.2 0 0 0 22 12a26.2 26.2 0 0 0-.42-4.81zM10 15V9l5.2 3L10 15z" />
      </svg>
    ),
  },
  tiktok: {
    label: "TikTok",
    bg: "linear-gradient(135deg, #161823, #2b2f42)",
    icon: (
      <svg viewBox="0 0 24 24" className="w-[16px] h-[16px] fill-white" aria-hidden="true">
        <path d="M16.6 5.82A4.28 4.28 0 0 1 15.54 3h-3.09v12.4a2.59 2.59 0 0 1-2.59 2.5 2.59 2.59 0 0 1-2.59-2.59 2.59 2.59 0 0 1 2.59-2.59c.28 0 .54.04.79.12V9.68a5.7 5.7 0 0 0-.79-.06A5.69 5.69 0 0 0 4.18 15.3 5.69 5.69 0 0 0 9.86 21a5.69 5.69 0 0 0 5.68-5.69V9.04a7.3 7.3 0 0 0 4.28 1.38V7.33a4.3 4.3 0 0 1-3.22-1.51z" />
      </svg>
    ),
  },
  instagram: {
    label: "Instagram",
    bg: "linear-gradient(135deg, #f09433 0%, #e6683c 28%, #dc2743 58%, #bc1888 100%)",
    icon: (
      <svg
        viewBox="0 0 24 24"
        className="w-[17px] h-[17px] stroke-white fill-none"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="3" y="3" width="18" height="18" rx="5" />
        <circle cx="12" cy="12" r="4" />
        <circle cx="17.5" cy="6.5" r="1" className="fill-white stroke-none" />
      </svg>
    ),
  },
  twitter: {
    label: "X (Twitter)",
    bg: "linear-gradient(135deg, #0f172a, #1e293b)",
    icon: (
      <svg viewBox="0 0 24 24" className="w-[15px] h-[15px] fill-white" aria-hidden="true">
        <path d="M18.244 2.25h3.308l-7.227 8.26 8.502 11.24H16.17l-5.214-6.817L4.99 21.75H1.68l7.73-8.835L1.254 2.25H8.08l4.713 6.231zm-1.161 17.52h1.833L7.084 4.126H5.117z" />
      </svg>
    ),
  },
};

const PLATFORM_ORDER = ["facebook", "youtube", "tiktok", "instagram", "twitter"];

export const CapacityBar: React.FC<Props> = ({ capacity, lang }) => {
  const t = translations[lang];
  if (!capacity) return null;

  const pctFree =
    capacity.quota_budget_gb > 0
      ? Math.min(100, Math.round((capacity.quota_remaining_gb / capacity.quota_budget_gb) * 100))
      : 100;

  const barGradient =
    pctFree > 40
      ? "from-emerald-500 to-teal-400"
      : pctFree > 15
        ? "from-amber-500 to-orange-400"
        : "from-rose-500 to-pink-500";

  return (
    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
      {/* KPI 1: Active Slots */}
      <div className="glass-card p-4 flex items-center gap-3.5">
        <div
          className="kpi-ic"
          style={{ background: "linear-gradient(135deg, #3b66f5, #6c8cff)" }}
        >
          <Cpu className="w-5 h-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-[var(--ink-2)] truncate">{t.slotsLabel}</div>
          <div className="flex items-baseline gap-2 mt-0.5">
            <span className="text-xl font-extrabold tabular-nums leading-tight">
              {capacity.active_jobs}/{capacity.max_concurrent_jobs}
            </span>
            <span className="text-xs font-semibold text-[var(--ink-2)] tabular-nums">
              ({t.waitingLabel}: {capacity.queued_jobs})
            </span>
          </div>
        </div>
      </div>

      {/* KPI 2: Temp Storage Quota */}
      <div className="glass-card p-4 flex items-center gap-3.5">
        <div
          className="kpi-ic"
          style={{ background: "linear-gradient(135deg, #16a35e, #34d399)" }}
        >
          <HardDrive className="w-5 h-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1 text-xs font-semibold text-[var(--ink-2)]">
            <span className="truncate">{t.storageLeft}</span>
            <span className="tabular-nums font-bold text-[var(--ink)]">{pctFree}%</span>
          </div>
          <div className="text-sm font-extrabold tabular-nums mt-0.5">
            {capacity.quota_remaining_gb} GB
            <span className="text-xs font-semibold text-[var(--ink-2)]">
              {" "}
              / {capacity.quota_budget_gb} GB
            </span>
          </div>
          <div className="w-full h-1.5 rounded-full bg-slate-400/20 overflow-hidden mt-1.5">
            <div
              className={`h-full rounded-full bg-gradient-to-r transition-all duration-500 ${barGradient}`}
              style={{ width: `${pctFree}%` }}
            />
          </div>
        </div>
      </div>

      {/* KPI 3: Auto Cleanup TTL */}
      <div className="glass-card p-4 flex items-center gap-3.5">
        <div
          className="kpi-ic"
          style={{ background: "linear-gradient(135deg, #f59e0b, #fb7185)" }}
        >
          <Clock className="w-5 h-5" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-semibold text-[var(--ink-2)] truncate">
            {t.autoDeleteNote}
          </div>
          <div className="text-xl font-extrabold tabular-nums leading-tight mt-0.5">
            {capacity.temp_ttl_minutes}{" "}
            <span className="text-xs font-bold text-[var(--ink-2)]">{t.minutes}</span>
          </div>
        </div>
      </div>

      {/* KPI 4: Platform Health with Brand Logos */}
      <div className="glass-card p-4 flex flex-col justify-center gap-2.5">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-[var(--ink-2)]">
          <Activity className="w-3.5 h-3.5 text-[#3b66f5]" />
          <span>{t.platformStatus}</span>
        </div>
        <div className="flex items-center gap-2">
          {PLATFORM_ORDER.map((key) => {
            const visual = PLATFORM_VISUALS[key];
            const info = capacity.platform_health[key] || {
              status: "healthy" as const,
              recent_issues: 0,
              last_message: null,
            };
            const dotColor =
              info.status === "healthy"
                ? "bg-emerald-500"
                : info.status === "warning"
                  ? "bg-amber-400 animate-pulse"
                  : "bg-rose-500 animate-pulse";
            const tooltip = `${visual.label}: ${info.last_message || t[info.status]}`;

            return (
              <div
                key={key}
                title={tooltip}
                className="relative group cursor-default transition-transform duration-150 hover:-translate-y-0.5"
              >
                <div
                  className="w-9 h-9 rounded-xl flex items-center justify-center shadow-sm"
                  style={{ background: visual.bg }}
                >
                  {visual.icon}
                </div>
                <span
                  className={`absolute -top-1 -right-1 w-3 h-3 rounded-full ring-2 ring-white dark:ring-slate-900 ${dotColor}`}
                />
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
};
