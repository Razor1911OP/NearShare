import { toast } from "sonner";
import { ProgressBar } from "@/components/ns/meters";
import { Action } from "@/components/ns/action";
import { useNearShare, formatBytes } from "../nearshare/store";
import { useTransportContext } from "../nearshare/transport-provider";
import type { HostTransferProgress } from "@nearshare/shared/protocol";

export const transferStateLabel = {
  active: "Transferring", stalled: "Stalled", waiting: "Waiting for sender (paused)", paused: "Paused",
  verifying: "Verifying", abandoned: "Abandoned", cancelled: "Cancelled",
};

export const progressValue = (item: HostTransferProgress) => item.total > 0 ? item.done / item.total : 0;
export const shortFileName = (name: string) => name.length > 48 ? name.slice(0, 27) + "…" + name.slice(-19) : name;

function duration(seconds: number) {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`;
  return `${Math.floor(seconds / 3600)}h ${Math.floor(seconds / 60) % 60}m`;
}

export function LiveTransferRows({ transfers, compact = false }: { transfers: HostTransferProgress[]; compact?: boolean }) {
  const { host, controlTransfer } = useTransportContext();
  const self = useNearShare((state) => state.selfId);
  if (transfers.length === 0) return null;
  return <ul className="grid gap-3">
    {transfers.map((item) => {
      const value = progressValue(item);
      const progress = `${Math.round(value * 100)}% · ${formatBytes(item.done)} of ${formatBytes(item.total)}`;
      const waiting = item.state !== "active" && item.state !== "verifying";
      const canManage = (host || item.senderId === self) && item.state !== "verifying" && item.state !== "cancelled";
      const update = (state: "paused" | "cancelled") => void controlTransfer(item.id, state).catch((error) => toast.error(error.message));
      return <li key={item.id} className="space-y-2 rounded-xl bg-surface-sunken p-3 text-sm">
        <div className="flex flex-wrap justify-between gap-2">
          <strong className="min-w-0 truncate" title={item.name}>{shortFileName(item.name)}</strong>
          <span className={waiting ? "font-semibold text-destructive" : "text-muted-foreground"}>{transferStateLabel[item.state]}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          {progress}{item.speed > 0 ? " · " + formatBytes(item.speed) + "/s" : ""}
          {item.eta !== null ? " · " + duration(item.eta) + " remaining" : ""}
        </p>
        <ProgressBar value={item.state === "verifying" ? undefined : value} label={`Progress for ${item.name}`}
          valueText={progress} tone={item.state === "stalled" ? "warning" : "primary"}
          motion={waiting ? "paused" : item.speed > 0 ? "moving" : "still"} />
        {!compact && <details>
          <summary className="flex min-h-12 cursor-pointer items-center">Transfer details</summary>
          {waiting && Number.isFinite(item.lastActivity) && <p className="text-xs text-muted-foreground">
            Last activity {new Date(item.lastActivity).toLocaleTimeString()}
          </p>}
          <ul className="max-h-32 overflow-auto text-xs text-muted-foreground">
            {item.files.map((file) => <li className="break-words py-1" key={file.path}>{file.name} · {file.chunks}/{file.totalChunks} chunks</li>)}
          </ul>
          {canManage && <div className="mt-2 flex gap-2">
            {item.state === "active" && <Action className="min-h-12" onClick={() => update("paused")}>Pause</Action>}
            {waiting && item.senderId === self && <a className="flex min-h-12 items-center underline" href="#history">Retry from History</a>}
            <Action className="min-h-12" variant="ghost" onClick={() => update("cancelled")}>Cancel</Action>
          </div>}
        </details>}
      </li>;
    })}
  </ul>;
}
