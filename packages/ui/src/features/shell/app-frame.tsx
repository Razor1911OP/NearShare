"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Monitor, Smartphone } from "lucide-react";
import { useNearShare } from "../nearshare/store";
import { useTheme } from "./use-theme";
import { motion, useReducedMotion } from "framer-motion";
import { DuneScene } from "./dune-scene";

export function BrandIcon({size,className}:{size:number;className?:string}) {
  const {appearance}=useTheme();
  return <img src={appearance.style==="glass"?"/nearshare-glass.svg":"/nearshare-material.svg"} alt="" width={size} height={size} className={className} />;
}

export function Startup() {
  return (
    <div className="ns-start ambient-field" role="status">
      <div className="ns-pair" aria-hidden>
        <Monitor />
        <i />
        <BrandIcon size={56} />
        <i />
        <Smartphone />
      </div>
      <strong>NearShare</strong>
      <span>Getting ready…</span>
    </div>
  );
}

export function AppFrame({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const status = useNearShare((s) => s.status);
  useEffect(() => {
    document.documentElement.classList.toggle(
      "ns-windows",
      Boolean(window.nearShareDesktop?.windows),
    );
    setReady(true);
    const viewport = window.visualViewport;
    if (!viewport || !matchMedia("(pointer: coarse)").matches) return;
    const heights = new Map<string, number>();
    let nativeKeyboard: boolean | undefined;
    const refreshKeyboard = () => {
      const field = document.activeElement;
      const focused = field instanceof HTMLElement && field.matches(
        'input:not([type=checkbox],[type=radio],[type=file],[readonly]), textarea:not([readonly]), [contenteditable=true]',
      );
      const orientation = screen.orientation?.type ?? (screen.width > screen.height ? "landscape" : "portrait");
      const height = Math.max(heights.get(orientation) ?? 0, window.innerHeight);
      heights.set(orientation, height);
      // Some Android WebViews resize the layout viewport as well as the visual viewport.
      const visible = nativeKeyboard ?? (focused && viewport.scale <= 1.05 && height - viewport.height > 100);
      document.documentElement.dataset.keyboardOpen = String(visible);
    };
    const onNativeKeyboard = (event: Event) => {
      if (!(event instanceof CustomEvent) || typeof event.detail !== "boolean") return;
      nativeKeyboard = event.detail;
      refreshKeyboard();
    };
    refreshKeyboard();
    window.addEventListener("resize", refreshKeyboard);
    window.addEventListener("nearshare:keyboard", onNativeKeyboard);
    viewport.addEventListener("resize", refreshKeyboard);
    document.addEventListener("focusin", refreshKeyboard);
    document.addEventListener("focusout", refreshKeyboard);
    return () => {
      window.removeEventListener("resize", refreshKeyboard);
      window.removeEventListener("nearshare:keyboard", onNativeKeyboard);
      viewport.removeEventListener("resize", refreshKeyboard);
      document.removeEventListener("focusin", refreshKeyboard);
      document.removeEventListener("focusout", refreshKeyboard);
      delete document.documentElement.dataset.keyboardOpen;
    };
  }, []);
  return (
    <div className="ns-frame">
      <DuneScene />
      <header className="ns-title">
        <BrandIcon size={26} /> NearShare
        <span key={status} className="ns-status" data-status={status}>
          {status === "denied" ? "Disconnected" : status}
        </span>
        <div id="title-tabs" />
      </header>
      {!ready && <Startup />}
      <div className="ns-content">{children}</div>
    </div>
  );
}

export function Pill({ id }: { id: string }) {
  const reduced = useReducedMotion();
  return (
    <motion.span
      aria-hidden
      layoutId={id}
      className="ns-pill"
      transition={
        reduced ? { duration: 0 } : { type: "spring", stiffness: 480, damping: 36, mass: 0.78 }
      }
    />
  );
}

export function Skeleton() {
  return (
    <div className="ns-skeleton" role="status" aria-label="Loading files">
      {[1, 2, 3].map((i) => (
        <div key={i}>
          <i />
          <span />
          <span />
        </div>
      ))}
    </div>
  );
}
