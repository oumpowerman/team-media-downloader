import React, { useEffect, useRef } from "react";

interface BubbleSpec {
  left: string;
  size: number;
  duration: number;
  delay: number;
  sway: number;
  opacity: number;
}

const BUBBLES: BubbleSpec[] = [
  { left: "6%", size: 42, duration: 15, delay: -2, sway: 24, opacity: 0.62 },
  { left: "14%", size: 22, duration: 12, delay: -7, sway: -18, opacity: 0.55 },
  { left: "23%", size: 58, duration: 18, delay: -4, sway: 28, opacity: 0.48 },
  { left: "34%", size: 28, duration: 13.5, delay: -10, sway: -22, opacity: 0.60 },
  { left: "44%", size: 18, duration: 11.5, delay: -3, sway: 16, opacity: 0.52 },
  { left: "54%", size: 48, duration: 17, delay: -9, sway: -26, opacity: 0.50 },
  { left: "65%", size: 26, duration: 14, delay: -1, sway: 20, opacity: 0.62 },
  { left: "74%", size: 64, duration: 19, delay: -12, sway: -24, opacity: 0.44 },
  { left: "83%", size: 32, duration: 13, delay: -6, sway: 22, opacity: 0.58 },
  { left: "91%", size: 20, duration: 12.5, delay: -8, sway: -16, opacity: 0.54 },
  { left: "49%", size: 36, duration: 16, delay: -14, sway: 18, opacity: 0.46 },
];

export const AmbientPastelBackground: React.FC = () => {
  const meshRef = useRef<HTMLDivElement | null>(null);
  const bubblesRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const syncVisibility = () => {
      document.body.classList.toggle("tmd-tab-hidden", document.hidden);
    };
    syncVisibility();
    document.addEventListener("visibilitychange", syncVisibility);

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reducedMotion) {
      return () => document.removeEventListener("visibilitychange", syncVisibility);
    }

    let targetX = 0;
    let targetY = 0;
    let curX = 0;
    let curY = 0;
    let rafId = 0;

    const onPointerMove = (e: PointerEvent) => {
      const w = window.innerWidth || 1;
      const h = window.innerHeight || 1;
      targetX = (e.clientX / w - 0.5) * 2; // -1 .. 1
      targetY = (e.clientY / h - 0.5) * 2; // -1 .. 1
    };

    const tick = () => {
      rafId = window.requestAnimationFrame(tick);
      if (document.hidden) return;
      curX += (targetX - curX) * 0.055;
      curY += (targetY - curY) * 0.055;

      if (meshRef.current) {
        meshRef.current.style.transform = `translate3d(${(curX * -18).toFixed(1)}px, ${(curY * -14).toFixed(1)}px, 0)`;
      }
      if (bubblesRef.current) {
        bubblesRef.current.style.transform = `translate3d(${(curX * 26).toFixed(1)}px, ${(curY * 18).toFixed(1)}px, 0)`;
      }
    };

    window.addEventListener("pointermove", onPointerMove, { passive: true });
    rafId = window.requestAnimationFrame(tick);

    return () => {
      document.removeEventListener("visibilitychange", syncVisibility);
      window.removeEventListener("pointermove", onPointerMove);
      window.cancelAnimationFrame(rafId);
    };
  }, []);

  return (
    <div className="jelly-bg" aria-hidden="true">
      {/* Layer 1: Jelly Pastel Mesh Blobs (parallax inverse) */}
      <div ref={meshRef} className="jelly-parallax-mesh">
        <div className="blob b1" />
        <div className="blob b2" />
        <div className="blob b3" />
        <div className="blob b4" />
      </div>

      {/* Layer 2: Ambient Floating Glass Bubbles (parallax forward) */}
      <div ref={bubblesRef} className="jelly-parallax-bubbles">
        {BUBBLES.map((b, idx) => (
          <span
            key={idx}
            className="glass-bubble"
            style={
              {
                left: b.left,
                width: `${b.size}px`,
                height: `${b.size}px`,
                animationDuration: `${b.duration}s`,
                animationDelay: `${b.delay}s`,
                "--bubble-sway": `${b.sway}px`,
                "--bubble-opacity": b.opacity,
              } as React.CSSProperties
            }
          />
        ))}
      </div>
    </div>
  );
};
