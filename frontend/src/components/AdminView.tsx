import React, { useEffect, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  FileSpreadsheet,
  History,
  KeyRound,
  Search,
  Shield,
  Trash2,
  UserPlus,
  Users,
} from "lucide-react";
import { api, formatBytes } from "../api";
import { translations, type Lang } from "../i18n";
import type { HistoryItem, User } from "../types";
import { AdminEngineCard } from "./AdminEngineCard";

interface Props {
  lang: Lang;
  currentUser: User;
  onToast?: (msg: string, err?: boolean) => void;
}

export const AdminView: React.FC<Props> = ({ lang, currentUser, onToast }) => {
  const t = translations[lang];
  const [users, setUsers] = useState<User[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyPage, setHistoryPage] = useState(1);
  const historyPageSize = 30;
  const [filterUser, setFilterUser] = useState("all");
  const [filterPlatform, setFilterPlatform] = useState("all");
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");

  const [newUsername, setNewUsername] = useState("");
  const [newDisplayName, setNewDisplayName] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [newRole, setNewRole] = useState<"member" | "admin">("member");

  const loadUsers = async () => {
    try {
      const res = await api.adminUsers();
      setUsers(res.users);
    } catch {
      // ignore
    }
  };

  const loadHistory = async (targetPage = historyPage, targetSearch = debouncedSearch) => {
    try {
      const res = await api.adminHistory({
        limit: historyPageSize,
        offset: (targetPage - 1) * historyPageSize,
        username: filterUser,
        platform: filterPlatform,
        search: targetSearch,
      });
      setHistory(res.items);
      setHistoryTotal(res.total);
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadUsers();
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search);
      setHistoryPage(1);
    }, 200);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    loadHistory(historyPage, debouncedSearch);
  }, [filterUser, filterPlatform, debouncedSearch, historyPage]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.adminCreateUser({
        username: newUsername.trim(),
        display_name: newDisplayName.trim(),
        password: newPassword,
        role: newRole,
      });
      setNewUsername("");
      setNewDisplayName("");
      setNewPassword("");
      setNewRole("member");
      onToast?.(lang === "th" ? "เพิ่มสมาชิกเรียบร้อยแล้ว" : "Member created successfully");
      loadUsers();
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : "Failed to create user", true);
    }
  };

  const handleToggleActive = async (u: User) => {
    try {
      await api.adminUpdateUser(u.id, { is_active: !u.is_active });
      loadUsers();
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : "Failed", true);
    }
  };

  const handleResetPassword = async (u: User) => {
    const nextPass = window.prompt(
      lang === "th"
        ? `ตั้งรหัสผ่านใหม่สำหรับ ${u.username} (อย่างน้อย 6 ตัวอักษร):`
        : `Enter new password for ${u.username} (min 6 chars):`
    );
    if (!nextPass || nextPass.length < 6) return;
    try {
      await api.adminUpdateUser(u.id, { password: nextPass });
      onToast?.(lang === "th" ? "เปลี่ยนรหัสผ่านเรียบร้อย" : "Password updated");
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : "Failed", true);
    }
  };

  const handleDeleteUser = async (u: User) => {
    const ok = window.confirm(
      lang === "th"
        ? `ยืนยันการลบบัญชี "${u.username}" และประวัติการโหลดของบัญชีนี้?`
        : `Delete user "${u.username}" and their download history?`
    );
    if (!ok) return;
    try {
      await api.adminDeleteUser(u.id);
      onToast?.(lang === "th" ? "ลบบัญชีเรียบร้อย" : "User deleted");
      loadUsers();
      loadHistory();
    } catch (err) {
      onToast?.(err instanceof Error ? err.message : "Failed", true);
    }
  };

  return (
    <div className="space-y-5">
      <AdminEngineCard lang={lang} onToast={onToast} />
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Add Member Glass Card */}
        <form onSubmit={handleCreateUser} className="glass-card p-5 space-y-3.5">
          <div className="flex items-center gap-2.5 font-extrabold text-base">
            <div
              className="kpi-ic !w-8 !h-8 !rounded-xl"
              style={{ background: "linear-gradient(135deg, #3b66f5, #ff5e9a)" }}
            >
              <UserPlus className="w-4 h-4" />
            </div>
            <span>{t.addUser}</span>
          </div>

          <label className="block space-y-1">
            <span className="text-xs font-bold text-[var(--ink-2)]">{t.username}</span>
            <input
              type="text"
              required
              value={newUsername}
              onChange={(e) => setNewUsername(e.target.value)}
              placeholder="editor01"
              className="glass-input !py-2"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-bold text-[var(--ink-2)]">{t.displayName}</span>
            <input
              type="text"
              required
              value={newDisplayName}
              onChange={(e) => setNewDisplayName(e.target.value)}
              placeholder="ติน (Editor)"
              className="glass-input !py-2"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-bold text-[var(--ink-2)]">{t.password}</span>
            <input
              type="password"
              required
              minLength={6}
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              placeholder="min 6 chars"
              className="glass-input !py-2"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-xs font-bold text-[var(--ink-2)]">{t.role}</span>
            <select
              value={newRole}
              onChange={(e) => setNewRole(e.target.value as "member" | "admin")}
              className="glass-select !py-2"
            >
              <option value="member">{t.member}</option>
              <option value="admin">{t.admin}</option>
            </select>
          </label>

          <button type="submit" className="glass-btn glass-btn-primary w-full py-2.5 text-sm">
            {t.createUserBtn}
          </button>
        </form>

        {/* Team Users Table */}
        <div className="lg:col-span-2 glass-card p-5 space-y-4">
          <div className="flex items-center gap-2.5 font-extrabold text-base">
            <div
              className="kpi-ic !w-8 !h-8 !rounded-xl"
              style={{ background: "linear-gradient(135deg, #3b66f5, #6c8cff)" }}
            >
              <Users className="w-4 h-4" />
            </div>
            <span>{t.teamUsersTitle}</span>
            <span className="pill-tag tabular-nums">{users.length}</span>
          </div>

          <div className="tbl-wrap">
            <table className="w-full text-left text-xs sm:text-sm min-w-[540px]">
              <thead>
                <tr className="border-b border-[var(--line-soft)] text-[var(--ink-2)]">
                  <th className="py-2.5 px-3.5 font-bold">User</th>
                  <th className="py-2.5 px-3.5 font-bold">Role</th>
                  <th className="py-2.5 px-3.5 font-bold">Downloads</th>
                  <th className="py-2.5 px-3.5 font-bold">Status</th>
                  <th className="py-2.5 px-3.5 font-bold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line-soft)]">
                {users.map((u) => {
                  const isSelf = u.id === currentUser.id;
                  return (
                    <tr key={u.id} className="hover:bg-white/30 dark:hover:bg-white/5 transition">
                      <td className="py-2.5 px-3.5">
                        <div className="font-extrabold">{u.display_name}</div>
                        <div className="text-xs text-[var(--ink-2)]">@{u.username}</div>
                      </td>
                      <td className="py-2.5 px-3.5">
                        <span
                          className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-[11px] font-bold ${
                            u.role === "admin"
                              ? "pill-tag !py-0.5"
                              : "bg-slate-400/15 text-[var(--ink-2)]"
                          }`}
                        >
                          {u.role === "admin" && <Shield className="w-3 h-3" />}
                          {u.role}
                        </span>
                      </td>
                      <td className="py-2.5 px-3.5 font-bold tabular-nums">
                        {u.download_count ?? 0}
                      </td>
                      <td className="py-2.5 px-3.5">
                        <button
                          type="button"
                          disabled={isSelf}
                          onClick={() => handleToggleActive(u)}
                          className={`px-2.5 py-0.5 rounded-full text-[11px] font-bold transition ${
                            u.is_active
                              ? "bg-emerald-500/15 text-emerald-600 dark:text-emerald-400"
                              : "bg-rose-500/15 text-rose-600 dark:text-rose-400"
                          } disabled:opacity-50`}
                        >
                          {u.is_active ? t.active : t.disabled}
                        </button>
                      </td>
                      <td className="py-2.5 px-3.5 text-right whitespace-nowrap space-x-1.5">
                        <button
                          type="button"
                          onClick={() => handleResetPassword(u)}
                          className="glass-btn !py-1 !px-2.5 !text-xs"
                          title={t.resetPassword}
                        >
                          <KeyRound className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">{t.resetPassword}</span>
                        </button>
                        {!isSelf && (
                          <button
                            type="button"
                            onClick={() => handleDeleteUser(u)}
                            className="glass-btn glass-btn-danger !p-1.5"
                            title={t.deleteUser}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      </div>

      {/* Team Download History */}
      <div className="glass-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 font-extrabold text-base">
            <div
              className="kpi-ic !w-8 !h-8 !rounded-xl"
              style={{ background: "linear-gradient(135deg, #16a35e, #34d399)" }}
            >
              <History className="w-4 h-4" />
            </div>
            <span>{t.teamHistoryTitle}</span>
            <span className="pill-tag tabular-nums">{historyTotal}</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--ink-2)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={t.searchPlaceholder}
                className="glass-input !pl-8 !pr-3 !py-1.5 !text-xs !w-48"
              />
            </div>

            <select
              value={filterUser}
              onChange={(e) => {
                setFilterUser(e.target.value);
                setHistoryPage(1);
              }}
              className="glass-select !w-auto !py-1.5 !px-3 !text-xs font-bold"
            >
              <option value="all">{t.allUsers}</option>
              {users.map((u) => (
                <option key={u.id} value={u.username}>
                  {u.display_name} (@{u.username})
                </option>
              ))}
            </select>

            <select
              value={filterPlatform}
              onChange={(e) => {
                setFilterPlatform(e.target.value);
                setHistoryPage(1);
              }}
              className="glass-select !w-auto !py-1.5 !px-3 !text-xs font-bold"
            >
              <option value="all">{t.allPlatforms}</option>
              <option value="tiktok">TikTok</option>
              <option value="youtube">YouTube</option>
              <option value="facebook">Facebook</option>
              <option value="instagram">Instagram</option>
              <option value="twitter">X</option>
              <option value="other">Other</option>
            </select>

            <a
              href={api.adminHistoryExportUrl({
                username: filterUser,
                platform: filterPlatform,
                search: debouncedSearch,
              })}
              download
              className="glass-btn !py-1.5 !px-3 !text-xs text-emerald-600 dark:text-emerald-400"
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              {t.exportCsv}
            </a>
          </div>
        </div>

        {history.length === 0 ? (
          <div className="py-9 text-center text-sm font-medium text-[var(--ink-2)] border border-dashed border-[var(--line-soft)] rounded-2xl bg-[var(--glass-soft)]">
            {t.noHistory}
          </div>
        ) : (
          <>
          <div className="tbl-wrap">
            <table className="w-full text-left text-xs sm:text-sm min-w-[760px]">
              <thead>
                <tr className="border-b border-[var(--line-soft)] text-[var(--ink-2)]">
                  <th className="py-3 px-3.5 font-bold">Member</th>
                  <th className="py-3 px-3.5 font-bold">Platform</th>
                  <th className="py-3 px-3.5 font-bold">Title / URL</th>
                  <th className="py-3 px-3.5 font-bold">Format</th>
                  <th className="py-3 px-3.5 font-bold">Size</th>
                  <th className="py-3 px-3.5 font-bold">Status</th>
                  <th className="py-3 px-3.5 font-bold">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--line-soft)]">
                {history.map((item) => (
                  <tr key={item.id} className="hover:bg-white/30 dark:hover:bg-white/5 transition">
                    <td className="py-2.5 px-3.5 font-extrabold whitespace-nowrap">
                      @{item.username}
                    </td>
                    <td className="py-2.5 px-3.5">
                      <span className="pill-tag uppercase !py-0.5 !px-2 !text-[10.5px]">
                        {item.platform}
                      </span>
                    </td>
                    <td className="py-2.5 px-3.5 max-w-[280px]">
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
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {historyTotal > historyPageSize && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1 text-xs">
              <span className="font-semibold text-[var(--ink-2)] tabular-nums">
                {t.showingLabel} {(historyPage - 1) * historyPageSize + 1}-
                {Math.min(historyTotal, historyPage * historyPageSize)} {t.ofLabel} {historyTotal}{" "}
                {t.itemsLabel}
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  disabled={historyPage <= 1}
                  onClick={() => setHistoryPage((p) => Math.max(1, p - 1))}
                  className="glass-btn !py-1.5 !px-3 !text-xs"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  {t.prevPage}
                </button>
                <span className="px-3 py-1 rounded-full bg-[var(--glass-soft)] border border-[var(--line-soft)] font-bold tabular-nums">
                  {t.pageLabel} {historyPage} / {Math.max(1, Math.ceil(historyTotal / historyPageSize))}
                </span>
                <button
                  type="button"
                  disabled={historyPage >= Math.ceil(historyTotal / historyPageSize)}
                  onClick={() =>
                    setHistoryPage((p) =>
                      Math.min(Math.max(1, Math.ceil(historyTotal / historyPageSize)), p + 1)
                    )
                  }
                  className="glass-btn !py-1.5 !px-3 !text-xs"
                >
                  {t.nextPage}
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}
        </>
        )}
      </div>
    </div>
  );
};
