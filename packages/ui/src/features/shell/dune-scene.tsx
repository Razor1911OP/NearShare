"use client";

import { useEffect, useRef } from "react";

const ridges = [
  "M0 99 C180 99 222 38 390 70 S617 118 750 91 S982 99 1100 99 V360 H0Z",
  "M0 178 C118 178 242 76 420 117 S580 213 733 187 S946 178 1100 178 V360 H0Z",
  "M0 237 C164 237 238 188 397 228 S599 268 763 226 S952 237 1100 237 V360 H0Z",
];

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
    let draw = 0;
    let idle: ReturnType<typeof setTimeout>;
    let last = "";

    function refresh() {
      if (draw || document.hidden) return;
      draw = requestAnimationFrame(() => {
        draw = 0;
        if (!root.classList.contains("dark") || root.dataset.effects === "off" || root.classList.contains("contrast-high")) return;
        const width = layer!.clientWidth;
        const height = layer!.clientHeight;
        if (!width || !height) return;
        const scale = Math.min(window.devicePixelRatio || 1, 2);
        const tint = getComputedStyle(canvas!).color;
        const input = [width, height, scale, tint].join("/");
        if (input === last) return;
        last = input;
        const random = starsSeed();
        canvas!.width = Math.round(width * scale);
        canvas!.height = Math.round(height * scale);
        const total = Math.max(150, Math.min(275, Math.round((width * height) / 3800)));
        for (let i = 0; i < total; i++) {
          const x = Math.round(random() * canvas!.width);
          const y = Math.round(random() * canvas!.height * 0.69);
          const radius = Math.pow(random(), 3) * 1.2 * scale + 0.45;
          view!.fillStyle = i % 3 === 0 ? tint : "#dbedff";
          view!.globalAlpha = 0.18 + random() * 0.5;
          view!.beginPath();
          view!.arc(x, y, radius, 0, Math.PI * 2);
          view!.fill();
        }
        view!.globalAlpha = 1;
      });
    }

    const visibility = () => {
      layer.dataset.paused = String(document.hidden);
      if (document.hidden) { cancelAnimationFrame(draw); draw = 0; }
      else refresh();
    };
    const scroll = () => {
      layer.dataset.scrolling = "true";
      clearTimeout(idle);
      idle = setTimeout(() => delete layer.dataset.scrolling, 150);
    };
    const observer = new MutationObserver(refresh);
    observer.observe(root, { attributes: true, attributeFilter: ["class", "data-effects", "data-accent", "style"] });
    const resize = new ResizeObserver(refresh);
    resize.observe(layer);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("scroll", scroll, { passive: true, capture: true });
    visibility();
    return () => {
      cancelAnimationFrame(draw);
      clearTimeout(idle);
      observer.disconnect();
      resize.disconnect();
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("scroll", scroll, true);
    };
  }, []);

  return <div ref={scene} className="dune-scene" aria-hidden="true">
    <canvas ref={sky} className="dune-stars" />
    <div className="dune-haze"><i /><i /></div>
    <div className="dune-ridges">
      {ridges.map((path, index) => <div className="dune-layer" key={path} data-layer={index}>
        <div className="dune-tile">
          {[0, 1].map((copy) => <svg key={copy} viewBox="0 0 1100 360" preserveAspectRatio="none">
            <path d={path} />
          </svg>)}
        </div>
      </div>)}
    </div>
  </div>;
}
