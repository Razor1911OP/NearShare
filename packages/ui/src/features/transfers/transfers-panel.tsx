import { useShallow } from "zustand/react/shallow";
import { toast } from "sonner";
import { nativeDownload } from "../files/native-files";
import { motion } from "framer-motion";
import {
  ArrowDownToLine,
  ArrowUpFromLine,


  ShieldCheck,
  CheckCircle2,
  AlertTriangle,
  Download,
} from "lucide-react";
import { Panel, Chip } from "@/components/ns/panel";
import { ProgressRing, ProgressBar } from "@/components/ns/meters";

import { etaFor, formatBytes, useNearShare } from "../nearshare/store";
import { downloadUrl } from "../nearshare/upload";
import { clientSession } from "../nearshare/client-session";
import { getServerBase } from "../nearshare/server-url";
import { canSavePrivateDownload, savePrivateDownload } from "./private-download";

export function TransfersPanel() {
  const { transfers, devices, live, hostName } = useNearShare(useShallow((state) => ({ transfers: state.transfers, devices: state.devices, live: state.live, hostName: state.hostName })));
  const active = transfers.find((t) => t.state === "active") ?? transfers[0];
  const base = getServerBase();
  const privateMode = Boolean(clientSession(base)?.sessionKey);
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

  return (
    <Panel title="Transfers" hint="Chunked, resumable, verified" tone="raised">
      <div className="flex flex-col gap-5 sm:flex-row sm:items-center">
        <ProgressRing
          value={active.progress}
          sub={active.state === "active" ? "in flight" : active.state}
        />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            {active.direction === "out" ? (
              <ArrowUpFromLine className="h-3.5 w-3.5 shrink-0 text-primary" />
            ) : (
              <ArrowDownToLine className="h-3.5 w-3.5 shrink-0 text-positive" />
            )}
            <p className="truncate text-sm font-semibold">{active.fileName}</p>
          </div>
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {active.direction === "out" ? "to" : "from"} {nameOf(active.deviceId)} ·{" "}
            {formatBytes(active.bytes)}
          </p>

          <dl className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Metric label="Speed" value={active.speedMbps ? `${active.speedMbps} Mb/s` : "—"} />
            <Metric label="ETA" value={etaFor(active)} />
            <Metric
              label="Link"
              value={devices.find((d) => d.id === active.deviceId)?.link ?? "LAN"}
            />
            <Metric label="Channel" value={active.encryption} />
          </dl>

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <Chip tone="primary">
              <ShieldCheck className="h-3 w-3" /> {active.encryption}
            </Chip>
            {active.verified && (
              <Chip tone="positive">
                <CheckCircle2 className="h-3 w-3" /> Integrity verified
              </Chip>
            )}
            {active.state === "failed" && (
              <Chip tone="signal">
                <AlertTriangle className="h-3 w-3" /> {active.error ?? "Failed"}
              </Chip>
            )}
          </div>

          {privateMode && !canSavePrivateDownload() && active.files?.length ? (
            <p className="mt-3 text-xs">Open the NearShare app to save Private downloads.</p>
          ) : active.uploadId && active.files && active.files.length > 0 && (
            <ul className="mt-3 flex flex-wrap gap-2">
              {active.files.map((f) => (
                <li key={f.relativePath}>
                  <button
                    type="button"
                    onClick={async () => {
                      try {
                        if (privateMode) {
                          if (await savePrivateDownload(base, active.uploadId!, f)) toast.success("Private download saved");
                          return;
                        }
                        const url = await downloadUrl(active.uploadId!, f.relativePath);
                        const task = nativeDownload(url, f.originalName);
                        if (task) { await task; toast.success("Download started"); }
                        else if (window.nearShareVault?.download) await window.nearShareVault.download(new URL(url, location.href).href);
                        else window.location.assign(url);
                      } catch (error) {
                        if (!(error instanceof DOMException && error.name === "AbortError")) {
                          toast.error(error instanceof Error ? error.message : "Download failed");
                        }
                      }
                    }}
                    className="inline-flex max-w-[14rem] items-center gap-1.5 rounded-xl bg-surface-sunken px-2.5 py-1.5 text-[0.7rem] hover:bg-accent hover:text-accent-foreground"
                  >
                    <Download className="h-3 w-3 shrink-0" />
                    <span className="truncate">{f.originalName}</span>
                  </button>
                </li>
              ))}
            </ul>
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
                <p className="truncate text-xs font-medium">{t.fileName}</p>
                <div className="mt-1.5">
                  <ProgressBar value={t.progress} />
                </div>
              </div>
              <span className="text-numeric shrink-0 text-xs text-muted-foreground">
                {t.state === "done"
                  ? "done"
                  : t.state === "failed"
                    ? "failed"
                    : `${Math.round(t.progress * 100)}%`}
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
