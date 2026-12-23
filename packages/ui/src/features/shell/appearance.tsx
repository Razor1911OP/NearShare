"use client";

import { useId, useRef, type CSSProperties } from "react";
import { Check, Monitor, Moon, Palette, Sun, X } from "lucide-react";
import { Pill } from "./app-frame";
import { accents, useTheme } from "./use-theme";

export function AppearanceButton() {
  const { appearance, update, wallpaper, animateWaves, waveNote } = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const modes = ["light", "dark", "system"] as const;
  return (
    <>
      <button
        type="button"
        className="appearance-trigger"
        aria-label="Appearance settings"
        onClick={() => dialog.current?.showModal()}
      >
        <Palette aria-hidden size={19} />
      </button>
      <dialog ref={dialog} className="appearance-dialog" aria-labelledby={title}>
        <div className="flex items-center justify-between gap-3">
          <h2 id={title} className="text-xl font-semibold">
            Appearance
          </h2>
          <form method="dialog">
            <button className="appearance-trigger" aria-label="Close appearance">
              <X size={19} aria-hidden />
            </button>
          </form>
        </div>
        <fieldset className="mt-4">
          <legend className="mb-2 text-sm font-semibold">Style</legend>
          <div className="grid grid-cols-2 gap-2">
            {(["material", "glass"] as const).map((style) => (
              <label key={style} className="ns-skin-option" data-option={style}>
                <input
                  className="sr-only"
                  type="radio"
                  name={title + "-style"}
                  checked={appearance.style === style}
                  onChange={() => update({ style })}
                />
                <span className="ns-style-preview" aria-hidden><i /><i /><i /></span>
                <span className="font-semibold">{style === "material" ? "Material 3" : "Liquid Glass"}</span>
                <small>
                  {style === "material" ? "Solid tonal surfaces" : "Frosted surfaces and light"}
                </small>
              </label>
            ))}
          </div>
        </fieldset>
        <fieldset className="mt-4">
          <legend className="mb-2 text-sm font-semibold">Palette</legend>
          <div className="grid grid-cols-2 gap-2 min-[450px]:grid-cols-3">
            {accents.map((accent) => (
              <label key={accent} className="accent-option ns-palette-option" data-swatch={accent}>
                <input
                  className="sr-only"
                  type="radio"
                  name={title + "-palette"}
                  checked={appearance.accent === accent}
                  onChange={() => update({ accent })}
                />
                <span className="ns-palette-colors" aria-hidden>
                  <i /><i /><i /><i /><i />
                </span>
                <span className="ns-palette-label">
                  <span className="capitalize">{accent}</span>
                  {appearance.accent === accent && <Check size={16} aria-hidden />}
                </span>
              </label>
            ))}
            {wallpaper && (
              <label
                className="accent-option col-span-full"
                style={{ "--accent-light": wallpaper.light, "--accent-dark": wallpaper.dark } as CSSProperties}
              >
                <input
                  className="sr-only"
                  type="radio"
                  name={title + "-palette"}
                  checked={appearance.accent === "wallpaper"}
                  onChange={() => update({ accent: "wallpaper" })}
                />
                <span className="accent-swatch" aria-hidden>
                  {appearance.accent === "wallpaper" && <Check size={14} />}
                </span>
                Auto from wallpaper
              </label>
            )}
          </div>
        </fieldset>
        <fieldset className="mt-4">
          <legend className="mb-2 text-sm font-semibold">Theme</legend>
          <div className="grid grid-cols-3 gap-1 theme-choices">
            {modes.map((mode) => (
              <label key={mode} className="accent-option">
                <input
                  className="sr-only"
                  type="radio"
                  name={title + "-mode"}
                  checked={appearance.mode === mode}
                  onChange={() => update({ mode })}
                />
                {appearance.mode === mode && <Pill id={title + "-mode"} />}
                {mode === "system" ? (
                  <Monitor size={17} aria-hidden />
                ) : mode === "light" ? (
                  <Sun size={17} aria-hidden />
                ) : (
                  <Moon size={17} aria-hidden />
                )}
                <span className="capitalize">{mode}</span>
              </label>
            ))}
          </div>
        </fieldset>
        <label className="mt-4 flex min-h-12 items-center gap-3 text-sm font-medium">
          <input
            type="checkbox"
            checked={appearance.contrast}
            onChange={(event) => update({ contrast: event.target.checked })}
          />
          High contrast
        </label>
        <label className="mt-2 flex min-h-12 flex-wrap items-center justify-between gap-3 text-sm font-medium">
          Background effects
          <select className="min-h-12 rounded-xl border border-border bg-surface px-3"
            value={appearance.effects} onChange={(event) => update({ effects: event.target.value as typeof appearance.effects })}>
            <option value="full">Full</option>
            <option value="reduced">Reduced</option>
            <option value="off">Off</option>
          </select>
        </label>
        <label className="flex min-h-12 items-center gap-3 text-sm font-medium">
          <input type="checkbox" checked={animateWaves} onChange={(event) => update({ waves: event.target.checked })} />
          Animate background (flowing waves)
        </label>
        {waveNote && <p className="text-xs text-muted-foreground">{waveNote}</p>}
      </dialog>
    </>
  );
}
