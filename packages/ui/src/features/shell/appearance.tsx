"use client";

import { useId, useRef } from "react";
import { Monitor, Check, Moon, Palette, Sun, X } from "lucide-react";
import { Pill } from "./app-frame";
import { accents, useTheme } from "./use-theme";

export function AppearanceButton() {
  const { appearance, update } = useTheme();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useId();
  const modes = ["light", "dark", "system"] as const;
  return <>
    <button type="button" className="appearance-trigger" aria-label="Appearance settings" onClick={() => dialog.current?.showModal()}>
      <Palette aria-hidden size={19} />
    </button>
    <dialog ref={dialog} className="appearance-dialog" aria-labelledby={title}>
      <div className="flex items-center justify-between gap-3">
        <h2 id={title} className="text-xl font-semibold">Appearance</h2>
        <form method="dialog"><button className="appearance-trigger" aria-label="Close appearance"><X size={19} aria-hidden /></button></form>
      </div>
      <fieldset className="mt-4">
        <legend className="mb-2 text-sm font-semibold">Color accent</legend>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
          {accents.map((accent) => <label key={accent} className="accent-option" data-swatch={accent}>
            <input className="sr-only" type="radio" name={title} checked={appearance.accent === accent} onChange={() => update({ accent })} />
            <span className="accent-swatch" aria-hidden>{appearance.accent === accent && <Check size={14} />}</span>
            <span className="capitalize">{accent}</span>
          </label>)}
        </div>
      </fieldset>
      <fieldset className="mt-4">
        <legend className="mb-2 text-sm font-semibold">Theme</legend>
        <div className="grid grid-cols-3 gap-1 theme-choices">
          {modes.map((mode) => <label key={mode} className="accent-option">
            <input className="sr-only" type="radio" name={`${title}-mode`} checked={appearance.mode === mode} onChange={() => update({ mode })} />
            {appearance.mode === mode && <Pill id={title+"-mode"} />}{mode === "system" ? <Monitor size={17} aria-hidden /> : mode === "light" ? <Sun size={17} aria-hidden /> : <Moon size={17} aria-hidden />}
            <span className="capitalize">{mode}</span>
          </label>)}
        </div>
      </fieldset>
      <label className="mt-4 flex min-h-12 items-center gap-3 text-sm font-medium">
        <input type="checkbox" checked={appearance.contrast} onChange={(event) => update({ contrast: event.target.checked })} />
        High contrast
      </label>
    </dialog>
  </>;
}
