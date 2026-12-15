import React, { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { AnimatePresence, motion } from "framer-motion";
import { type Lang } from "../../i18n";
import { createAvatarMascotRig, type AvatarAnimState } from "./avatarMascotModel";

export interface MascotReaction {
  id: number;
  type: "celebrate" | "oops" | "idle_wave";
  label: string;
}

interface Props {
  mode: "card-top" | "viewport-bottom";
  lang: Lang;
  isTyping?: boolean;
  reaction?: MascotReaction | null;
}

const CLICK_PHRASES_TH = [
  "พร้อมตัดข่าว! 🎬",
  "No Watermark! ✨",
  "ส่งลิงก์มาเลย! ⚡",
  "ลุยงานกัน! 🔥",
];
const CLICK_PHRASES_EN = [
  "Ready to cut! 🎬",
  "No Watermark! ✨",
  "Drop a link! ⚡",
  "Let's roll! 🔥",
];

const DRAG_PHRASES_TH = ["เหวอ~ ปล่อยนะ! 😵", "ว้ายยย ลอยแล้ว! 🎈", "อย่ายกสูง เดี๋ยวร่วง! 😱"];
const DRAG_PHRASES_EN = ["Whoa~ put me down! 😵", "Wheee! I'm flying! 🎈", "Don't drop me! 😱"];
const LAND_PHRASES_TH = ["ตุ้บ! ลงจอดปลอดภัย 😅", "เดินต่อๆ ✨", "ลุยต่อ! 🎬"];
const LAND_PHRASES_EN = ["Boing! Safe landing 😅", "Back to work! ✨", "On patrol! 🎬"];

export const AvatarMascotWalker: React.FC<Props> = ({
  mode,
  lang,
  isTyping = false,
  reaction = null,
}) => {
  const isTh = lang === "th";
  const trackRef = useRef<HTMLDivElement | null>(null);
  const walkerRef = useRef<HTMLDivElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);

  const [bubble, setBubble] = useState<{ id: number; text: string } | null>(null);
  const [isDraggingUI, setIsDraggingUI] = useState(false);
  const bubbleTimerRef = useRef<number | null>(null);
  const clickIdxRef = useRef(0);
  const dragIdxRef = useRef(0);
  const draggable = mode === "viewport-bottom";

  const ctrlRef = useRef<{
    state: AvatarAnimState;
    stateTime: number;
    x: number;
    y: number;
    vy: number;
    dir: 1 | -1;
    yaw: number;
    nextWaveIn: number;
    maxX: number;
    padX: number;
    canvasW: number;
    canvasH: number;
    isTyping: boolean;
    reducedMotion: boolean;
  }>({
    state: "walk",
    stateTime: 0,
    x: 24,
    y: 0,
    vy: 0,
    dir: 1,
    yaw: 0.52,
    nextWaveIn: 6.0,
    maxX: 280,
    padX: mode === "card-top" ? 16 : 24,
    canvasW: 96,
    canvasH: 124,
    isTyping: false,
    reducedMotion: false,
  });

  const dragSessionRef = useRef<{
    active: boolean;
    moved: boolean;
    pointerId: number;
    startClientX: number;
    startClientY: number;
    startX: number;
    startY: number;
  }>({
    active: false,
    moved: false,
    pointerId: -1,
    startClientX: 0,
    startClientY: 0,
    startX: 0,
    startY: 0,
  });

  const showBubble = (text: string, ms = 1800) => {
    if (bubbleTimerRef.current !== null) {
      window.clearTimeout(bubbleTimerRef.current);
    }
    setBubble({ id: Date.now() + Math.random(), text });
    bubbleTimerRef.current = window.setTimeout(() => {
      setBubble(null);
      bubbleTimerRef.current = null;
    }, ms);
  };

  useEffect(() => {
    const c = ctrlRef.current;
    c.isTyping = isTyping;
    if (c.state === "drag" || c.state === "fall") return;
    if (isTyping && c.state === "walk") {
      c.state = "peek";
      c.stateTime = 0;
    } else if (!isTyping && c.state === "peek") {
      c.state = "walk";
      c.stateTime = 0;
    }
  }, [isTyping]);

  useEffect(() => {
    if (!reaction) return;
    const c = ctrlRef.current;
    if (c.state === "drag" || c.state === "fall") return;
    c.state = reaction.type;
    c.stateTime = 0;
    showBubble(reaction.label, reaction.type === "celebrate" ? 2100 : 1750);
  }, [reaction]);

  useEffect(() => {
    const trackEl = trackRef.current;
    const walkerEl = walkerRef.current;
    const hostEl = canvasHostRef.current;
    if (!trackEl || !walkerEl || !hostEl) return;

    const reducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    ctrlRef.current.reducedMotion = reducedMotion;

    const getCanvasDims = () =>
      window.innerWidth < 640
        ? { width: 78, height: 102 }
        : { width: 96, height: 124 };
    let dims = getCanvasDims();
    ctrlRef.current.canvasW = dims.width;
    ctrlRef.current.canvasH = dims.height;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: "high-performance",
      });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setSize(dims.width, dims.height, false);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.domElement.style.width = "100%";
    renderer.domElement.style.height = "100%";
    renderer.domElement.style.display = "block";
    hostEl.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, dims.width / dims.height, 0.1, 20);
    camera.position.set(0, 1.48, 4.6);
    camera.lookAt(0, 1.25, 0);

    // Bright, warm frontal studio lighting for natural fair-tan rosy human skin
    const hemi = new THREE.HemisphereLight(0xffffff, 0xd6bfb4, 1.65);
    hemi.position.set(0, 4, 0);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff6ed, 1.95);
    keyLight.position.set(1.8, 3.0, 4.4);
    scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xffe8e2, 0.85);
    fillLight.position.set(-2.0, 1.5, 3.8);
    scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xc7d2fe, 0.68);
    rimLight.position.set(-2.4, 2.2, -1.8);
    scene.add(rimLight);

    const rig = createAvatarMascotRig();
    scene.add(rig.root);

    const padX = mode === "card-top" ? 16 : 24;
    ctrlRef.current.padX = padX;
    const syncBounds = () => {
      const nextDims = getCanvasDims();
      if (nextDims.width !== dims.width || nextDims.height !== dims.height) {
        dims = nextDims;
        ctrlRef.current.canvasW = dims.width;
        ctrlRef.current.canvasH = dims.height;
        renderer.setSize(dims.width, dims.height, false);
        camera.aspect = dims.width / dims.height;
        camera.updateProjectionMatrix();
      }
      const trackW = trackEl.clientWidth || 320;
      const maxX = Math.max(padX, trackW - dims.width - padX);
      ctrlRef.current.maxX = maxX;
      if (ctrlRef.current.x > maxX) ctrlRef.current.x = maxX;
      if (ctrlRef.current.x < padX) ctrlRef.current.x = padX;
    };

    syncBounds();
    ctrlRef.current.x = Math.min(
      ctrlRef.current.maxX,
      Math.max(padX, (trackEl.clientWidth - dims.width) * 0.18)
    );
    ctrlRef.current.y = 0;
    ctrlRef.current.vy = 0;
    walkerEl.style.transform = `translate3d(${ctrlRef.current.x.toFixed(1)}px, 0px, 0)`;

    const ro = new ResizeObserver(syncBounds);
    ro.observe(trackEl);

    let rafId = 0;
    let lastTs = performance.now();
    let elapsed = 0;
    const speedPxPerSec = mode === "card-top" ? 42 : 54;
    const GRAVITY = 2150;

    const tick = (now: number) => {
      rafId = window.requestAnimationFrame(tick);
      if (document.hidden) {
        lastTs = now;
        return;
      }
      const dt = Math.min((now - lastTs) / 1000, 0.05);
      lastTs = now;
      elapsed += dt;

      const c = ctrlRef.current;
      c.stateTime += dt;

      if (c.state === "drag") {
        // Position controlled by pointermove
      } else if (c.state === "fall") {
        c.vy += GRAVITY * dt;
        c.y += c.vy * dt;
        if (c.y >= 0) {
          c.y = 0;
          if (Math.abs(c.vy) > 220) {
            c.vy = -c.vy * 0.34;
          } else {
            c.vy = 0;
            c.state = c.isTyping ? "peek" : "walk";
            c.stateTime = 0;
            if (c.x < c.padX) c.x = c.padX;
            if (c.x > c.maxX) c.x = c.maxX;
            const landPool = isTh ? LAND_PHRASES_TH : LAND_PHRASES_EN;
            showBubble(landPool[dragIdxRef.current % landPool.length], 1300);
          }
        }
      } else if (c.state === "click_action" && c.stateTime >= 0.8) {
        c.state = c.isTyping ? "peek" : "walk";
        c.stateTime = 0;
      } else if (c.state === "idle_wave" && c.stateTime >= 1.15) {
        c.state = c.isTyping ? "peek" : "walk";
        c.stateTime = 0;
      } else if (c.state === "celebrate" && c.stateTime >= 1.5) {
        c.state = c.isTyping ? "peek" : "walk";
        c.stateTime = 0;
      } else if (c.state === "oops" && c.stateTime >= 0.95) {
        c.state = c.isTyping ? "peek" : "walk";
        c.stateTime = 0;
      } else if (c.state === "walk" && !c.reducedMotion) {
        c.x += c.dir * speedPxPerSec * dt;
        if (c.x >= c.maxX) {
          c.x = c.maxX;
          c.dir = -1;
        } else if (c.x <= padX) {
          c.x = padX;
          c.dir = 1;
        }

        c.nextWaveIn -= dt;
        if (c.nextWaveIn <= 0) {
          c.state = "idle_wave";
          c.stateTime = 0;
          c.nextWaveIn = 7.0 + Math.random() * 4.5;
        }
      }

      walkerEl.style.transform = `translate3d(${c.x.toFixed(1)}px, ${c.y.toFixed(1)}px, 0)`;

      c.yaw = rig.update({
        elapsed,
        stateTime: c.stateTime,
        state: c.reducedMotion && c.state === "walk" ? "peek" : c.state,
        facingDir: c.dir,
        currentYaw: c.yaw,
        dt,
      });

      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(tick);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      if (bubbleTimerRef.current !== null) {
        window.clearTimeout(bubbleTimerRef.current);
      }
      rig.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === hostEl) {
        hostEl.removeChild(renderer.domElement);
      }
    };
  }, [mode, isTh]);

  const handleClick = () => {
    const c = ctrlRef.current;
    if (c.state === "drag" || c.state === "fall") return;
    c.state = "click_action";
    c.stateTime = 0;
    const pool = isTh ? CLICK_PHRASES_TH : CLICK_PHRASES_EN;
    const phrase = pool[clickIdxRef.current % pool.length];
    clickIdxRef.current += 1;
    showBubble(phrase, 1700);
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!draggable || e.button !== 0) return;
    const c = ctrlRef.current;
    dragSessionRef.current = {
      active: true,
      moved: false,
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startX: c.x,
      startY: c.y,
    };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragSessionRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;
    const dx = e.clientX - d.startClientX;
    const dy = e.clientY - d.startClientY;

    if (!d.moved && Math.hypot(dx, dy) > 6) {
      d.moved = true;
      ctrlRef.current.state = "drag";
      ctrlRef.current.stateTime = 0;
      ctrlRef.current.vy = 0;
      setIsDraggingUI(true);
      const pool = isTh ? DRAG_PHRASES_TH : DRAG_PHRASES_EN;
      dragIdxRef.current += 1;
      showBubble(pool[dragIdxRef.current % pool.length], 2400);
    }

    if (d.moved) {
      const c = ctrlRef.current;
      const trackW = trackRef.current?.clientWidth || window.innerWidth;
      const minX = 4;
      const maxX = Math.max(minX, trackW - c.canvasW - 4);
      const minY = -(window.innerHeight - c.canvasH - 20);
      c.x = Math.min(maxX, Math.max(minX, d.startX + dx));
      c.y = Math.min(0, Math.max(minY, d.startY + dy));
    }
  };

  const finishDrag = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = dragSessionRef.current;
    if (!d.active || d.pointerId !== e.pointerId) return;
    d.active = false;
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    if (d.moved) {
      setIsDraggingUI(false);
      ctrlRef.current.state = "fall";
      ctrlRef.current.stateTime = 0;
      ctrlRef.current.vy = 0;
    } else {
      handleClick();
    }
  };

  const isCardTop = mode === "card-top";

  return (
    <div
      ref={trackRef}
      aria-hidden="true"
      className={
        isCardTop
          ? "pointer-events-none absolute inset-x-0 -top-[92px] sm:-top-[110px] h-[112px] sm:h-[130px] z-20 overflow-visible"
          : "pointer-events-none fixed inset-x-0 bottom-0 h-[118px] sm:h-[134px] z-40 overflow-visible"
      }
    >
      <div
        ref={walkerRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={finishDrag}
        onPointerCancel={finishDrag}
        onClick={draggable ? undefined : handleClick}
        className={`pointer-events-auto absolute bottom-0 left-0 select-none touch-none ${
          draggable ? (isDraggingUI ? "cursor-grabbing" : "cursor-grab") : "cursor-pointer"
        }`}
        style={{ willChange: "transform" }}
        title={isTh ? "คลิกทักทาย หรือลากเล่นได้เลย!" : "Click or drag me!"}
      >
        {/* Glassmorphic Speech Bubble */}
        <AnimatePresence>
          {bubble && (
            <motion.div
              key={bubble.id}
              initial={{ opacity: 0, y: 8, scale: 0.88 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 4, scale: 0.92 }}
              transition={{ type: "spring", stiffness: 420, damping: 26 }}
              className="pointer-events-none absolute -top-8 left-1/2 -translate-x-1/2 whitespace-nowrap px-3 py-1 rounded-full text-[11.5px] font-extrabold text-[var(--ink)] bg-[var(--glass-strong)] border border-[var(--glass-border)] shadow-lg backdrop-blur-xl"
            >
              {bubble.text}
            </motion.div>
          )}
        </AnimatePresence>

        {/* Three.js Canvas Host */}
        <div
          ref={canvasHostRef}
          className="w-[78px] h-[102px] sm:w-[96px] sm:h-[124px]"
        />
      </div>
    </div>
  );
};
