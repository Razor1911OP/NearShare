"use client";

import { useEffect, useRef } from "react";

function starsSeed() {
  let seed = 92_417;
  return () => {
    seed = (Math.imul(seed, 1_664_525) + 1_013_904_223) >>> 0;
    return seed / 4_294_967_296;
  };
}

export function DuneScene() {
  const scene = useRef<HTMLDivElement>(null);
  const sky = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const layer = scene.current;
    const canvas = sky.current;
    const view = canvas?.getContext("2d");
    if (!layer || !canvas || !view) return;
    const root = document.documentElement;
    const motion = matchMedia("(prefers-reduced-motion: reduce)");
    const backing = document.createElement("canvas");
    const still = backing.getContext("2d");
    if (!still) return;
    let frame = 0;
    let previous = 0;
    let twinkles: Array<{ x: number; y: number; radius: number; phase: number }> = [];
    let pointer = [0, 0];
    let lastPointer = pointer;

    function refresh() {
      cancelAnimationFrame(frame);
      const hidden = document.hidden;
      layer!.dataset.paused = String(hidden);
      if (hidden || root.dataset.effects === "off" || root.classList.contains("contrast-high")) return;
      const width = layer!.clientWidth;
      const height = layer!.clientHeight;
      if (!width || !height) return;
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      const random = starsSeed();
      const night = root.classList.contains("dark");
      canvas!.width = backing.width = Math.round(width * scale);
      canvas!.height = backing.height = Math.round(height * scale);
      twinkles = [];
      if (night) {
        const total = Math.max(150, Math.min(275, Math.round((width * height) / 3800)));
        const tint = getComputedStyle(canvas!).color;
        for (let i = 0; i < total; i++) {
          const x = Math.round(random() * backing.width);
          const y = Math.round(random() * backing.height * 0.69);
          const radius = Math.pow(random(), 3) * 1.2 * scale + 0.45;
          const opacity = 0.18 + random() * 0.5;
          if (i % 23 === 0 && y > 6 && x > 6) twinkles.push({ x, y, radius, phase: random() * 6 });
          still!.fillStyle = i % 3 === 0 ? tint : "#dbedff";
          still!.globalAlpha = opacity;
          still!.beginPath();
          still!.arc(x, y, radius, 0, Math.PI * 2);
          still!.fill();
          still!.globalAlpha = 1;
        }
        view!.drawImage(backing, 0, 0);
      }
      if (root.dataset.effects === "full" && !motion.matches) {
        frame = requestAnimationFrame(function animate(time) {
          if (lastPointer !== pointer) {
            layer!.style.setProperty("--dune-x", `${pointer[0]}px`);
            layer!.style.setProperty("--dune-y", `${pointer[1]}px`);
            lastPointer = pointer;
          }
          if (time - previous >= 95 && night) {
            previous = time;
            for (const { x, y, radius, phase } of twinkles) {
              const side = Math.ceil(radius + 2);
              const left = Math.max(0, x - side);
              const top = Math.max(0, y - side);
              const box = side * 2;
              view!.clearRect(left, top, box, box);
              view!.drawImage(backing, left, top, box, box, left, top, box, box);
              view!.fillStyle = `rgb(233 248 255 / ${0.15 + (1 + Math.sin(time / 2500 + phase)) * 0.2})`;
              view!.beginPath();
              view!.arc(x, y, radius, 0, Math.PI * 2);
              view!.fill();
            }
          }
          frame = requestAnimationFrame(animate);
        });
      } else {
        layer!.style.removeProperty("--dune-x");
        layer!.style.removeProperty("--dune-y");
      }
    }

    const move = (event: PointerEvent) => {
      if (event.pointerType !== "mouse") return;
      pointer = [(event.clientX / window.innerWidth - 0.5) * 9, (event.clientY / window.innerHeight - 0.5) * 5];
    };
    const observer = new MutationObserver(refresh);
    observer.observe(root, { attributes: true, attributeFilter: ["class", "data-effects", "data-accent", "style"] });
    const resize = new ResizeObserver(refresh);
    resize.observe(layer);
    document.addEventListener("visibilitychange", refresh);
    window.addEventListener("pointermove", move, { passive: true });
    motion.addEventListener("change", refresh);
    refresh();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      resize.disconnect();
      document.removeEventListener("visibilitychange", refresh);
      window.removeEventListener("pointermove", move);
      motion.removeEventListener("change", refresh);
    };
  }, []);

  return <div ref={scene} className="dune-scene" aria-hidden="true">
    <canvas ref={sky} className="dune-stars" />
    <div className="dune-haze"><i /><i /></div>
    <svg className="dune-ridges" viewBox="0 0 1100 360" preserveAspectRatio="none">
      <path d="M-12 97 C143 29 242 135 380 95 C483 65 554 13 665 65 C822 134 880 72 981 55 C1032 47 1078 50 1112 64 V370 H-12Z" />
      <path d="M-12 187 C162 168 230 68 369 98 C476 121 513 210 683 190 C848 169 947 97 1112 151 V370 H-12Z" />
      <path d="M-12 237 C127 199 230 194 380 245 C518 292 629 246 763 199 C891 155 966 232 1112 233 V370 H-12Z" />
    </svg>
  </div>;
}
