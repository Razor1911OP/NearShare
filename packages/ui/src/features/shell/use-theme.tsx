"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { appearanceBridge, type MotionPower } from "./native-appearance";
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
  waves?: boolean;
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
  animateWaves: boolean;
  waveNote?: string;
} | null>(null);

const isResourceConstrained = () =>
  (navigator.hardwareConcurrency > 0 && navigator.hardwareConcurrency <= 4) ||
  ((navigator as Navigator & { deviceMemory?: number }).deviceMemory ?? 8) <= 4;

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [appearance, setAppearance] = useState(defaults);
  const [wallpaper, setWallpaper] = useState<{ light: string; dark: string }>();
  const [power, setPower] = useState<MotionPower>({ saver: false, low: false });
  const [reducedMotion, setReducedMotion] = useState(false);
  const animateWaves = appearance.waves ?? (!reducedMotion && !power.saver);
  const waveNote = power.low ? "Paused while battery is low."
    : appearance.effects !== "full" ? "Flowing waves run with Full background effects."
      : appearance.waves === undefined && (reducedMotion || power.saver) ? "Defaults to off with reduced motion or battery saver." : undefined;
  useEffect(() => {
    const preference = matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(preference.matches);
    const native = appearanceBridge();
    const read = () => { void native?.motion().then(setPower).catch(() => {}); };
    const listener = native?.addListener("motionChange", setPower);
    sync();
    read();
    preference.addEventListener("change", sync);
    document.addEventListener("visibilitychange", read);
    return () => {
      preference.removeEventListener("change", sync);
      document.removeEventListener("visibilitychange", read);
      void listener?.then((handle) => handle.remove()).catch(() => {});
    };
  }, []);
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
            "ns-waves",
            "ns-accent",
            "ns-contrast",
            "ns-direct",
          ]) {
            if (saved[key] !== undefined) localStorage.setItem(key, saved[key]);
          }
        const mode = localStorage.getItem("ns-theme");
        const preference = localStorage.getItem("ns-accent");
        const effects = localStorage.getItem("ns-effects");
        const waves = localStorage.getItem("ns-waves");
        const accent =
          preference === "wallpaper" ? preference : accents.find((value) => value === preference);
        setAppearance({
          mode: mode === "light" || mode === "dark" ? mode : preferred,
          contrast: localStorage.getItem("ns-contrast") === "1",
          accent: accent ?? defaults.accent,
          style: localStorage.getItem("ns-style") === "glass" ? "glass" : "material",
          effects: effects === "reduced" || effects === "off" ? effects : "full",
          waves: waves === "on" ? true : waves === "off" ? false : undefined,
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
      root.dataset.waves = String(animateWaves && !power.low);
      root.style.colorScheme = dark ? "dark" : "light";
    };
    apply();
    media.addEventListener("change", apply);
    return () => media.removeEventListener("change", apply);
  }, [animateWaves, appearance, power.low, wallpaper]);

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
        "ns-waves": next.waves === undefined ? "auto" : next.waves ? "on" : "off",
        "ns-contrast": next.contrast ? "1" : "0",
        "ns-accent": next.accent,
      })
      .catch(() => {});
    try {
      localStorage.setItem("ns-theme", next.mode);
      localStorage.setItem("ns-style", next.style);
      localStorage.setItem("ns-effects", next.effects);
      localStorage.setItem("ns-waves", next.waves === undefined ? "auto" : next.waves ? "on" : "off");
      localStorage.setItem("ns-contrast", next.contrast ? "1" : "0");
      localStorage.setItem("ns-accent", next.accent);
    } catch {
      /* Apply the preferences for this page even when storage is unavailable. */
    }
  }
  return (
    <ThemeContext.Provider value={{ appearance, update, wallpaper, animateWaves, waveNote }}>
      <MotionConfig reducedMotion="user">{children}</MotionConfig>
    </ThemeContext.Provider>
  );
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("ThemeProvider is missing");
  return value;
}
