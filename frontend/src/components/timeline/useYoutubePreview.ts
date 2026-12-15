import { useEffect } from "react";
import { loadYouTubeIframeApi, type YTPlayerInstance } from "../timelineUtils";

interface YoutubeHookOpts {
  resolvedYoutubeId: string | null;
  ytContainerRef: React.RefObject<HTMLDivElement>;
  ytPlayerRef: React.MutableRefObject<YTPlayerInstance | null>;
  onReadyDuration: (dur: number) => void;
  onSetYtReady: (ready: boolean) => void;
  onSetYtError: (err: boolean) => void;
  onSetPlaying: (playing: boolean) => void;
}

export function useYoutubePreview({
  resolvedYoutubeId,
  ytContainerRef,
  ytPlayerRef,
  onReadyDuration,
  onSetYtReady,
  onSetYtError,
  onSetPlaying,
}: YoutubeHookOpts): void {
  useEffect(() => {
    if (!resolvedYoutubeId) return;
    let cancelled = false;
    onSetYtReady(false);
    onSetYtError(false);

    loadYouTubeIframeApi().then((YT) => {
      if (cancelled || !ytContainerRef.current) return;
      ytContainerRef.current.innerHTML = "";
      const mountNode = document.createElement("div");
      ytContainerRef.current.appendChild(mountNode);

      const player = new YT.Player(mountNode, {
        videoId: resolvedYoutubeId,
        width: "100%",
        height: "100%",
        playerVars: {
          controls: 0,
          modestbranding: 1,
          rel: 0,
          playsinline: 1,
          enablejsapi: 1,
          origin: window.location.origin,
        },
        events: {
          onReady: (e) => {
            if (cancelled) return;
            ytPlayerRef.current = e.target;
            onSetYtReady(true);
            const d = e.target.getDuration();
            if (Number.isFinite(d) && d > 0) onReadyDuration(d);
          },
          onStateChange: (e) => {
            if (cancelled) return;
            onSetPlaying(e.data === 1);
          },
          onError: () => {
            if (cancelled) return;
            onSetYtError(true);
            onSetYtReady(false);
          },
        },
      });
      ytPlayerRef.current = player;
    });

    return () => {
      cancelled = true;
      try {
        ytPlayerRef.current?.destroy();
      } catch {
        // ignore
      }
      ytPlayerRef.current = null;
    };
  }, [resolvedYoutubeId, ytContainerRef, ytPlayerRef, onReadyDuration, onSetYtReady, onSetYtError, onSetPlaying]);
}
