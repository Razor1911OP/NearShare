"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDownLeft, ArrowUpRight, History, X } from "lucide-react";
import { toast } from "sonner";
import { Pill, Skeleton } from "../shell/app-frame";
import { Action } from "@/components/ns/action";
import { formatBytes, useNearShare } from "../nearshare/store";
import { LiveTransferRows } from "../transfers/live-transfer";
import { deleteHistoryEntry, loadHistory, setHistoryPreferences, useHistory, type HistoryEntry, type HistoryStatus } from "./history";

const statuses: HistoryStatus[] = ["Queued", "Sending", "Paused", "Completed", "Failed", "Cancelled"];
const directions = ["All", "Sent", "Received"] as const;
const rowHeight = 64;
const viewHeight = 384;
const label = (entry: HistoryEntry) => entry.files.length === 1 ? entry.files[0]?.originalName : `${entry.files.length} files`;
const day = (entry: HistoryEntry) => new Date(entry.finishedAt ?? entry.startedAt).toLocaleDateString(undefined, { dateStyle: "full" });
const field = "min-h-12 min-w-0 rounded-xl border border-border-strong bg-surface-sunken px-3 text-base";

export function HistoryPanel({ onResend, onDownload, onReveal, onLocate }: {
  onResend?: (entry: HistoryEntry) => void;
  onDownload?: (entry: HistoryEntry, index: number) => Promise<void>;
  onReveal?: (entry: HistoryEntry, index: number) => Promise<void>;
  onLocate?: (entry: HistoryEntry, index: number) => Promise<void>;
}) {
  const { entries, preferences, state, error } = useHistory();
  const live = useNearShare((value) => value.liveTransfers);
  const [direction, setDirection] = useState<typeof directions[number]>("All");
  const [search, setSearch] = useState("");
  const [device, setDevice] = useState("");
  const [status, setStatus] = useState("");
  const [ascending, setAscending] = useState(false);
  const [selected, setSelected] = useState<HistoryEntry>();
  const [scroll, setScroll] = useState(0);
  const list = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => { void loadHistory(); }, []);
  const devices = useMemo(() => [...new Set(entries.map((entry) => entry.device))].sort((a, b) => a.localeCompare(b)), [entries]);
  const rows = useMemo(() => {
    const needle = search.trim().toLocaleLowerCase();
    const matches = entries.filter((entry) => (direction === "All" || entry.direction === direction) &&
      (!device || entry.device === device) && (!status || entry.status === status) &&
      (!needle || entry.files.some((file) => file.originalName.toLocaleLowerCase().includes(needle) || file.relativePath.toLocaleLowerCase().includes(needle))));
    matches.sort((a, b) => ((a.finishedAt ?? a.startedAt) - (b.finishedAt ?? b.startedAt)) * (ascending ? 1 : -1));
    const result: ({ day: string } | { entry: HistoryEntry })[] = [];
    let previousDay = "";
    for (const entry of matches) {
      const date = day(entry);
      if (date !== previousDay) { previousDay = date; result.push({ day: date }); }
      result.push({ entry });
    }
    return result;
  }, [ascending, device, direction, entries, search, status]);
  const first = Math.max(0, Math.min(rows.length - 1, Math.floor(scroll / rowHeight) - 3));
  const last = Math.min(rows.length, first + Math.ceil(viewHeight / rowHeight) + 8);

  useEffect(() => {
    list.current?.scrollTo({ top: 0 });
    setScroll(0);
  }, [ascending, device, direction, search, status]);

  const settings = (value: Parameters<typeof setHistoryPreferences>[0], clear = false) =>
    void setHistoryPreferences(value, clear).catch(() => toast.error("Could not save history settings."));
  const details = (entry: HistoryEntry) => {
    setSelected(entry);
    dialog.current?.showModal();
  };

  return <section className="surface-panel min-w-0 space-y-4 rounded-3xl p-4 sm:p-6" aria-labelledby="history-title">
    <div className="flex items-center gap-3">
      <History aria-hidden className="size-6 shrink-0 text-primary" />
      <h2 id="history-title" className="text-xl font-semibold">File history</h2>
    </div>
    {live.some((item) => item.state !== "cancelled") && <div>
      <h3 className="mb-2 text-sm font-semibold">Live and resumable transfers</h3>
      <LiveTransferRows transfers={live.filter((item) => item.state !== "cancelled")} />
    </div>}
    {state === "loading" && <Skeleton />}
    {state === "error" && <div role="alert" className="space-y-2">
      <p className="text-sm text-destructive">{error || "History storage is unavailable."}</p>
      <Action className="min-h-12" onClick={() => void loadHistory()}>Try again</Action>
    </div>}
    {state !== "loading" && <details>
      <summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold">History privacy</summary>
      <p className="mb-2 text-sm text-muted-foreground">File names and transfer details are stored on this device.</p>
      <label className="flex min-h-12 items-center gap-2"><input type="checkbox" checked={preferences.enabled} onChange={(event) => {
        if (!event.target.checked && !window.confirm("Turn history off and clear the entries stored on this device?")) return;
        settings({ enabled: event.target.checked });
      }} /> Keep file history</label>
      <label className="flex min-h-12 items-center gap-2"><input type="checkbox" checked={preferences.clearOnLeave}
        disabled={!preferences.enabled} onChange={(event) => settings({ clearOnLeave: event.target.checked })} /> Clear on leave</label>
      <label className="grid gap-1 text-sm">Auto-clear
        <select className={field} value={preferences.days} disabled={!preferences.enabled} onChange={(event) => {
          const days = Number(event.target.value);
          if (days && !window.confirm(`Clear history older than ${days} days?`)) return;
          settings({ days });
        }}>
          <option value={0}>Never</option><option value={7}>7 days</option><option value={30}>30 days</option><option value={90}>90 days</option>
        </select>
      </label>
      {!!entries.length && <Action className="mt-2 min-h-12" onClick={() => {
        if (window.confirm("Clear all local history? Your files will stay where they are.")) settings({}, true);
      }}>Clear all</Action>}
    </details>}
    {!preferences.enabled ? <p className="text-sm text-muted-foreground">File history is off.</p> : state !== "loading" && <>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Direction">
        {directions.map((value) => <Action key={value} className="ns-segment min-h-12" aria-pressed={value === direction}
          variant="ghost" onClick={() => setDirection(value)}>{value===direction && <Pill id="history-direction"/>}{value}</Action>)}
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
        <input className={field} type="search" aria-label="Search file names" placeholder="Search file names" value={search} onChange={(event) => setSearch(event.target.value)} />
        <select className={field} aria-label="Filter by device" value={device} onChange={(event) => setDevice(event.target.value)}>
          <option value="">All devices</option>{devices.map((name) => <option key={name}>{name}</option>)}
        </select>
        <select className={field} aria-label="Filter by status" value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All statuses</option>{statuses.map((value) => <option key={value}>{value}</option>)}
        </select>
        <select className={field} aria-label="Sort history" value={ascending ? "oldest" : "newest"} onChange={(event) => setAscending(event.target.value === "oldest")}>
          <option value="newest">Newest first</option><option value="oldest">Oldest first</option>
        </select>
      </div>
      {rows.length === 0 ? <p className="rounded-xl bg-surface-sunken p-4 text-sm text-muted-foreground">
        {entries.length ? "No transfers match these filters." : "Files you send and receive will appear here."}
      </p> : <div ref={list} className="history-list rounded-xl border border-border" tabIndex={0} aria-label="Transfer history"
        style={{ maxHeight: viewHeight }} onScroll={(event) => setScroll(event.currentTarget.scrollTop)}>
        <div aria-hidden style={{ height: first * rowHeight }} />
        {rows.slice(first, last).map((item) => "day" in item
          ? <h3 key={item.day} className="flex items-end px-3 pb-2 text-sm font-semibold" style={{ height: rowHeight }}>{item.day}</h3>
          : <button key={item.entry.id} type="button" className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 border-t border-border px-3 text-start hover:bg-surface-sunken"
            onClick={() => details(item.entry)} style={{ height: rowHeight }}>
            {item.entry.direction === "Sent" ? <ArrowUpRight aria-hidden size={17} /> : <ArrowDownLeft aria-hidden size={17} />}
            <span className="min-w-0"><strong className="block truncate text-sm">{label(item.entry)}</strong>
              <span className="block truncate text-xs text-muted-foreground">{item.entry.device} · {formatBytes(item.entry.bytes)}</span></span>
            <span className="text-xs">{item.entry.status}</span>
          </button>)}
        <div aria-hidden style={{ height: (rows.length - last) * rowHeight }} />
      </div>}
    </>}
    <dialog ref={dialog} className="appearance-dialog" aria-labelledby="history-details">
      {selected && <>
        <div className="flex items-center justify-between gap-2">
          <h3 id="history-details" className="wrap-anywhere text-lg font-semibold">{label(selected)}</h3>
          <form method="dialog"><button className="appearance-trigger" aria-label="Close transfer details"><X size={18} aria-hidden /></button></form>
        </div>
        <dl className="my-3 grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-sm">
          {[
            ["Status", selected.status], ["Direction", selected.direction], ["Device", selected.device], ["Host", selected.host],
            ["Started", new Date(selected.startedAt).toLocaleString()], ["Finished", selected.finishedAt ? new Date(selected.finishedAt).toLocaleString() : "—"],
            ["Mode", selected.mode ?? "Unknown"], ["Size", formatBytes(selected.bytes)], ["Transfer ID", selected.id],
            ["Integrity", selected.verified ? "SHA-256 matched" : "Unverified"],
            ...(selected.speedMbps ? [["Last measured speed", `${selected.speedMbps} Mb/s`]] : []),
            ...(selected.error ? [["Error", selected.error]] : []),
          ].map(([key, value]) => <div className="contents" key={key}><dt className="font-medium">{key}</dt><dd className="wrap-anywhere">{value}</dd></div>)}
        </dl>
        <ul className="mb-3 grid gap-2">
          {selected.files.map((file, index) => <li key={file.relativePath} className="grid gap-1 rounded-xl bg-surface-sunken p-2 text-sm">
            <span className="wrap-anywhere">{file.relativePath}</span>
            <span className="text-xs text-muted-foreground">{file.mimeType} · {formatBytes(file.bytes)}</span>
            {selected.direction === "Received" && selected.status === "Completed" && <div className="flex flex-wrap gap-2">
              {onReveal && <Action className="min-h-12" onClick={() => void onReveal(selected, index).catch((error: Error) => toast.error(error.message))}>Open saved file</Action>}
              {onLocate && <Action className="min-h-12" onClick={() => void onLocate(selected, index).catch((error: Error) => toast.error(error.message))}>Locate file</Action>}
              {onDownload && (!selected.localHost || !onReveal) && <Action className="min-h-12" onClick={() => void onDownload(selected, index).catch((error: Error) => toast.error(error.message))}>Download file</Action>}
            </div>}
          </li>)}
        </ul>
        <div className="flex flex-wrap gap-2">
          {selected.direction === "Sent" && onResend && ["Completed", "Failed", "Paused"].includes(selected.status) && <Action className="min-h-12" variant="primary" onClick={() => {
            dialog.current?.close(); onResend(selected);
          }}>{selected.status === "Completed" ? "Resend" : "Retry transfer"}</Action>}
          <Action className="min-h-12" onClick={async () => {
            try {
              await navigator.clipboard.writeText(`${label(selected)}\n${selected.direction} · ${selected.status}\n${selected.device}\nTransfer ID: ${selected.id}`);
              toast.success("Details copied.");
            } catch { toast.error("Clipboard access is unavailable."); }
          }}>Copy details</Action>
          <Action className="min-h-12" onClick={() => {
            if (window.confirm("Delete this history entry? Your files will stay where they are.")) {
              void deleteHistoryEntry(selected.id).then(() => dialog.current?.close(), () => toast.error("Could not delete the entry."));
            }
          }}>Delete entry</Action>
        </div>
      </>}
    </dialog>
  </section>;
}
