"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { MotionConfig } from "framer-motion";

export const accents = ["orange", "green", "cyan", "purple", "red", "yellow"] as const;
type Accent = typeof accents[number];
type Mode = "light" | "dark";
type Appearance = { mode: Mode; contrast: boolean; accent: Accent };
const defaults: Appearance = { mode: "light", contrast: false, accent: "cyan" };
const ThemeContext = createContext<{ appearance: Appearance; update: (change: Partial<Appearance>) => void } | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [appearance, setAppearance] = useState(defaults);

  useEffect(() => {
    const preferred: Mode = matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light";
    try {
      const mode = localStorage.getItem("ns-theme");
      const accent = accents.find((value) => value === localStorage.getItem("ns-accent"));
      setAppearance({
        mode: mode === "light" || mode === "dark" ? mode : preferred,
        contrast: localStorage.getItem("ns-contrast") === "1",
        accent: accent ?? defaults.accent,
      });
    } catch {
      setAppearance({ ...defaults, mode: preferred });
    }
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    root.classList.toggle("dark", appearance.mode === "dark");
    root.classList.toggle("contrast-high", appearance.contrast);
    root.dataset.accent = appearance.accent;
    root.style.colorScheme = appearance.mode;
  }, [appearance]);

  useEffect(() => {
    const closeDialog = (event: Event) => {
      if (event.defaultPrevented) return;
      const dialog = Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).at(-1);
      if (!dialog) return;
      dialog.close();
      event.preventDefault();
    };
    window.addEventListener("nearshare:back", closeDialog, true);
    return () => window.removeEventListener("nearshare:back", closeDialog, true);
  }, []);

  function update(change: Partial<Appearance>) {
    const next = { ...appearance, ...change };
    setAppearance(next);
    try {
      localStorage.setItem("ns-theme", next.mode);
      localStorage.setItem("ns-contrast", next.contrast ? "1" : "0");
      localStorage.setItem("ns-accent", next.accent);
    } catch { /* Apply the preferences for this page even when storage is unavailable. */ }
  }
  return <ThemeContext.Provider value={{ appearance, update }}><MotionConfig reducedMotion="user">{children}</MotionConfig></ThemeContext.Provider>;
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("ThemeProvider is missing");
  return value;
}
