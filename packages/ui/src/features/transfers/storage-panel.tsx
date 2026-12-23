import { useEffect, useState } from "react";
import { Capacitor, registerPlugin } from "@capacitor/core";
import { ExternalLink, FolderOpen, RotateCcw } from "lucide-react";
import { Action } from "@/components/ns/action";
import { Panel } from "@/components/ns/panel";
import { ProgressBar } from "@/components/ns/meters";
import { formatBytes, useNearShare } from "../nearshare/store";
import type { StorageStatus } from "../shell/platform";
import { storagePressure } from "./storage-pressure";
import { CleanupPanel } from "./cleanup-panel";

type Operation = "status" | "change" | "reset" | "open" | "ask" | "restart";
const mobile = registerPlugin<{ configure(options: { operation: Operation; ask?: boolean }): Promise<StorageStatus> }>(
  "NearShareInboxStorage",
);

export function StoragePanel({ visible, transferring }: { visible: boolean; transferring: boolean }) {
  const [available, setAvailable] = useState(false);
  const [info, setInfo] = useState<StorageStatus>();
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  const [refresh, setRefresh] = useState(0);
  const required = useNearShare((state) => state.transfers.reduce((sum, transfer) =>
    transfer.direction === "in" && transfer.state === "active" ? sum + transfer.bytes * (1 - transfer.progress) : sum, 0));
  useEffect(() => {
    if (!visible) return;
    const native = Boolean(window.nearShareDesktop?.storage || Capacitor.isPluginAvailable("NearShareInboxStorage"));
    setAvailable(native);
    if (!native) return;
    let mounted = true;
    const status = window.nearShareDesktop?.storage?.("status") ?? mobile.configure({ operation: "status" });
    void status.then((value) => { if (mounted) setInfo(value); },
      (error: unknown) => { if (mounted) setMessage(error instanceof Error ? error.message : "Storage is unavailable."); });
    return () => { mounted = false; };
  }, [visible, transferring, refresh]);
  if (!visible || !available) return null;

  async function run(operation: Operation, ask?: boolean) {
    setWorking(true);
    setMessage("");
    try {
      const result = await (window.nearShareDesktop?.storage?.(operation, ask) ?? mobile.configure({ operation, ask }));
      setInfo(result);
    } catch (error) {
      setMessage(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': Error: /, "") : "Storage is unavailable.");
    } finally { setWorking(false); }
  }

  const disabled = working || transferring || info?.busy;
  const pending = info?.nextPath && info.nextPath !== info.path ? info.nextPath : undefined;
  const free = info?.free;
  const total = info?.total;
  const measured = free !== undefined && total !== undefined && total > 0 ? { free, total } : undefined;
  const pressure = measured ? storagePressure(measured.free, measured.total, required) : "primary";
  return <Panel title="Storage">
    {message && <p className="mb-2 text-sm text-destructive" role="alert">{message}</p>}
    {!info && !message && <p className="text-sm text-muted-foreground" role="status">Checking storage…</p>}
    {info && <div className="space-y-3">
      <div>
        <p className="text-sm font-semibold">{info.label}</p>
        <p className="mt-1 wrap-anywhere text-sm text-muted-foreground">{info.path}{info.fileSystem && ` · ${info.fileSystem}`}</p>
      </div>
      {measured && <>
        <ProgressBar label="Storage used" value={1 - measured.free / measured.total} tone={pressure}
          valueText={`${formatBytes(measured.free)} free of ${formatBytes(measured.total)}`} />
        <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <span>{formatBytes(measured.free)} free of {formatBytes(measured.total)} · {Math.round(measured.free / measured.total * 100)}% free</span>
          {pressure === "warning" && <span className="rounded-full bg-surface-sunken px-2 py-1 font-semibold text-foreground">Low space</span>}
        </div>
        {pressure === "critical" && <p className="rounded-xl border border-destructive px-3 py-2 text-sm font-semibold text-destructive" role="status">
          {required > measured.free ? "The incoming files need more space. Free up space or change location." : "Storage is nearly full. Free up space or change location."}
        </p>}
      </>}
      {!!info.warnings.length && <ul className="grid gap-1 text-sm text-muted-foreground">{info.warnings.map((warning) => <li key={warning}>{warning}</li>)}</ul>}
      {Capacitor.getPlatform() === "android" && <p className="text-sm text-muted-foreground">In the Android picker, choose or create a subfolder. Android may disable the storage root or Downloads itself.</p>}
      {(transferring || info.busy) && <p className="text-sm" role="status">Wait for active transfers to finish before changing storage.</p>}
      <div className="flex flex-wrap gap-2">
        {info.canChange && <>
          <Action variant="primary" className="min-h-12" disabled={disabled} onClick={() => void run("change")}><FolderOpen size={16} aria-hidden /> Change location</Action>
          <Action className="min-h-12" disabled={disabled} onClick={() => void run("reset")}><RotateCcw size={16} aria-hidden /> Reset to default</Action>
        </>}
        {info.canOpen !== false && <Action className="min-h-12" disabled={working} onClick={() => void run("open")}><ExternalLink size={16} aria-hidden /> Open folder</Action>}
      </div>
      {info.canAsk && <label className="flex min-h-12 items-center gap-2 text-sm">
        <input type="checkbox" checked={info.ask} disabled={disabled}
          onChange={(event) => void run("ask", event.target.checked)} /> Ask where to save each Direct transfer
      </label>}
      {pending && <div className="space-y-2 rounded-2xl bg-surface-sunken p-3 text-sm">
        <p className="wrap-anywhere">After restarting the host, new transfers will use {pending}. Existing files and partial transfers stay in the current inbox.</p>
        <Action className="min-h-12" disabled={disabled} onClick={() => {
          if (window.confirm("Restart hosting and disconnect connected devices?")) void run("restart");
        }}>Restart host</Action>
      </div>}
      <CleanupPanel visible={visible} onDone={() => setRefresh((value) => value + 1)} />
    </div>}
  </Panel>;
}
