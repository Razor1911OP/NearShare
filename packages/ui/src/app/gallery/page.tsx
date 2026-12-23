"use client";

import { CheckCircle2 } from "lucide-react";
import { Panel } from "@/components/ns/panel";
import { ProgressBar } from "@/components/ns/meters";
import { accents, useTheme } from "@/features/shell/use-theme";

export default function ProgressGallery() {
  const { appearance, update } = useTheme();
  return <main className="mx-auto max-w-5xl space-y-5 px-4 py-8">
    <h1 className="text-2xl font-semibold">Transfer and storage states</h1>
    <div className="flex flex-wrap gap-4">
      <label className="grid gap-1 text-sm">
        Palette
        <select className="min-h-12 rounded-lg border border-border bg-surface px-3 capitalize"
          value={appearance.accent} onChange={(event) => update({ accent: event.target.value as typeof appearance.accent })}>
          {accents.map((accent) => <option key={accent} value={accent}>{accent}</option>)}
        </select>
      </label>
      <label className="grid gap-1 text-sm">
        Style
        <select className="min-h-12 rounded-lg border border-border bg-surface px-3 capitalize"
          value={appearance.style} onChange={(event) => update({ style: event.target.value as typeof appearance.style })}>
          <option value="material">Material</option><option value="glass">Glass</option>
        </select>
      </label>
      <label className="grid gap-1 text-sm">
        Theme
        <select className="min-h-12 rounded-lg border border-border bg-surface px-3 capitalize"
          value={appearance.mode} onChange={(event) => update({ mode: event.target.value as typeof appearance.mode })}>
          <option value="light">Light</option><option value="dark">Dark</option><option value="system">System</option>
        </select>
      </label>
    </div>
    <div className="grid gap-4 sm:grid-cols-2">
      <Panel title="Transfers">
        <div className="grid gap-3">
          {([
            ["Queued", undefined, "still"],
            ["Sending", 0.42, "moving"],
            ["Paused", 0.42, "paused"],
            ["Verifying", undefined, "still"],
            ["Finalizing", undefined, "still"],
            ["Failed", 0.36, "still"],
            ["Cancelled", 0.15, "paused"],
          ] as const).map(([label, value, motion]) => <div className="space-y-1" key={label}>
            <p className="text-sm">{label}</p>
            <ProgressBar label={label} value={value} motion={motion} tone={label === "Failed" ? "critical" : "primary"} />
          </div>)}
          <p className="flex items-center gap-2 text-sm"><CheckCircle2 size={18} className="text-primary" /> Completed · Integrity verified</p>
        </div>
      </Panel>
      <Panel title="Storage">
        <div className="grid gap-4">
          {([
            ["Available space", 0.6, "primary", "176 GB free of 440 GB"],
            ["Low space", 0.9, "warning", "44 GB free of 440 GB"],
            ["Critical space", 0.991, "critical", "3.9 GB free of 440 GB"],
          ] as const).map(([label, value, tone, message]) => <div className="space-y-1" key={label}>
            <p className="text-sm font-medium">{label}</p>
            <ProgressBar label={label} value={value} valueText={message} tone={tone} />
            <p className="text-sm text-muted-foreground">{message}</p>
          </div>)}
        </div>
      </Panel>
    </div>
  </main>;
}
