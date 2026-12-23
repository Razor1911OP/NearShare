"use client";

import { useCallback, useEffect, useId, useRef, useState } from "react";
import { ChevronDown, ClipboardCopy, Laptop, QrCode, Radio, Send, Share2, X } from "lucide-react";
import { Action } from "@/components/ns/action";
import { Panel } from "@/components/ns/panel";
import { ProgressBar } from "@/components/ns/meters";
import { Toaster } from "@/components/ui/sonner";
import { DeviceCard } from "../devices/device-card";
import { clearHistoryOnLeave } from "../history/history";
import { formatBytes, useNearShare } from "../nearshare/store";
import { TransportProvider } from "../nearshare/transport-provider";
import { hostFetch, type HostIdentity } from "../nearshare/use-transport";
import { FileInbox } from "../transfers/inbox";
import { TransfersPanel } from "../transfers/transfers-panel";
import { LiveTransferRows } from "../transfers/live-transfer";
import { Workspace, type DevicesActions } from "./workspace";
import type { HostUpload } from "@nearshare/shared/protocol";

type HostState = {
  code: string;
  expiresAt: number;
  lanUrl: string;
  port: number;
  networkName?: string;
  addresses: string[];
  inbox: string;
  approval: boolean;
  privatePairing: boolean;
  privateAvailable?: boolean;
  direct: boolean;
  pending: { id: string; device: { name: string } }[];
  devices: { id: string; name: string; online: boolean; lastSeenAt?: string }[];
  deviceNames?: { style: string; autoRemove: boolean };
  transfers: { id: string; sender: string; updatedAt: string; files: { name: string; received: number; total: number; receivedBytes: number; bytes: number }[] }[];
  portFallback?: { preferred: number; bound: number };
  storageBusy?: boolean;
};
type Invite = { qr: string; url: string };
type HostRequest = <T>(path: string, init?: RequestInit) => Promise<T>;
const incomingBusy = (host?: HostState) =>
  Boolean(host?.storageBusy || host?.transfers.some((item) => Date.now() - Date.parse(item.updatedAt) < 45_000));

export function HostOpening({ identity, desktop, onStop }: { identity: HostIdentity; desktop: boolean; onStop?: () => Promise<void> }) {
  const [host, setHost] = useState<HostState>();
  const [error, setError] = useState("");
  const [requestError, setRequestError] = useState("");
  const [working, setWorking] = useState(false);
  const liveProgress = useNearShare((state) => state.liveTransfers);
  const request = useCallback(async <T,>(path: string, init: RequestInit = {}): Promise<T> => {
    const headers = new Headers(init.headers);
    if (init.body) headers.set("Content-Type", "application/json");
    const response = await hostFetch(identity.token, path, { ...init, headers,
      signal: AbortSignal.any([AbortSignal.timeout(8000), ...(init.signal ? [init.signal] : [])]),
    });
    const data = await response.json();
    if (!response.ok) throw Error(data.error || `HTTP ${response.status}`);
    return data;
  }, [identity.token]);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const state = await request<HostState>("/api/admin/state", { signal });
    if (!signal?.aborted) { setHost(state); setRequestError(""); }
  }, [request]);

  useEffect(() => {
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    const update = async () => {
      try { await refresh(controller.signal); }
      catch (issue) { if (!controller.signal.aborted) setRequestError(issue instanceof Error ? issue.message : "Could not read the host state."); }
      if (!controller.signal.aborted) timer = setTimeout(update, 1500);
    };
    void update();
    return () => { controller.abort(); clearTimeout(timer); };
  }, [refresh]);

  async function action(path: string, method = "POST", payload?: object) {
    setWorking(true);
    setError("");
    try {
      await request(path, { method, ...(payload ? { body: JSON.stringify(payload) } : {}) });
      await refresh();
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Could not update hosting."); }
    finally { setWorking(false); }
  }

  const active = incomingBusy(host);
  const refreshInbox = async () => {
    const { uploads } = await request<{ uploads: HostUpload[] }>("/api/history");
    useNearShare.setState({ uploads });
  };
  return <TransportProvider host={identity}>
    <Workspace hostStorageBusy={active} hostSettings={host?.deviceNames && <Panel title="Devices">
      <label className="flex min-h-12 items-center justify-between gap-3 text-sm">
        Name style
        <select className="min-h-12 rounded-lg border border-border bg-surface px-3" disabled={working}
          value={host.deviceNames.style} onChange={(event) => void action("/api/admin/device-names", "POST", { style: event.target.value })}>
          <option value="heroic">Heroic</option><option value="planets">Planets</option><option value="animals">Animals</option>
          <option value="device">Use the device’s own name</option>
        </select>
      </label>
      <label className="flex min-h-12 items-center gap-2 text-sm">
        <input type="checkbox" checked={host.deviceNames.autoRemove} disabled={working}
          onChange={(event) => void action("/api/admin/device-names", "POST", { autoRemove: event.target.checked })} />
        Remove offline devices after 30 days
      </label>
    </Panel>} renderDevices={(actions) =>
      <HostingDetails host={host} desktop={desktop} active={active} working={working} onStop={onStop}
        actions={actions} request={request} action={action} error={error || requestError} reportError={setError} />}
      inbox={<div className="space-y-4">
        <FileInbox refresh={refreshInbox} />
        {host && <p className="wrap-anywhere text-xs text-muted-foreground">{host.inbox}</p>}
        <TransfersPanel />
        <Panel title="Incoming transfers">
          {liveProgress.length ? <LiveTransferRows transfers={liveProgress.filter((row) => row.senderId !== identity.id && row.state !== "cancelled")} /> :
          host?.transfers?.length ? <ul className="space-y-3">{host.transfers.map((transfer) => {
            const total = transfer.files.reduce((sum, file) => sum + file.bytes, 0);
            const received = transfer.files.reduce((sum, file) => sum + file.receivedBytes, 0);
            const value = total > 0 ? received / total : 0;
            const waiting = transfer.files.every((file) => file.received >= file.total);
            const moving = Date.now() - Date.parse(transfer.updatedAt) < 4000 && received > 0;
            const label = waiting ? "Verifying" : `${Math.round(value * 100)}% · ${formatBytes(received)} of ${formatBytes(total)}`;
            return <li key={transfer.id} className="space-y-2 text-sm">
              <div className="flex flex-wrap justify-between gap-2"><strong>{transfer.sender}</strong><span>{label}</span></div>
              <ProgressBar value={waiting ? undefined : value} label={`Receiving from ${transfer.sender}`} valueText={label}
                motion={moving ? "moving" : "still"} />
              <details>
                <summary className="cursor-pointer py-2 text-sm">Transfer details</summary>
                {transfer.files.map((file, index) => <p className="break-words text-muted-foreground" key={index}>{file.name} · {file.received}/{file.total} chunks</p>)}
              </details>
            </li>;
          })}</ul> : <p className="text-sm">No uploads in progress.</p>}
        </Panel>
      </div>} />
    <Toaster position="top-center" />
  </TransportProvider>;
}

function HostingDetails({ host, desktop, active, working, actions, request, action, error, reportError, onStop }: {
  host?: HostState; desktop: boolean; active: boolean; working: boolean;
  actions: DevicesActions;
  request: HostRequest;
  action: (path: string, method?: string, payload?: object) => Promise<void>;
  error: string;
  reportError: (message: string) => void;
  onStop?: () => Promise<void>;
}) {
  const devices = useNearShare((state) => state.devices);
  const [now, setNow] = useState(0);
  const [invite, setInvite] = useState<Invite>();
  const [qrError, setQrError] = useState(false);
  const [expand, setExpand] = useState(false);
  const [copied, setCopied] = useState("");
  const [stopping, setStopping] = useState(false);
  const [joinInstead, setJoinInstead] = useState(false);
  const [showDiagnostics, setShowDiagnostics] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string }>();
  const detailsId = useId();
  const diagnosticsId = useId();
  const qrDialog = useRef<HTMLDialogElement>(null);
  const shareDialog = useRef<HTMLDialogElement>(null);
  const stopDialog = useRef<HTMLDialogElement>(null);
  const renameDialog = useRef<HTMLDialogElement>(null);
  const inviteCode = host?.code;
  const online = host?.devices.filter((item) => item.online).length ?? 0;
  const offline = host?.devices.filter((item) => !item.online) ?? [];
  const seconds = Math.max(0, Math.ceil(((host?.expiresAt ?? 0) - now) / 1000));
  const expired = seconds === 0;

  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => { if (!online) setExpand(false); }, [online]);
  useEffect(() => {
    if (!inviteCode) return;
    const controller = new AbortController();
    setInvite(undefined);
    setCopied("");
    setQrError(false);
    void request<Invite>("/api/qr", { signal: controller.signal }).then((value) => {
      if (!controller.signal.aborted && new URLSearchParams(new URL(value.url).hash.slice(1)).get("code") === inviteCode) setInvite(value);
    }).catch(() => { if (!controller.signal.aborted) setQrError(true); });
    return () => controller.abort();
  }, [inviteCode, host?.lanUrl, host?.privatePairing, request]);

  async function stop() {
    setStopping(true);
    stopDialog.current?.close();
    try {
      await clearHistoryOnLeave();
      await onStop?.();
    } catch {
      reportError("Could not stop hosting.");
      setStopping(false);
    }
  }
  async function confirmStop(join: boolean) {
    let transferring = active || useNearShare.getState().transfers.some((item) => item.state === "active");
    if (!join && !transferring && host) {
      try { transferring = incomingBusy(await request<HostState>("/api/admin/state")); }
      catch { transferring = true; }
    }
    if (!join && !transferring) { await stop(); return; }
    setJoinInstead(join);
    stopDialog.current?.showModal();
  }
  async function copyLink() {
    if (!invite || expired) return;
    try { await navigator.clipboard.writeText(invite.url); setCopied("Invitation link copied."); }
    catch { shareDialog.current?.showModal(); setCopied("Select and copy the link."); }
  }
  async function shareLink() {
    if (!invite || expired) return;
    if (typeof navigator.share === "function") {
      try { await navigator.share({ title: "Join NearShare", url: invite.url }); return; }
      catch (issue) { if (issue instanceof Error && issue.name === "AbortError") return; }
    }
    shareDialog.current?.showModal();
  }
  function rename(item: HostState["devices"][number]) {
    setRenaming({ id: item.id, name: item.name });
    renameDialog.current?.showModal();
  }

  if (!host) return <section className="surface-panel devices-choice" aria-label="Hosting">
    <h2 className="text-lg font-semibold">Hosting</h2>
    {error ? <p className="text-sm text-destructive" role="alert">{error}</p>
      : <p className="text-sm" role="status">Reading the local host…</p>}
    {onStop && <Action className="min-h-12" disabled={stopping} onClick={() => void confirmStop(false)}>Stop hosting</Action>}
  </section>;

  const expanded = !online || expand;
  const minutes = Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
  const modes = [host.privatePairing ? "Private" : "LAN", host.direct ? "Direct" : "Standard"].join(" · ");
  const qrButton = <Action variant="quiet" className="min-h-12" disabled={expired || !invite} onClick={() => qrDialog.current?.showModal()}>
    <QrCode size={17} aria-hidden /> QR
  </Action>;
  return <div className="space-y-3">
    <dialog ref={renameDialog} className="appearance-dialog ns-dialog" aria-label="Rename device">
      <form onSubmit={(event) => {
        event.preventDefault();
        if (renaming?.name.trim()) void action(`/api/admin/devices/${encodeURIComponent(renaming.id)}/name`, "POST", { name: renaming.name });
        renameDialog.current?.close();
      }}>
        <label className="grid gap-2 text-sm font-semibold">
          Device name
          <input className="min-h-12 rounded-xl border border-border bg-surface px-3" maxLength={70} required
            value={renaming?.name ?? ""} onChange={(event) => setRenaming((current) => current && { ...current, name: event.target.value })} />
        </label>
        <div className="mt-3 flex gap-2">
          <Action type="submit" className="min-h-12" variant="primary">Save name</Action>
          <Action type="button" className="min-h-12" onClick={() => renameDialog.current?.close()}>Cancel</Action>
        </div>
      </form>
    </dialog>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    <div className="host-devices-layout">
      <section className="surface-panel devices-choice min-w-0 self-start" aria-label="Hosting">
        <div className="flex items-center gap-2">
          <Radio size={18} className="shrink-0 text-positive" aria-hidden />
          <h2 className="text-base font-semibold">Hosting</h2>
          <span className="min-w-0 text-xs text-muted-foreground">Running · {host.port} · {modes}</span>
        </div>
        {online > 0 && <div className="host-summary mt-1">
          <button type="button" className="host-summary-toggle" aria-expanded={expanded} aria-controls={detailsId} onClick={() => setExpand(!expand)}>
            <span className="min-w-0"><span className="block font-semibold">{expired ? "Code expired" : host.code}</span>
              <span className="block text-xs text-muted-foreground">{!expired && minutes + " · "}{online} {online === 1 ? "device" : "devices"}</span></span>
            <ChevronDown size={16} className="shrink-0" aria-hidden />
          </button>
          {qrButton}
        </div>}
        <div id={detailsId} hidden={!expanded} className="host-details mt-2">
          <div className="host-invite-grid">
            <button type="button" className="host-qr-preview bg-surface-sunken" disabled={!invite || expired}
              aria-label="Enlarge pairing QR code" onClick={() => qrDialog.current?.showModal()}>
              {invite && !expired ? <img src={invite.qr} alt="Pairing QR code" width={100} height={100} />
                : <QrCode className="text-muted-foreground" size={26} aria-hidden />}
            </button>
            <div className="min-w-0">
              <p className="font-mono text-3xl leading-tight font-bold tracking-[.08em] text-primary" aria-label={expired ? "Pairing code expired" : `Pairing code ${host.code}`}>{expired ? "Expired" : host.code}</p>
              <p className="text-sm text-muted-foreground">{expired ? "Generate a new code." : `Expires in ${minutes}`}</p>
              <Action variant={expired ? "primary" : "quiet"} className="min-h-12" disabled={working || stopping}
                onClick={() => void action("/api/admin/code")}>Regenerate</Action>
            </div>
          </div>
          {qrError && !expired && <p className="text-xs text-destructive" role="status">The QR is unavailable. Enter the code or regenerate it.</p>}
          <p className="mt-2 wrap-anywhere text-sm"><strong>{host.networkName || "Local network"}</strong> · {host.lanUrl}</p>
          <div className="flex flex-wrap gap-1">
            <Action className="min-h-12" variant="quiet" disabled={expired || !invite} onClick={() => void shareLink()}><Share2 size={16} aria-hidden /> Share link</Action>
            <Action className="min-h-12" variant="quiet" disabled={expired || !invite} onClick={() => void copyLink()}><ClipboardCopy size={16} aria-hidden /> Copy link</Action>
          </div>
          {copied && <p role="status" className="text-xs">{copied}</p>}
          <details>
            <summary className="flex min-h-12 cursor-pointer items-center text-sm font-medium">Pairing settings and addresses</summary>
            <label className="flex min-h-12 items-center gap-2 text-sm">
              <input type="checkbox" checked={host.approval} disabled={working} onChange={(event) => void action("/api/admin/settings", "POST", { approval: event.target.checked })} />
              Approve each new device
            </label>
            <label className="flex min-h-12 items-center gap-2 text-sm">
              <input type="checkbox" checked={host.privatePairing} disabled={working || host.privateAvailable === false} onChange={(event) => void action("/api/admin/settings", "POST", { privatePairing: event.target.checked })} />
              Require Private pairing
            </label>
            {host.addresses.filter((address) => address !== host.lanUrl).map((address) => <p key={address} className="wrap-anywhere text-xs">{address}</p>)}
          </details>
        </div>
      </section>

      <section className="surface-panel devices-choice min-w-0 self-start" aria-label="Connected devices">
        <header className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold">Devices</h2>
          {online > 0 && <Action variant="primary" className="min-h-12" onClick={actions.showSend}><Send size={16} aria-hidden /> Send</Action>}
        </header>
        <ul className="space-y-1">
          <li className="host-device-self flex min-h-12 items-center gap-2 rounded-xl bg-surface-sunken px-2 text-sm">
            <Laptop size={17} className="shrink-0 text-primary" aria-hidden /><strong>This device (Host)</strong>
            <span className="ml-auto text-xs text-muted-foreground">Trusted</span>
          </li>
          {host.pending.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-x-2 rounded-xl bg-primary-soft px-2 text-sm">
            <strong className="wrap-anywhere">{item.device.name} wants to join</strong>
            <div className="flex gap-1">
              <Action className="min-h-12" variant="primary" disabled={working} onClick={() => void action(`/api/admin/pending/${item.id}`, "POST", { allow: true })}>Allow</Action>
              <Action className="min-h-12" variant="quiet" disabled={working} onClick={() => void action(`/api/admin/pending/${item.id}`, "POST", { allow: false })}>Deny</Action>
            </div>
          </li>)}
          {host.devices.filter((item) => item.online).map((item) => {
            const device = devices.find((candidate) => candidate.id === item.id);
            return <li key={item.id} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-1">
              {item.online && device ? <DeviceCard compact device={device} dragging={actions.dragging} onOpen={() => actions.open(item.id)}
                onMove={(x, y) => actions.move(item.id, x, y)} onDrop={(files) => actions.drop(item.id, files)} />
                : <span className="min-h-12 content-center wrap-anywhere px-2 text-sm">{item.name} · {item.online ? "Online" : "Offline"}</span>}
              <div className="flex gap-1">
                <Action className="min-h-12" variant="quiet" disabled={working} aria-label={`Rename ${item.name}`} onClick={() => rename(item)}>Rename</Action>
                <Action className="min-h-12" variant="quiet" disabled={working} aria-label={`Remove ${item.name}`}
                  onClick={() => void action(`/api/admin/devices/${encodeURIComponent(item.id)}`, "DELETE")}>Remove</Action>
              </div>
            </li>;
          })}
        </ul>
        {offline.length > 0 && <details>
          <summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold">Offline ({offline.length})</summary>
          <ul className="divide-y divide-border">
            {offline.map((item) => <li key={item.id} className="flex min-h-12 flex-wrap items-center gap-1 text-sm">
              <span className="min-w-0 flex-1 truncate" title={item.name}>
                {item.name}{item.lastSeenAt ? " · " + new Date(item.lastSeenAt).toLocaleDateString() : ""}
              </span>
              <Action className="min-h-12" variant="quiet" disabled={working} onClick={() => rename(item)}>Rename</Action>
              <Action className="min-h-12" variant="quiet" disabled={working} onClick={() => void action(`/api/admin/devices/${encodeURIComponent(item.id)}`, "DELETE")}>Remove</Action>
            </li>)}
          </ul>
        </details>}
        {online === 0 && host.pending.length === 0 && <p className="mt-2 text-sm text-muted-foreground">Waiting for devices to join.</p>}
      </section>
    </div>

    <div className="flex flex-wrap gap-1">
      <Action className="min-h-12" variant="quiet" aria-expanded={showDiagnostics} aria-controls={diagnosticsId}
        onClick={() => setShowDiagnostics(!showDiagnostics)}>Diagnostics</Action>
      {desktop && window.nearShareDesktop?.windows && <Action className="min-h-12" variant="quiet"
        onClick={() => void window.nearShareDesktop!.fixFirewall().catch(() => reportError("Unable to open Windows Firewall setup."))}>
        Fix connection
      </Action>}
      {onStop && <Action className="min-h-12" disabled={stopping} onClick={() => void confirmStop(false)}>Stop hosting</Action>}
      {onStop && <Action className="min-h-12 text-xs" variant="quiet" disabled={stopping} onClick={() => void confirmStop(true)}>Join another host instead</Action>}
    </div>
    {host.portFallback && <p className="text-xs text-muted-foreground">
      Port {host.portFallback.preferred} was busy. NearShare is using port {host.portFallback.bound}.
    </p>}
    <div id={diagnosticsId} hidden={!showDiagnostics}>
      <HostDiagnostics request={request} reportError={reportError} />
    </div>

    <dialog ref={qrDialog} className="appearance-dialog" aria-label="Pairing QR code">
      <DialogClose label="Close pairing QR" />
      {!expired && invite ? <img className="mx-auto rounded-xl" src={invite.qr} alt="Pairing QR code" width={256} height={256} />
        : <p role="status">This invitation has expired. Generate a new code on Devices.</p>}
    </dialog>
    <dialog ref={shareDialog} className="appearance-dialog" aria-label="Share invitation">
      <DialogClose label="Close invitation" />
      {!expired && invite ? <div className="space-y-2">
        <h2 className="font-semibold">Share invitation</h2>
        <input className="min-h-12 w-full rounded-xl border px-2 text-sm" value={invite.url} aria-label="Invitation link" readOnly onFocus={(event) => event.target.select()} />
        {copied && <p role="status" className="text-xs">{copied}</p>}
        <Action className="min-h-12" onClick={() => void copyLink()}>Copy link</Action>
        {desktop && <Action className="min-h-12" variant="quiet" onClick={() => void window.nearShareDesktop!.shareInvite(invite.url)
          .catch(() => setCopied("Could not open your email app. Copy the link to share it."))}>Open email draft</Action>}
      </div> : <p role="status">This invitation has expired.</p>}
    </dialog>
    <dialog ref={stopDialog} className="appearance-dialog" aria-label="Confirm stop hosting">
      <DialogClose label="Keep hosting" />
      <h2 className="font-semibold">{joinInstead ? "Stop hosting to join another host?" : "Stop hosting during a transfer?"}</h2>
      <p className="my-2 text-sm text-muted-foreground">Connected devices will disconnect. Unfinished transfers keep their saved data.</p>
      <Action className="min-h-12" variant="primary" onClick={() => void stop()}>Stop hosting</Action>
    </dialog>
  </div>;
}

function DialogClose({ label }: { label: string }) {
  return <form method="dialog" className="mb-1 flex justify-end">
    <button type="submit" className="appearance-trigger" aria-label={label}><X size={18} aria-hidden /></button>
  </form>;
}

function HostDiagnostics({ request, reportError }: {
  request: HostRequest;
  reportError: (message: string) => void;
}) {
  const [report, setReport] = useState("");
  const [publicAdapters, setPublicAdapters] = useState<string[]>([]);
  async function load(path: string) {
    try {
      const data = await request<{ networkProfiles?: { adapter: string; profile: string }[] }>(path);
      const profiles = data.networkProfiles ?? [];
      setPublicAdapters(profiles.filter(({ profile }) => profile === "Public").map(({ adapter }) => adapter));
      setReport(JSON.stringify(data, null, 2));
    } catch (issue) { reportError(issue instanceof Error ? issue.message : "Could not load diagnostics."); }
  }
  return <section className="surface-panel rounded-2xl p-3" aria-label="Network diagnostics">
      <Action className="min-h-12" onClick={() => void load("/api/diagnostics")}>Network details</Action>
      <Action className="min-h-12" variant="quiet" onClick={() => void load("/api/admin/logs")}>Pairing audit</Action>
      {publicAdapters.length > 0 && <p className="text-sm">Windows marks {publicAdapters.join(", ")} as Public. On a trusted LAN, review the network profile before applying the firewall fix.</p>}
      {report && <><pre className="whitespace-pre-wrap wrap-anywhere text-xs">{report}</pre>
        <Action className="min-h-12" onClick={() => void navigator.clipboard.writeText(report)
          .catch(() => reportError("Could not copy the report. Select and copy it above."))}>Copy diagnostic report</Action></>}
  </section>;
}
