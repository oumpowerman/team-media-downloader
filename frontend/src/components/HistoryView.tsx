import React, { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  FileSpreadsheet,
  RotateCcw,
  Search,
} from "lucide-react";
import { api, formatBytes } from "../api";
import { translations, type Lang } from "../i18n";
import type { HistoryItem } from "../types";

interface Props {
  lang: Lang;
  onReuseUrl: (url: string) => void;
}

export const HistoryView: React.FC<Props> = ({ lang, onReuseUrl }) => {
  const t = translations[lang];
  const [platform, setPlatform] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [items, setItems] = useState<HistoryItem[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(search);
      setPage(1);
    }, 220);
    return () => window.clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    api
      .myHistory({
        limit: pageSize,
        offset: (page - 1) * pageSize,
        platform,
        status: statusFilter,
        search: debouncedSearch,
      })
      .then((res) => {
        if (cancelled) return;
        setItems(res.items);
        setTotal(res.total);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [platform, statusFilter, debouncedSearch, page, pageSize]);

  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const startRow = total === 0 ? 0 : (page - 1) * pageSize + 1;
  const endRow = Math.min(total, page * pageSize);

  const exportUrl = api.myHistoryExportUrl({
    platform,
    status: statusFilter,
    search: debouncedSearch,
  });

  return (
    <div className="glass-card p-5 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div
            className="kpi-ic !w-8 !h-8 !rounded-xl"
            style={{ background: "linear-gradient(135deg, #3b66f5, #6c8cff)" }}
          >
            <Clock className="w-4 h-4" />
          </div>
          <h2 className="text-base font-extrabold">{t.historyTitle}</h2>
          <span className="pill-tag tabular-nums">{total}</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-[var(--ink-2)] absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t.searchHistoryPlaceholder}
              className="glass-input !pl-8 !pr-3 !py-1.5 !text-xs !w-48 sm:!w-56"
            />
          </div>

          <select
            value={platform}
            onChange={(e) => {
              setPlatform(e.target.value);
              setPage(1);
            }}
            className="glass-select !w-auto !py-1.5 !px-3 !text-xs font-bold"
          >
            <option value="all">{t.allPlatforms}</option>
            <option value="tiktok">TikTok</option>
            <option value="youtube">YouTube</option>
            <option value="facebook">Facebook</option>
            <option value="instagram">Instagram</option>
            <option value="twitter">X (Twitter)</option>
            <option value="other">Other</option>
          </select>

          <select
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value);
              setPage(1);
            }}
            className="glass-select !w-auto !py-1.5 !px-3 !text-xs font-bold"
          >
            <option value="all">{t.allStatuses}</option>
            <option value="completed">{t.statusCompleted}</option>
            <option value="failed">{t.statusFailed}</option>
            <option value="cancelled">{t.statusCancelled}</option>
          </select>

          <a
            href={exportUrl}
            download
            className="glass-btn !py-1.5 !px-3 !text-xs text-emerald-600 dark:text-emerald-400"
            title="Export filtered history to Excel CSV (UTF-8)"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            {t.exportCsv}
          </a>
        </div>
      </div>

      {loading ? (
        <div className="py-10 text-center text-sm font-semibold text-[var(--ink-2)]">
          Loading...
        </div>
      ) : items.length === 0 ? (
        <div className="py-10 text-center text-sm font-medium text-[var(--ink-2)] border border-dashed border-[var(--line-soft)] rounded-2xl bg-[var(--glass-soft)]">
          {t.noHistory}
        </div>
      ) : (
        <>
          <div className="tbl-wrap">
            <table className="w-full text-left text-xs sm:text-sm min-w-[720px]">
              <thead>
                <tr className="border-b border-[var(--line-soft)] text-[var(--ink-2)]">
                  <th className="py-3 px-3.5 font-bold">Platform</th>
                  <th className="py-3 px-3.5 font-bold">Title</th>
                  <th className="py-3 px-3.5 font-bold">Format</th>
                  <th className="py-3 px-3.5 font-bold">Size</th>
                  <th className="py-3 px-3.5 font-bold">Status</th>
                  <th className="py-3 px-3.5 font-bold">Time</th>
                  <th className="py-3 px-3.5 font-bold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line-soft)]">
                {items.map((item) => (
                  <tr key={item.id} className="hover:bg-white/30 dark:hover:bg-white/5 transition">
                    <td className="py-2.5 px-3.5">
                      <span className="pill-tag uppercase !py-0.5 !px-2 !text-[10.5px]">
                        {item.platform}
                      </span>
                    </td>
                    <td className="py-2.5 px-3.5 max-w-[260px]">
                      <div className="font-bold truncate" title={item.title}>
                        {item.title}
                      </div>
                      <a
                        href={item.url}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--ink-2)] hover:text-[#3b66f5] truncate max-w-full"
                      >
                        <span className="truncate">{item.url}</span>
                        <ExternalLink className="w-3 h-3 shrink-0" />
                      </a>
                    </td>
                    <td className="py-2.5 px-3.5 whitespace-nowrap font-semibold">
                      {item.format_label}
                    </td>
                    <td className="py-2.5 px-3.5 whitespace-nowrap tabular-nums">
                      {item.total_size_bytes > 0 ? formatBytes(item.total_size_bytes) : "-"}
                    </td>
                    <td className="py-2.5 px-3.5 whitespace-nowrap">
                      <span
                        className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                          item.status === "completed"
                            ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                            : item.status === "failed"
                              ? "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                              : "bg-slate-400/20 text-[var(--ink-2)]"
                        }`}
                      >
                        {item.status}
                      </span>
                    </td>
                    <td className="py-2.5 px-3.5 whitespace-nowrap text-[var(--ink-2)] text-xs tabular-nums">
                      {new Date(item.created_at).toLocaleString()}
                    </td>
                    <td className="py-2.5 px-3.5 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onReuseUrl(item.url)}
                        className="glass-btn !py-1 !px-3 !text-xs"
                      >
                        <RotateCcw className="w-3 h-3" />
                        {t.reuseLink}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Pagination Footer */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
            <div className="flex items-center gap-2 font-semibold text-[var(--ink-2)] tabular-nums">
              <span>
                {t.showingLabel} {startRow}-{endRow} {t.ofLabel} {total} {t.itemsLabel}
              </span>
              <select
                value={pageSize}
                onChange={(e) => {
                  setPageSize(Number(e.target.value));
                  setPage(1);
                }}
                className="glass-select !w-auto !py-1 !px-2 !text-xs font-bold"
              >
                <option value={25}>25 / page</option>
                <option value={50}>50 / page</option>
                <option value={100}>100 / page</option>
              </select>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={page <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="glass-btn !py-1.5 !px-3 !text-xs"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                {t.prevPage}
              </button>
              <span className="px-3 py-1 rounded-full bg-[var(--glass-soft)] border border-[var(--line-soft)] font-bold tabular-nums">
                {t.pageLabel} {page} / {totalPages}
              </span>
              <button
                type="button"
                disabled={page >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="glass-btn !py-1.5 !px-3 !text-xs"
              >
                {t.nextPage}
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
