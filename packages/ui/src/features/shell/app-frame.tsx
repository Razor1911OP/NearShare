"use client";
import { useEffect, useState, type ReactNode } from "react";
import { Monitor, Smartphone } from "lucide-react";
import { useNearShare } from "../nearshare/store";
import { motion, useReducedMotion } from "framer-motion";

export function Startup() {
  return (
    <div className="ns-start ambient-field" role="status">
      <div className="ns-pair" aria-hidden>
        <Monitor />
        <i />
        <img src="/icon-192.png" width="56" height="56" alt="" />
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
  }, []);
  return (
    <>
      <header className="ns-title">
        <img src="/icon-192.png" width={26} height={26} alt="" /> NearShare
        <span key={status} className="ns-status" data-status={status}>
          {status === "denied" ? "Disconnected" : status}
        </span>
        <div id="title-tabs" />
      </header>
      {!ready && <Startup />}
      <div className="ns-content">{children}</div>
    </>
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
