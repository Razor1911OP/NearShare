import { useId, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { Action } from "@/components/ns/action";
import { ProgressBar } from "@/components/ns/meters";
import { etaFor, formatBytes, useNearShare } from "../nearshare/store";
import type { Transfer } from "../nearshare/types";
import { canStopUpload, stopUpload } from "./transfer-controls";
import { LiveTransferRows, shortFileName } from "./live-transfer";

const labels = {
  queued: "Starting",
  sending: "Sending",
  receiving: "Receiving",
  verifying: "Verifying",
  finalizing: "Finalizing",
};
const status = (transfer: Transfer) =>
  transfer.phase ? labels[transfer.phase] : transfer.direction === "in" ? "Receiving" : "Sending";

export const compactFileName = shortFileName;

export function ActiveTransfer() {
  const active = useNearShare(
    useShallow((state) => state.transfers.filter((transfer) => transfer.state === "active")),
  );
  const [expanded,setExpanded]=useState(false);
  const detailsId=useId();
  const progressRows = useNearShare((state) => state.liveTransfers);
  const remote = progressRows.filter((row) => row.state !== "cancelled" && row.state !== "abandoned" && !active.some((item) => item.uploadId === row.id));
  if (!active.length) return remote.length ? <section id="live-transfer-summary" className="ns-active-transfer" aria-label="Active transfers" tabIndex={-1}>
    <LiveTransferRows transfers={remote.slice(0, 3)} />
  </section> : null;
  const bytes = active.reduce((n, row) => n + row.bytes, 0);
  const progress =
    bytes === 0 ? 0 : active.reduce((n, row) => n + row.bytes * row.progress, 0) / bytes;
  const pending = active.every((row) =>
    ["queued", "verifying", "finalizing"].includes(row.phase ?? ""),
  );
  const percent = Math.round(progress * 100);
  const speed = active.reduce((n, row) => n + row.speedMbps, 0);
  const totalFiles = active.reduce((n, row) => n + (row.fileCount ?? row.files?.length ?? 1), 0);
  return (
    <section id="live-transfer-summary" tabIndex={-1} className="ns-active-transfer" aria-label="Active transfers">
      <button type="button" className="ns-transfer-toggle" aria-expanded={expanded} aria-controls={detailsId} onClick={()=>setExpanded(!expanded)}>
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft text-primary">
          {active[0]?.direction === "out" ? (
            <ArrowUp size={18} aria-hidden />
          ) : (
            <ArrowDown size={18} aria-hidden />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block truncate text-sm" title={active.length === 1 ? active[0]!.fileName : undefined}>
            {active.length === 1 ? compactFileName(active[0]!.fileName) : totalFiles + " files"}
          </strong>
          <span className="text-xs text-muted-foreground">
            {active.length === 1 ? status(active[0]!) : active.length + " active transfers"}
            {speed > 0 && !pending && " · " + speed.toFixed(1) + " Mb/s"}
          </span>
        </span>
        {!pending && (
          <span className="shrink-0 text-sm font-semibold tabular-nums">{percent}%</span>
        )}
        <ChevronDown className="shrink-0" size={17} aria-hidden />
      </button>
      <ProgressBar label="Active transfer progress" value={pending ? undefined : progress}
        valueText={pending ? status(active[0]!) : `${percent} percent, ${formatBytes(progress * bytes)} of ${formatBytes(bytes)}`}
        motion={speed > 0 ? "moving" : "still"} />
      <ul id={detailsId} hidden={!expanded} className="mt-2 divide-y divide-border text-sm">
        {active.map((row) => (
          <li key={row.id} className="min-w-0 space-y-2 py-3">
            <div className="flex justify-between gap-3">
              <span className="min-w-0 truncate font-semibold" title={row.fileName}>{compactFileName(row.fileName)}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {row.direct ? "Direct" : "Standard"} · {row.encryption}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {status(row)} · {formatBytes(row.bytes * row.progress)} of {formatBytes(row.bytes)}
              {row.speedMbps > 0 && ` · ${row.speedMbps.toFixed(1)} Mb/s · ${etaFor(row)} remaining`}
            </p>
            {(row.files?.length ?? 0) > 1 && (
              <ul className="max-h-36 overflow-auto text-xs">
                {row.files?.map((file) => (
                  <li key={file.relativePath} className="break-all py-1">
                    {file.relativePath} · {formatBytes(file.bytes)}
                  </li>
                ))}
              </ul>
            )}
            {row.phase !== "finalizing" && canStopUpload(row.id) && (
              <div className="flex gap-2">
                <Action
                  className="min-h-12"
                  onClick={() => stopUpload(row.id, "pause")}
                >
                  Pause
                </Action>
                <Action
                  className="min-h-12"
                  variant="ghost"
                  onClick={() => stopUpload(row.id, "cancel")}
                >
                  Cancel
                </Action>
              </div>
            )}
          </li>
        ))}
      </ul>
      {remote.length > 0 && <div className="mt-2"><LiveTransferRows transfers={remote.slice(0, 3)} /></div>}
    </section>
  );
}
