export interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  setPlaybackRate: (rate: number) => void;
  mute: () => void;
  unMute: () => void;
  destroy: () => void;
}

export interface YTNamespace {
  Player: new (
    el: HTMLElement | string,
    opts: {
      videoId: string;
      width?: string | number;
      height?: string | number;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (e: { target: YTPlayerInstance }) => void;
        onStateChange?: (e: { data: number; target: YTPlayerInstance }) => void;
        onError?: () => void;
      };
    }
  ) => YTPlayerInstance;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<YTNamespace> | null = null;

export function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window !== "undefined" && window.YT?.Player) {
    return Promise.resolve(window.YT);
  }
  if (!ytApiPromise) {
    ytApiPromise = new Promise((resolve) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => {
        prev?.();
        if (window.YT) resolve(window.YT);
      };
      if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
        const tag = document.createElement("script");
        tag.src = "https://www.youtube.com/iframe_api";
        tag.async = true;
        document.head.appendChild(tag);
      }
    });
  }
  return ytApiPromise;
}

export function extractYoutubeIdFromUrl(rawUrl?: string): string | null {
  if (!rawUrl) return null;
  try {
    const u = new URL(rawUrl);
    const host = u.hostname.toLowerCase();
    if (host.includes("youtu.be")) {
      const id = u.pathname.replace(/^\/+/, "").split("/")[0];
      return id && id.length >= 11 ? id.slice(0, 11) : null;
    }
    if (host.includes("youtube.com")) {
      const v = u.searchParams.get("v");
      if (v && v.length >= 11) return v.slice(0, 11);
      const parts = u.pathname.split("/").filter(Boolean);
      if ((parts[0] === "shorts" || parts[0] === "embed" || parts[0] === "live") && parts[1]) {
        return parts[1].slice(0, 11);
      }
    }
  } catch {
    // ignore
  }
  return null;
}

export const CLIP_COLORS = [
  { bg: "rgba(59, 102, 245, 0.34)", border: "#3b66f5", dot: "#3b66f5" },
  { bg: "rgba(255, 94, 154, 0.34)", border: "#ff5e9a", dot: "#ff5e9a" },
  { bg: "rgba(22, 163, 94, 0.34)", border: "#16a35e", dot: "#16a35e" },
  { bg: "rgba(245, 158, 11, 0.34)", border: "#f59e0b", dot: "#f59e0b" },
  { bg: "rgba(139, 92, 246, 0.34)", border: "#8b5cf6", dot: "#8b5cf6" },
  { bg: "rgba(6, 182, 212, 0.34)", border: "#06b6d4", dot: "#06b6d4" },
] as const;

export const SPEEDS = [0.5, 1, 1.5, 2] as const;

export function parseTimeToSeconds(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  if (/^\d+(\.\d+)?$/.test(s)) return Number(s);
  const parts = s.split(":");
  if (parts.length === 2) {
    const m = Number(parts[0]);
    const sec = Number(parts[1]);
    if (!Number.isNaN(m) && !Number.isNaN(sec)) return m * 60 + sec;
  }
  if (parts.length === 3) {
    const h = Number(parts[0]);
    const m = Number(parts[1]);
    const sec = Number(parts[2]);
    if (!Number.isNaN(h) && !Number.isNaN(m) && !Number.isNaN(sec)) {
      return h * 3600 + m * 60 + sec;
    }
  }
  return null;
}

export function formatTimecode(seconds: number, withTenths = false): string {
  const clamped = Math.max(0, seconds);
  const h = Math.floor(clamped / 3600);
  const m = Math.floor((clamped % 3600) / 60);
  const wholeSec = Math.floor(clamped % 60);
  const tenths = Math.floor((clamped - Math.floor(clamped)) * 10);
  const base =
    h > 0
      ? `${h}:${String(m).padStart(2, "0")}:${String(wholeSec).padStart(2, "0")}`
      : `${String(m).padStart(2, "0")}:${String(wholeSec).padStart(2, "0")}`;
  return withTenths ? `${base}.${tenths}` : base;
}

export function computeRulerTicks(duration: number, zoom: number): number[] {
  const desiredTicks = Math.min(48, Math.max(6, Math.round(8 * zoom)));
  const rawStep = duration / desiredTicks;
  const niceSteps = [0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600, 900, 1800];
  const step = niceSteps.find((s) => s >= rawStep) || 1800;
  const ticks: number[] = [];
  for (let t = 0; t <= duration; t += step) {
    ticks.push(Math.round(t * 10) / 10);
  }
  return ticks;
}

export function snapTimeToTargets(
  rawTime: number,
  targets: number[],
  thresholdSec: number,
  bypassSnap: boolean
): { value: number; snappedTo: number | null } {
  if (bypassSnap || thresholdSec <= 0) {
    return { value: rawTime, snappedTo: null };
  }
  let bestTarget: number | null = null;
  let bestDist = thresholdSec;
  for (const target of targets) {
    const dist = Math.abs(rawTime - target);
    if (dist <= bestDist) {
      bestDist = dist;
      bestTarget = target;
    }
  }
  if (bestTarget !== null) {
    return { value: bestTarget, snappedTo: bestTarget };
  }
  return { value: rawTime, snappedTo: null };
}
