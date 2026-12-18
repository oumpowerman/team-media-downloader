import type {
  AppUpdateInfo,
  CapacityStatus,
  DownloadJob,
  EngineStatus,
  EngineUpdateResult,
  HistoryItem,
  InspectResult,
  SegmentRange,
  User,
} from "./types";

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const res = await fetch(url, {
    ...options,
    credentials: "include",
    headers: {
      "Content-Type": "application/json",
      ...(options.headers || {}),
    },
  });

  if (!res.ok) {
    let message = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      if (data?.detail) {
        message = typeof data.detail === "string" ? data.detail : JSON.stringify(data.detail);
      }
    } catch {
      // ignore
    }
    throw new Error(message);
  }

  return res.json() as Promise<T>;
}

export const api = {
  // Auth
  me: () => apiFetch<{ user: User }>("/api/auth/me"),
  login: (username: string, password: string) =>
    apiFetch<{ user: User }>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ username, password }),
    }),
  logout: () => apiFetch<{ ok: boolean }>("/api/auth/logout", { method: "POST" }),
  appVersionStatus: () => apiFetch<AppUpdateInfo>("/api/app/version-status"),

  // Media & Jobs
  inspect: (url: string) =>
    apiFetch<InspectResult>("/api/media/inspect", {
      method: "POST",
      body: JSON.stringify({ url }),
    }),
  inspectDirect: (payload: {
    url: string;
    title: string;
    uploader?: string;
    thumbnail?: string;
    platform?: string;
  }) =>
    apiFetch<InspectResult>("/api/media/inspect-direct", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  createJob: (payload: {
    url: string;
    title: string;
    custom_filename?: string;
    media_type: "video" | "images" | "mixed";
    format_id: string;
    format_label: string;
    segment_mode?: "separate" | "concat";
    segments: SegmentRange[];
    image_items: { url: string; ext: string }[];
  }) =>
    apiFetch<{ job: DownloadJob }>("/api/jobs", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  createBatchJobs: (payload: {
    urls: string[];
    format_id: string;
    format_label: string;
    filename_prefix?: string;
  }) =>
    apiFetch<{
      jobs: DownloadJob[];
      queued_count: number;
      skipped_duplicates: number;
    }>("/api/jobs/batch", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  grabSnapshot: async (payload: {
    url: string;
    timestamp_sec: number;
    filename_base: string;
  }): Promise<string> => {
    const res = await fetch("/api/media/snapshot", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        const data = await res.json();
        if (data?.detail) msg = String(data.detail);
      } catch {
        // ignore
      }
      throw new Error(msg);
    }
    const cd = res.headers.get("content-disposition") || "";
    const match = cd.match(/filename\*=UTF-8''([^;]+)/i);
    const filename = match ? decodeURIComponent(match[1]) : `snapshot_${Math.round(payload.timestamp_sec)}s.jpg`;
    const blob = await res.blob();
    const blobUrl = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = blobUrl;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 5000);
    return filename;
  },
  listJobs: () => apiFetch<{ jobs: DownloadJob[] }>("/api/jobs"),
  deleteJob: (jobId: string) =>
    apiFetch<{ ok: boolean }>(`/api/jobs/${jobId}`, { method: "DELETE" }),
  clearFinishedJobs: () =>
    apiFetch<{ removed: number }>("/api/jobs/clear-finished", { method: "POST" }),
  getCapacity: () => apiFetch<CapacityStatus>("/api/status/capacity"),

  // History
  myHistory: (params: {
    limit?: number;
    offset?: number;
    platform?: string;
    status?: string;
    search?: string;
  }) => {
    const qs = new URLSearchParams();
    qs.set("limit", String(params.limit ?? 25));
    qs.set("offset", String(params.offset ?? 0));
    if (params.platform && params.platform !== "all") qs.set("platform", params.platform);
    if (params.status && params.status !== "all") qs.set("status", params.status);
    if (params.search?.trim()) qs.set("search", params.search.trim());
    return apiFetch<{ total: number; limit: number; offset: number; items: HistoryItem[] }>(
      `/api/history?${qs.toString()}`
    );
  },
  myHistoryExportUrl: (params: { platform?: string; status?: string; search?: string }) => {
    const qs = new URLSearchParams();
    if (params.platform && params.platform !== "all") qs.set("platform", params.platform);
    if (params.status && params.status !== "all") qs.set("status", params.status);
    if (params.search?.trim()) qs.set("search", params.search.trim());
    const q = qs.toString();
    return `/api/history/export${q ? `?${q}` : ""}`;
  },

  // Admin
  adminAppUpdateCheck: (force = false) =>
    apiFetch<AppUpdateInfo>(`/api/admin/app-update${force ? "?force=true" : ""}`),
  adminEngineStatus: () => apiFetch<EngineStatus>("/api/admin/system-engines"),
  adminUpdateEngines: () =>
    apiFetch<EngineUpdateResult>("/api/admin/system-engines/update", { method: "POST" }),
  adminUsers: () => apiFetch<{ users: User[] }>("/api/admin/users"),
  adminCreateUser: (payload: {
    username: string;
    display_name: string;
    password: string;
    role: "admin" | "member";
  }) =>
    apiFetch<{ user: User }>("/api/admin/users", {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  adminUpdateUser: (
    userId: number,
    payload: {
      display_name?: string;
      password?: string;
      role?: "admin" | "member";
      is_active?: boolean;
    }
  ) =>
    apiFetch<{ user: User }>(`/api/admin/users/${userId}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  adminDeleteUser: (userId: number) =>
    apiFetch<{ ok: boolean }>(`/api/admin/users/${userId}`, { method: "DELETE" }),
  adminHistory: (params: {
    limit?: number;
    offset?: number;
    username?: string;
    platform?: string;
    status?: string;
    search?: string;
  }) => {
    const qs = new URLSearchParams();
    qs.set("limit", String(params.limit ?? 30));
    qs.set("offset", String(params.offset ?? 0));
    if (params.username && params.username !== "all") qs.set("username", params.username);
    if (params.platform && params.platform !== "all") qs.set("platform", params.platform);
    if (params.status && params.status !== "all") qs.set("status", params.status);
    if (params.search?.trim()) qs.set("search", params.search.trim());
    return apiFetch<{ total: number; limit: number; offset: number; items: HistoryItem[] }>(
      `/api/admin/history?${qs.toString()}`
    );
  },
  adminHistoryExportUrl: (params: {
    username?: string;
    platform?: string;
    status?: string;
    search?: string;
  }) => {
    const qs = new URLSearchParams();
    if (params.username && params.username !== "all") qs.set("username", params.username);
    if (params.platform && params.platform !== "all") qs.set("platform", params.platform);
    if (params.status && params.status !== "all") qs.set("status", params.status);
    if (params.search?.trim()) qs.set("search", params.search.trim());
    const q = qs.toString();
    return `/api/admin/history/export${q ? `?${q}` : ""}`;
  },
};

export function proxyImageUrl(url: string): string {
  if (!url) return "";
  return `/api/media/proxy-image?url=${encodeURIComponent(url)}`;
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatDuration(seconds: number | null | undefined): string {
  if (seconds == null || Number.isNaN(seconds)) return "";
  const total = Math.max(0, Math.round(seconds));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  }
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}
