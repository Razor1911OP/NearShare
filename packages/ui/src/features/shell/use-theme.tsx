"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { appearanceBridge } from "./native-appearance";
import { MotionConfig } from "framer-motion";

export const accents = [
  "orange",
  "green",
  "cyan",
  "purple",
  "red",
  "yellow",
  "indigo",
  "teal",
  "rose",
  "slate",
  "lime",
  "copper",
] as const;
type Accent = (typeof accents)[number];
type Mode = "light" | "dark" | "system";
type Appearance = {
  mode: Mode;
  contrast: boolean;
  accent: Accent | "wallpaper";
  style: "material" | "glass";
  effects: "full" | "reduced" | "off";
};
const defaults: Appearance = {
  mode: "system",
  contrast: false,
  accent: "cyan",
  style: "material",
  effects: "full",
};
const ThemeContext = createContext<{
  appearance: Appearance;
  wallpaper?: { light: string; dark: string };
  update: (change: Partial<Appearance>) => void;
} | null>(null);

const isResourceConstrained = () =>
  (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4) ||
  ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4;

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [appearance, setAppearance] = useState(defaults);
  const [wallpaper, setWallpaper] = useState<{ light: string; dark: string }>();
  useEffect(() => {
    void appearanceBridge()
      ?.wallpaper()
      .then(setWallpaper)
      .catch(() => {});
  }, []);

  useEffect(() => {
    let mounted = true;
    async function load() {
      const saved = await window.nearShareDesktop?.preferences().catch(() => undefined);
      if (!mounted) return;
      const preferred: Mode = "system";
      try {
        if (saved)
          for (const key of [
            "ns-inbox-prefs",
            "ns-theme",
            "ns-style",
            "ns-effects",
            "ns-accent",
            "ns-contrast",
            "ns-direct",
          ]) {
            if (saved[key] !== undefined) localStorage.setItem(key, saved[key]);
          }
        const mode = localStorage.getItem("ns-theme");
        const preference = localStorage.getItem("ns-accent");
        const effects = localStorage.getItem("ns-effects");
        const accent =
          preference === "wallpaper" ? preference : accents.find((value) => value === preference);
        setAppearance({
          mode: mode === "light" || mode === "dark" ? mode : preferred,
          contrast: localStorage.getItem("ns-contrast") === "1",
          accent: accent ?? defaults.accent,
          style: localStorage.getItem("ns-style") === "glass" ? "glass" : "material",
          effects: effects === "reduced" || effects === "off" ? effects : "full",
        });
      } catch {
        setAppearance({ ...defaults, mode: preferred });
      }
    }
    void load();
    return () => {
      mounted = false;
    };
  }, []);

  useEffect(() => {
    const performanceLimited = isResourceConstrained();
    const media = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => {
      const dark = appearance.mode === "system" ? media.matches : appearance.mode === "dark";
      void window.nearShareDesktop?.chrome(dark);
      const root = document.documentElement;
      root.classList.toggle("dark", dark);
      root.classList.toggle("contrast-high", appearance.contrast);
      root.dataset.accent =
        appearance.accent === "wallpaper" && !wallpaper ? "cyan" : appearance.accent;
      for (const [prop, color] of [
        ["--accent-light", wallpaper?.light],
        ["--accent-dark", wallpaper?.dark],
      ] as const) {
        if (appearance.accent === "wallpaper" && color) root.style.setProperty(prop, color);
        else root.style.removeProperty(prop);
      }
      root.dataset.style = appearance.style;
      root.dataset.effects = performanceLimited && appearance.effects === "full" ? "reduced" : appearance.effects;
      root.style.colorScheme = dark ? "dark" : "light";
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [appearance, wallpaper]);

  useEffect(() => {
    const closeDialog = (event: Event) => {
      if (event.defaultPrevented) return;
      const dialog = Array.from(document.querySelectorAll<HTMLDialogElement>("dialog[open]")).at(
        -1,
      );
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
    void window.nearShareDesktop
      ?.preferences({
        "ns-theme": next.mode,
        "ns-style": next.style,
        "ns-effects": next.effects,
        "ns-contrast": next.contrast ? "1" : "0",
        "ns-accent": next.accent,
      })
      .catch(() => {});
    try {
      localStorage.setItem("ns-theme", next.mode);
      localStorage.setItem("ns-style", next.style);
      localStorage.setItem("ns-effects", next.effects);
      localStorage.setItem("ns-contrast", next.contrast ? "1" : "0");
      localStorage.setItem("ns-accent", next.accent);
    } catch {
      /* Apply the preferences for this page even when storage is unavailable. */
    }
  }
  return (
    <ThemeContext.Provider value={{ appearance, update, wallpaper }}>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("ThemeProvider is missing");
  return value;
}
