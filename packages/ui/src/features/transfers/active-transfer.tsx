import { useId, useState, type CSSProperties } from "react";
import { ArrowDown, ArrowUp, ChevronDown } from "lucide-react";
import { useShallow } from "zustand/react/shallow";
import { Action } from "@/components/ns/action";
import { etaFor, formatBytes, useNearShare } from "../nearshare/store";
import type { Transfer } from "../nearshare/types";
import { canStopUpload, stopUpload } from "./transfer-controls";

const labels = {
  queued: "Starting",
  sending: "Sending",
  receiving: "Receiving",
  verifying: "Verifying",
  finalizing: "Finalizing",
};
const status = (transfer: Transfer) =>
  transfer.phase ? labels[transfer.phase] : transfer.direction === "in" ? "Receiving" : "Sending";

export function ActiveTransfer() {
  const active = useNearShare(
    useShallow((state) => state.transfers.filter((transfer) => transfer.state === "active")),
  );
  const [stopping, setStopping] = useState<string>();
  const [expanded,setExpanded]=useState(false);
  const detailsId=useId();
  if (!active.length) return null;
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
    <section className="ns-active-transfer" aria-label="Active transfers">
      <button type="button" className="ns-transfer-toggle" aria-expanded={expanded} aria-controls={detailsId} onClick={()=>setExpanded(!expanded)}>
        <span className="grid size-9 shrink-0 place-items-center rounded-full bg-primary-soft text-primary">
          {active[0]?.direction === "out" ? (
            <ArrowUp size={18} aria-hidden />
          ) : (
            <ArrowDown size={18} aria-hidden />
          )}
        </span>
        <span className="min-w-0 flex-1">
          <strong className="block truncate text-sm">
            {active.length === 1 ? active[0]!.fileName : totalFiles + " files"}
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
      <div
        className="ns-transfer-track"
        role="progressbar"
        aria-label="Active transfer progress"
        aria-valuenow={pending ? undefined : percent}
        data-pending={pending}
      >
        <span className="ns-transfer-fill" style={{ "--progress": progress } as CSSProperties} />
      </div>
      <ul id={detailsId} hidden={!expanded} className="mt-2 divide-y divide-border text-sm">
        {active.map((row) => (
          <li key={row.id} className="min-w-0 space-y-2 py-3">
            <div className="flex justify-between gap-3">
              <span className="break-all font-semibold">{row.fileName}</span>
              <span className="shrink-0 text-xs text-muted-foreground">
                {row.direct ? "Direct" : "Standard"} · {row.encryption}
              </span>
            </div>
            <p className="text-xs text-muted-foreground">
              {status(row)} · {formatBytes(row.bytes)} · {etaFor(row)} remaining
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
                  disabled={row.id === stopping}
                  onClick={() => {
                    setStopping(row.id);
                    stopUpload(row.id, "pause");
                  }}
                >
                  Pause
                </Action>
                <Action
                  className="min-h-12"
                  variant="ghost"
                  disabled={row.id === stopping}
                  onClick={() => {
                    setStopping(row.id);
                    stopUpload(row.id, "cancel");
                  }}
                >
                  Cancel
                </Action>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
