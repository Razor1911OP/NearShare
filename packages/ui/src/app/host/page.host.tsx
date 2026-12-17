"use client";

import { useCallback, useEffect, useState } from "react";
import { Action } from "@/components/ns/action";
import { Panel } from "@/components/ns/panel";
import { ActiveTransfer } from "@/features/transfers/active-transfer";
import { TransfersPanel } from "@/features/transfers/transfers-panel";
import { FileInbox } from "@/features/transfers/inbox";
import { Startup } from "@/features/shell/app-frame";
import { Radio } from "lucide-react";
import { AppearanceButton } from "@/features/shell/appearance";
import { Workspace } from "@/features/shell/workspace";
import { TransportProvider } from "@/features/nearshare/transport-provider";
import { Toaster } from "@/components/ui/sonner";
import type { HostUpload } from "@nearshare/shared/protocol";
import { clearHistoryOnLeave } from "@/features/history/history";
import { HistoryPanel } from "@/features/history/history-panel";
import { useNearShare } from "@/features/nearshare/store";
import { saveTransferFile } from "@/features/transfers/save-file";
import { StoragePanel } from "@/features/transfers/storage-panel";

type HostState = {
  instance: string;
  code: string; expiresAt: number; lanUrl: string; addresses: string[]; inbox: string; approval: boolean; privatePairing: boolean;
  pending: { id: string; device: { name: string }; expiresAt: number }[];
  devices: { id: string; name: string; online: boolean }[];
  transfers: { id: string; sender: string; updatedAt: string; files: { name: string; received: number; total: number }[] }[];
  portFallback?: { preferred: number; bound: number };
  storageBusy?: boolean;
};

export default function HostPage() {
  const [token, setToken] = useState("");
  const [host, setHost] = useState<HostState>();
  const [qr, setQr] = useState("");
  const [inviteLink, setInviteLink] = useState("");
  const [inviteAction, setInviteAction] = useState("");
  const [canShare, setCanShare] = useState(false);
  useEffect(()=>setCanShare(typeof navigator.share==="function"),[]);
  const [uploads, setUploads] = useState<HostUpload[]>([]);
  const [report, setReport] = useState("");
  const [publicAdapters, setPublicAdapters] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [now, setNow] = useState(0);
  const [storageOpen, setStorageOpen] = useState(false);

  useEffect(() => {
    const applyLauncher = (initial: boolean) => {
      const fromLauncher = new URLSearchParams(location.hash.slice(1)).get("admin");
      if (!initial && !fromLauncher) return;
      if (fromLauncher) {
        history.replaceState(null, "", location.pathname);
        setError("");
        setHost(undefined);
        setToken(fromLauncher);
      }
      try {
        if (fromLauncher) sessionStorage.setItem("nearshare:admin", fromLauncher);
        else setToken(sessionStorage.getItem("nearshare:admin") || "");
      } catch {}
    };
    applyLauncher(true);
    setNow(Date.now());
    const onHashChange = () => applyLauncher(false);
    window.addEventListener("hashchange", onHashChange);
    return () => window.removeEventListener("hashchange", onHashChange);
  }, []);

  const request = useCallback(async (path: string, init: RequestInit = {}) => {
    const headers = new Headers(init.headers);
    headers.set("Authorization", `Bearer ${token}`);
    if (init.body) headers.set("Content-Type", "application/json");
    const response = await fetch(path, { ...init, headers, redirect: "error", cache: "no-store" });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
    return data;
  }, [token]);

  const refresh = useCallback(async (signal?: AbortSignal) => {
    const [state, history] = await Promise.all([request("/api/admin/state", { signal }), request("/api/history", { signal })]);
    if (signal?.aborted) return;
    setNow(Date.now());
    setHost(state);
    setUploads(previous=>JSON.stringify(previous)===JSON.stringify(history.uploads)?previous:history.uploads);
  }, [request]);

  useEffect(() => {
    if (!token) return;
    const controller = new AbortController();
    const update = () => {
      if (!controller.signal.aborted) void refresh(controller.signal).catch((issue) => {
        if (!controller.signal.aborted) { setHost(undefined); setError(issue.message); }
      });
    };
    update();
    const timer = setInterval(update, 1500);
    return () => { controller.abort(); clearInterval(timer); };
  }, [refresh, token]);

  const code = host?.code;
  useEffect(() => {
    if (!code) return;
    let active = true;
    setQr("");
    setInviteLink("");
    setInviteAction("");
    void request("/api/qr").then(({ qr,url }) => { if (active){setQr(qr);setInviteLink(url);} }).catch(() => {});
    return () => { active = false; };
  }, [code, request]);

  const action = async (path: string, method = "POST", payload?: object) => {
    setError("");
    try {
      await request(path, { method, ...(payload ? { body: JSON.stringify(payload) } : {}) });
      await refresh();
    } catch (issue) { setError(issue instanceof Error ? issue.message : "Host action failed."); }
  };

  if (!host && token && !error) return <Startup />;
  if (!host) return <main className="ambient-field grid min-h-dvh place-items-center p-6">
    <div className="fixed right-4 top-4"><AppearanceButton /></div>
    <Panel title="NearShare host" hint="Open the dashboard from the local host launcher.">
      {error && <p role="alert">{error}</p>}
    </Panel>
  </main>;

  const seconds = Math.max(0, Math.ceil((host.expiresAt - now) / 1000));
  const connected = host.devices.filter(({ online }) => online).length;
  const hub = <div className="space-y-4">
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {host.portFallback && window.nearShareDesktop?.windows && <div className="surface-panel flex flex-wrap items-center justify-between gap-3 p-4">
        <p className="text-sm">Port {host.portFallback.preferred} was busy. NearShare is using port {host.portFallback.bound}. Update LAN access if devices cannot connect.</p>
        <Action className="min-h-12" onClick={() => void window.nearShareDesktop?.fixFirewall().catch(() => setError("Unable to open Windows Firewall setup."))}>Fix connection</Action>
      </div>}
      <div className="grid gap-4 md:grid-cols-[1.35fr_1fr]">
        <Panel title="Invite a device" hint="Scan the QR code or enter the code on the joining device.">
          <div className="grid items-center gap-4 min-[430px]:grid-cols-[8rem_minmax(0,1fr)]">
            <div className="mx-auto grid size-32 place-items-center rounded-xl bg-surface-sunken">
              {seconds > 0 && qr ? <img src={qr} width={116} height={116} className="rounded-lg" alt="QR code for joining NearShare" /> : <Radio size={32} aria-hidden className="text-primary" />}
            </div>
            <div className="min-w-0 space-y-2">
              <p className="font-mono text-3xl font-bold tracking-[0.12em] text-primary sm:text-4xl">{seconds > 0 ? host.code : "Expired"}</p>
              <p className="text-sm">{seconds > 0 ? `Expires in ${seconds}s` : "Generate a new code to invite a device."}</p>
              <p className="break-all text-sm text-muted-foreground">{host.lanUrl}</p>
              <div className="flex flex-wrap gap-2">
                <Action variant={seconds>0?"quiet":"primary"} className="min-h-12" onClick={() => void action("/api/admin/code")}>Regenerate</Action>
                {seconds>0 && inviteLink && <>
                  <Action variant="primary" className="min-h-12" onClick={async()=>{
                    try{await navigator.clipboard.writeText(inviteLink);setInviteAction("Invitation link copied.");}
                    catch{setInviteAction("Select and copy the invitation link below.");}
                  }}>Copy link</Action>
                  {canShare && <Action className="min-h-12" onClick={()=>void navigator.share({title:"Join NearShare",url:inviteLink}).catch(()=>{})}>Share link</Action>}
                </>}
              </div>
              {inviteAction && <p role="status" className="text-xs">{inviteAction}</p>}
              {inviteAction.startsWith("Select") && <input className="w-full rounded-lg border p-2 text-xs" readOnly aria-label="Invitation link" value={inviteLink} onFocus={event=>event.target.select()}/>}
            </div>
          </div>
          <details className="mt-4 border-t border-border pt-2 text-sm">
            <summary className="flex min-h-12 cursor-pointer items-center font-medium">Pairing settings</summary>
            <label className="flex min-h-12 items-center gap-3">
              <input type="checkbox" checked={host.privatePairing} onChange={(event) =>
                void action("/api/admin/settings", "POST", { privatePairing: event.target.checked })} />
              Require Private pairing
            </label>
            {host.addresses.filter((address) => address !== host.lanUrl).map((address) =>
              <p key={address} className="break-all text-xs text-muted-foreground">{address}</p>)}
          </details>
        </Panel>
        <Panel title="Connected devices">
          <label className="mb-4 flex gap-2 text-sm">
            <input type="checkbox" checked={host.approval} onChange={(event) =>
              void action("/api/admin/settings", "POST", { approval: event.target.checked })} />
            Approve each new device
          </label>
          {host.pending.length === 0 && host.devices.length === 0 && <p className="text-sm">Waiting for devices.</p>}
          <ul className="space-y-2">
            {host.pending.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <strong>{item.device.name} wants to join</strong>
              <div className="flex gap-2">
                <Action size="sm" onClick={() => void action(`/api/admin/pending/${item.id}`, "POST", { allow: true })}>Allow</Action>
                <Action size="sm" onClick={() => void action(`/api/admin/pending/${item.id}`, "POST", { allow: false })}>Deny</Action>
              </div>
            </li>)}
            {host.devices.map((device) => <li key={device.id} className="flex items-center justify-between gap-2 text-sm">
              <span>{device.name} · {device.online ? "Online" : "Offline"}</span>
              <Action size="sm" onClick={() => void action(`/api/admin/devices/${encodeURIComponent(device.id)}`, "DELETE")}>Remove</Action>
            </li>)}
          </ul>
        </Panel>
      </div>
      <details className="surface-panel rounded-2xl p-4">
       <summary className="flex min-h-12 cursor-pointer items-center font-semibold">Diagnostics</summary>
        <div className="flex flex-wrap gap-2">
          {typeof window!=="undefined" && window.nearShareDesktop?.windows &&
            <Action size="sm" className="min-h-12" onClick={()=>void window.nearShareDesktop!.fixFirewall().catch(()=>setError("Unable to open Windows Firewall setup."))}>Fix connection</Action>}
          <Action size="sm" onClick={() => void request("/api/diagnostics").then((data) => {
            const profiles: { adapter: string; profile: string }[] = data.networkProfiles ?? [];
            setPublicAdapters(profiles.filter(({ profile }) => profile === "Public").map(({ adapter }) => adapter));
            setReport(JSON.stringify(data, null, 2));
          }).catch((issue) => setError(issue.message))}>Network details</Action>
          <Action size="sm" onClick={() => void request("/api/admin/logs").then((data) => setReport(JSON.stringify(data, null, 2))).catch((issue) => setError(issue.message))}>Pairing audit</Action>
        </div>
        {publicAdapters.length > 0 && <p className="mt-2 text-sm">
          Windows marks {publicAdapters.join(", ")} as a Public network. On a trusted LAN, use the NearShare tray’s firewall action to allow connections.
        </p>}
        {report && <pre className="mt-2 whitespace-pre-wrap break-all text-xs">{report}</pre>}
        {report && <Action size="sm" onClick={async () => {
          try { await navigator.clipboard.writeText(report); }
          catch { setError("Could not copy the report. Select and copy the text above."); }
        }}>Copy diagnostic report</Action>}
      </details>
    </div>;
  const inbox = <div className="space-y-4">
      <FileInbox uploads={uploads} refresh={refresh} />
      <p className="break-all text-xs text-muted-foreground">{host.inbox}</p>
      <TransfersPanel />
      <Panel title="Incoming transfers">
        {host.transfers.length === 0 ? <p className="text-sm">No uploads in progress.</p> :
          <ul className="space-y-2">{host.transfers.map((transfer) => <li key={transfer.id} className="text-sm">
            <strong>{transfer.sender}</strong>
            {transfer.files.map((file) => <p key={file.name}>{file.name} · {file.received}/{file.total} chunks</p>)}
          </li>)}</ul>}
      </Panel>
    </div>;
  const stop = <Action className="min-h-12" onClick={async () => {
    if ((connected || host.transfers.length > 0 || useNearShare.getState().transfers.some((item) => item.state === "active")) &&
        !window.confirm("Stop hosting and disconnect all devices?")) return;
    try {
      await clearHistoryOnLeave();
      await window.nearShareDesktop?.stopHost();
    }
    catch { setError("Could not stop hosting."); }
  }}>Stop hosting</Action>;
  return <TransportProvider host={{ token, id: host.instance }}>
    {connected ? <Workspace hostHub={<>{hub}{typeof window !== "undefined" && window.nearShareDesktop && stop}</>} inbox={inbox}
      hostSessionAction={typeof window !== "undefined" && window.nearShareDesktop && stop} /> : <main className="ambient-field min-h-dvh p-4 sm:p-6">
      <div className="mx-auto max-w-[1100px] space-y-4">
        <header className="flex items-center justify-between gap-4">
          <div>
            <h1 className="text-2xl font-semibold sm:text-3xl">NearShare Host Hub</h1>
            <p className="mt-1 flex items-center gap-2 text-sm text-muted-foreground"><span className="size-2 rounded-full bg-primary motion-safe:animate-pulse" aria-hidden /> Waiting for devices to join</p>
          </div>
          <AppearanceButton />
        </header>
        <ActiveTransfer />
        {hub}
        {typeof window !== "undefined" && window.nearShareDesktop && stop}
        {typeof window !== "undefined" && window.nearShareDesktop?.storage && <details className="surface-panel rounded-2xl px-4 py-2"
          onToggle={(event) => setStorageOpen(event.currentTarget.open)}>
          <summary className="flex min-h-12 cursor-pointer items-center font-semibold">Inbox location</summary>
          <StoragePanel visible={storageOpen} transferring={Boolean(host.storageBusy) || host.transfers.some((item) => now - Date.parse(item.updatedAt) < 45_000)} />
        </details>}
        <details className="surface-panel rounded-2xl p-4">
          <summary className="flex min-h-12 cursor-pointer items-center font-semibold">Inbox and transfers</summary>
          {inbox}
        </details>
        <details className="surface-panel rounded-2xl p-4">
          <summary className="flex min-h-12 cursor-pointer items-center font-semibold">File history on this device</summary>
          <HistoryPanel onReveal={typeof window !== "undefined" && window.nearShareDesktop
            ? (record, index) => window.nearShareDesktop!.revealInbox(record.id, record.files[index]!.relativePath) : undefined} onDownload={async (record, index) => {
            if (!record.localHost) throw new Error("Join the original host to download this file.");
            await saveTransferFile(record.id, record.files[index]!, token);
          }} />
        </details>
      </div>
    </main>}
    <Toaster position="top-center" />
  </TransportProvider>;
}

