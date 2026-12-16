export interface User {
  id: number;
  username: string;
  display_name: string;
  role: "admin" | "member";
  is_active?: number;
  created_at?: string;
  last_login_at?: string | null;
  download_count?: number;
}

export interface MediaFormat {
  id: string;
  label: string;
  height: number | null;
  ext: string;
  type: "video" | "audio";
  fps: number | null;
  filesize: number;
}

export interface MediaItem {
  index: number;
  url: string;
  thumbnail: string;
  type: "image" | "video";
  ext: string;
  width?: number | null;
  height?: number | null;
}

export interface PreviousDownloadItem {
  username: string;
  title: string;
  format_label: string;
  segments_json: string | null;
  created_at: string;
}

export interface InspectResult {
  url: string;
  platform: string;
  title: string;
  uploader: string;
  duration: number | null;
  thumbnail: string;
  preview_url?: string | null;
  preview_is_hls?: boolean;
  youtube_id?: string | null;
  media_type: "video" | "images" | "mixed";
  formats: MediaFormat[];
  items: MediaItem[];
  supports_trim: boolean;
  previous_download_count?: number;
  previous_downloads?: PreviousDownloadItem[];
}

export interface SegmentRange {
  start: string;
  end: string;
  label?: string;
}

export interface JobFile {
  name: string;
  size_bytes: number;
  mime_type: string;
  is_zip: boolean;
  download_url: string;
}

export interface DownloadJob {
  job_id: string;
  user_id: number;
  username: string;
  url: string;
  platform: string;
  title: string;
  media_type: string;
  format_id: string;
  format_label: string;
  segment_mode?: "separate" | "concat";
  segments: { start: number; end: number }[];
  status: "queued" | "running" | "completed" | "failed" | "cancelled";
  progress: number;
  status_text: string;
  error: string | null;
  files: JobFile[];
  created_at: string;
  completed_at: string | null;
  expires_at: string | null;
}

export interface PlatformHealthItem {
  status: "healthy" | "warning" | "degraded";
  recent_issues: number;
  last_message: string | null;
}

export interface CapacityStatus {
  active_jobs: number;
  queued_jobs: number;
  completed_ready: number;
  max_concurrent_jobs: number;
  max_queue_size: number;
  available_slots: number;
  disk_free_gb: number;
  disk_total_gb: number;
  temp_used_mb: number;
  quota_remaining_gb: number;
  quota_budget_gb: number;
  temp_ttl_minutes: number;
  platform_health: Record<string, PlatformHealthItem>;
}

export interface HistoryItem {
  id: number;
  job_id: string;
  user_id: number;
  username: string;
  url: string;
  platform: string;
  title: string;
  media_type: string;
  format_label: string;
  segments_json: string | null;
  file_count: number;
  total_size_bytes: number;
  status: string;
  error_message: string | null;
  created_at: string;
  completed_at: string | null;
}

export interface EngineStatus {
  yt_dlp: {
    version: string;
    loaded_version: string;
    restart_needed: boolean;
  };
  gallery_dl: {
    version: string;
  };
  ffmpeg: {
    version: string;
    hw_encoder: string;
  };
  runtime: {
    python: string;
    os: string;
    max_concurrent_jobs: number;
    max_ffmpeg_concurrency: number;
  };
  updating: boolean;
}

export interface EngineUpdateResult {
  ok: boolean;
  before: { yt_dlp: string; gallery_dl: string };
  after: { yt_dlp: string; gallery_dl: string };
  changed_ytdlp: boolean;
  changed_gallery_dl: boolean;
  restart_recommended: boolean;
  pip_summary: string;
  status: EngineStatus;
}

export interface AppUpdateInfo {
  configured: boolean;
  github_repo: string;
  asset_name: string;
  current_version: string;
  latest_version: string;
  update_available: boolean;
  local_changelog?: string;
  release_notes: string;
  release_url: string;
  download_url: string;
  published_at: string;
  error: string | null;
}
