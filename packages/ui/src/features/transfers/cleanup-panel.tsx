import { useEffect, useState } from "react";
import { Action } from "@/components/ns/action";
import { useTransportContext } from "../nearshare/transport-provider";
import { hostFetch } from "../nearshare/use-transport";
import { formatBytes } from "../nearshare/store";
import { inboxAction, nativeInbox } from "./direct";

type Rules = { autoClean: boolean; abandonHours: number; retentionDays: number };
type CleanupResult = {
  reclaimed?: number;
  rules: Rules;
  entries: { id: string; name: string; bytes: number; expires: number; eligible: boolean }[];
  recent: { id: string; name: string; reclaimed: number; status: string }[];
};

export function CleanupPanel({ visible, onDone }: { visible: boolean; onDone: () => void }) {
  const { host } = useTransportContext();
  const token = host?.token;
  const [opened, setOpened] = useState(false);
  const [status, setStatus] = useState<CleanupResult>();
  const [working, setWorking] = useState(false);
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!visible || !opened || (!token && !nativeInbox())) return;
    const controller = new AbortController();
    const read = token ? hostFetch(token, "/api/admin/cleanup", { signal: controller.signal })
      .then(async (response) => {
        if (response.ok) setStatus(await response.json());
        else setMessage("Cleanup is unavailable on this host.");
      }) : inboxAction({ op: "cleanup" }).then((value) => {
        if (!controller.signal.aborted) setStatus(value as unknown as CleanupResult);
      });
    void read.catch(() => { if (!controller.signal.aborted) setMessage("Could not check partial transfers."); });
    return () => controller.abort();
  }, [opened, token, visible]);
  if (!token && !nativeInbox()) return null;

  async function save(body: { rules?: Partial<Rules>; confirmed?: true }) {
    setWorking(true);
    setMessage("");
    try {
      const response = token ? await hostFetch(token, "/api/admin/cleanup", {
        method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      }) : undefined;
      const result = response ? await response.json() : await inboxAction({ op: "cleanup", ...body });
      if (response && !response.ok) throw Error(result.error || "Could not update cleanup.");
      setStatus(result);
      if (body.confirmed) {
        setMessage(`Reclaimed ${formatBytes(result.reclaimed ?? 0)}.`);
        onDone();
      }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not update cleanup."); }
    finally { setWorking(false); }
  }

  return <details onToggle={(event) => setOpened(event.currentTarget.open)} className="rounded-xl border border-border px-3">
    <summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold">Clean up partial transfers</summary>
    <div className="space-y-2 pb-3 text-sm">
      {message && <p role="status">{message}</p>}
      {!status && !message && <p role="status">Checking for stale transfers…</p>}
      {status && <>
        <p className="text-muted-foreground">Verified inbox files stay available. Expired partials can no longer be resumed.</p>
        <label className="flex min-h-12 items-center gap-2">
          <input type="checkbox" checked={status.rules.autoClean} disabled={working} onChange={(event) => {
            const autoClean = event.target.checked;
            if (!autoClean || window.confirm("Automatically delete NearShare’s expired partial transfer files?")) void save({ rules: { autoClean } });
          }} /> Automatically clean expired partials
        </label>
        <label className="flex min-h-12 items-center justify-between gap-3">
          Mark abandoned after
          <select className="min-h-12 rounded-lg border border-border bg-surface px-2" disabled={working} value={status.rules.abandonHours}
            onChange={(event) => void save({ rules: { abandonHours: Number(event.target.value) } })}>
            {[12, 24, 48, 72].map((hours) => <option key={hours} value={hours}>{hours} hours</option>)}
          </select>
        </label>
        <label className="flex min-h-12 items-center justify-between gap-3">
          Keep abandoned data for
          <select className="min-h-12 rounded-lg border border-border bg-surface px-2" disabled={working} value={status.rules.retentionDays}
            onChange={(event) => void save({ rules: { retentionDays: Number(event.target.value) } })}>
            {[3, 7, 14, 30].map((days) => <option key={days} value={days}>{days} days</option>)}
          </select>
        </label>
        {status.entries.length ? <ul className="divide-y divide-border">
          {status.entries.map((entry) => <li key={entry.id} className="min-h-12 py-2">
            <p className="truncate font-medium" title={entry.name}>{entry.name} · {formatBytes(entry.bytes)}</p>
            <p className="text-xs text-muted-foreground">{entry.eligible ? "Expired · Ready to remove"
              : `Resumable in History · Expires ${new Date(entry.expires).toLocaleString()}`}</p>
          </li>)}
        </ul> : <p className="text-muted-foreground">No stale partial transfers.</p>}
        <Action className="min-h-12" disabled={working || !status.entries.some(({ eligible }) => eligible)} onClick={() => {
          if (window.confirm("Remove the listed expired partial files?")) void save({ confirmed: true });
        }}>Clean up now</Action>
        {status.recent.length > 0 && <details>
          <summary className="min-h-12 content-center">Cleanup history</summary>
          <ul className="grid gap-1">{status.recent.slice(-8).reverse().map((record) => <li key={record.id}>
            {record.name} · {record.status} · {formatBytes(record.reclaimed)} reclaimed
          </li>)}</ul>
        </details>}
      </>}
    </div>
  </details>;
}
