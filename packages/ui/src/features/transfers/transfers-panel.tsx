import { useTransportContext } from "../nearshare/transport-provider";
import { useShallow } from "zustand/react/shallow";
import { toast } from "sonner";
import { motion } from "framer-motion";
import {
  ArrowDownToLine,
  ArrowUpFromLine,


  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Download,
  File,
  FileImage,
  Film,
  Music2,
} from "lucide-react";
import { Panel, Chip } from "@/components/ns/panel";
import { ProgressBar } from "@/components/ns/meters";

import { etaFor, formatBytes, useNearShare } from "../nearshare/store";
import { clientSession } from "../nearshare/client-session";
import { getServerBase } from "../nearshare/server-url";
import { canSavePrivateDownload } from "./private-download";
import { saveTransferFile } from "./save-file";
import { compactFileName } from "./active-transfer";

export function TransfersPanel() {
  const { transfers, devices, live, hostName } = useNearShare(useShallow((state) => ({ transfers: state.transfers, devices: state.devices, live: state.live, hostName: state.hostName })));
  const {host}=useTransportContext();
  const active = transfers.find((t) => t.state === "active") ?? transfers[0];
  const base = getServerBase();
  const privateMode = !host && Boolean(clientSession(base)?.sessionKey);
  const rest = transfers.filter((t) => t.id !== active?.id);
  const nameOf = (id: string) =>
    id === "host" ? hostName : (devices.find((d) => d.id === id)?.name ?? "Unknown device");

  if (!active) {
    return (
      <Panel title="Transfers" hint={live ? "Nothing in flight" : "Connect to see transfer history"}>
        <p className="rounded-2xl bg-surface-sunken px-3 py-6 text-center text-xs text-muted-foreground">
          Transfers appear here with live speed, ETA and integrity checks.
        </p>
      </Panel>
    );
  }

  const phase = active.state === "active" ? active.phase ?? "sending" : active.state;
  const pending = phase === "queued" || phase === "verifying" || phase === "finalizing";
  const completed = active.state === "done";
  const files = active.files ?? [];
  const percent = Math.round(active.progress * 100);
  return (
    <Panel title="Transfers" tone="raised">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {active.direction === "out" ? (
              <ArrowUpFromLine className="h-3.5 w-3.5 shrink-0 text-primary" />
            ) : (
              <ArrowDownToLine className="h-3.5 w-3.5 shrink-0 text-primary" />
            )}
            <p className="truncate text-sm font-semibold" title={active.fileName}>{compactFileName(active.fileName)}</p>
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {active.direction === "out" ? "to" : "from"} {nameOf(active.deviceId)} ·{" "}
            {completed ? formatBytes(active.bytes) : `${formatBytes(active.bytes * active.progress)} of ${formatBytes(active.bytes)}`}
          </p>
          <div className="mt-3 flex justify-between text-sm font-medium capitalize">
            <span>{completed ? "Completed" : phase}</span>
            {!pending && !completed && <span>{percent}%</span>}
          </div>
          {!completed && <div className="mt-2">
            <ProgressBar value={pending ? undefined : active.progress}
              valueText={pending ? phase : `${percent} percent, ${formatBytes(active.bytes * active.progress)} of ${formatBytes(active.bytes)}`}
              tone={phase === "failed" ? "critical" : "primary"}
              motion={phase === "paused" || phase === "cancelled" ? "paused" : active.speedMbps > 0 ? "moving" : "still"} />
          </div>}

          <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            {active.state === "active" && active.speedMbps > 0 && <>
              <Metric label="Speed" value={`${active.speedMbps.toFixed(1)} Mb/s`} />
              <Metric label="ETA" value={etaFor(active)} />
            </>}
            <Metric
              label="Link"
              value={devices.find((d) => d.id === active.deviceId)?.link ?? "LAN"}
            />
            <Metric label="Channel" value={active.encryption} />
          </dl>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <span className="ns-mode">{active.direct?"Direct":"Standard"}</span>
            <Chip tone="primary">
              <ShieldCheck className="h-3 w-3" /> {active.encryption}
            </Chip>
            {active.verified && (
              <Chip tone="primary">
                <CheckCircle2 className="ns-check h-3 w-3" /> Integrity verified
              </Chip>
            )}
            {active.state === "failed" && (
              <Chip tone="signal">
                <AlertTriangle className="h-3 w-3" /> {active.error ?? "Failed"}
              </Chip>
            )}
            {(phase === "failed" || phase === "paused") && <a href="#history" className="flex min-h-12 items-center text-sm font-semibold underline">Open transfer history</a>}
          </div>

          {completed && privateMode && !canSavePrivateDownload() && files.length ? (
            <p className="mt-3 text-xs">Open the NearShare app to save Private downloads.</p>
          ) : completed && files.length > 0 && (
            <details className="mt-3 rounded-xl border border-border bg-surface-sunken px-3">
            <summary className="cursor-pointer py-3 text-sm font-semibold">
              <span className="inline-flex flex-wrap items-center gap-2">
                {files.length} of {active.fileCount ?? files.length} files
                <span className="w-20"><ProgressBar label="Files completed" value={files.length / (active.fileCount || files.length)} /></span>
              </span>
            </summary>
            <ul className="divide-y divide-border">
              {files.map((f) => {
                const kind = f.mimeType?.split("/")[0];
                const Icon = kind === "image" ? FileImage : kind === "video" ? Film : kind === "audio" ? Music2 : File;
                return (
                <li key={f.relativePath} className="flex min-h-12 items-center justify-between gap-2">
                  <Icon size={16} className="shrink-0 text-primary" aria-hidden />
                  <p className="min-w-0 flex-1 truncate text-sm" title={f.originalName}>{compactFileName(f.originalName)} <span className="text-xs text-muted-foreground">· {formatBytes(f.bytes)}</span></p>
                  {active.at && <time className="hidden shrink-0 text-xs text-muted-foreground sm:inline" dateTime={active.at}>
                    {new Date(active.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}
                  </time>}
                  {!active.direct && active.uploadId && (
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        await saveTransferFile(active.uploadId!, f,host?.token);
                      } catch (error) {
                        if (!(error instanceof DOMException && error.name === "AbortError")) {
                          toast.error(error instanceof Error ? error.message : "Download failed");
                        }
                      }
                    }}
                    className="inline-flex min-h-12 shrink-0 items-center gap-1.5 rounded-xl px-2.5 text-sm hover:bg-accent hover:text-accent-foreground"
                    aria-label={`Save ${f.originalName}`}
                  >
                    <Download className="h-3 w-3 shrink-0" />
                    Save
                  </button>)}
                </li>
                );
              })}
            </ul>
            </details>
          )}
        </div>
      </div>

      {rest.length > 0 && (
        <ul className="mt-5 space-y-3 border-t border-border pt-4">
          {rest.slice(0, 8).map((t) => (
            <motion.li
              key={t.id}
              layout
              className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3"
            >
              <div className="min-w-0">
                <p className="truncate text-xs font-medium" title={t.fileName}>{compactFileName(t.fileName)}</p>
                {t.state !== "done" && <div className="mt-1.5">
                  <ProgressBar value={["queued", "verifying", "finalizing"].includes(t.phase ?? "") && t.state === "active" ? undefined : t.progress}
                    label={`Progress for ${t.fileName}`} tone={t.state === "failed" ? "critical" : "primary"}
                    motion={t.state === "paused" || t.state === "cancelled" ? "paused" : t.speedMbps > 0 ? "moving" : "still"} />
                </div>}
              </div>
              <span className="text-numeric shrink-0 text-xs text-muted-foreground">
                {t.state === "done" ? "Completed" : t.state !== "active" ? t.state
                  : `${Math.round(t.progress * 100)}%${t.speedMbps > 0 ? ` · ${t.speedMbps.toFixed(1)} Mb/s` : ""}`}
              </span>
            </motion.li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-[0.62rem] uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd className="text-numeric mt-0.5 truncate text-sm font-medium">{value}</dd>
    </div>
  );
}
