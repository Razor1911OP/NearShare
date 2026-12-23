"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { SectionNavigation, sections, type Section as Screen } from "./section-navigation";
import { toast } from "sonner";
import { useShallow } from "zustand/react/shallow";
import { Action } from "@/components/ns/action";
import { Panel } from "@/components/ns/panel";
import { DeviceCard } from "@/features/devices/device-card";
import { DeviceSheet } from "@/features/devices/device-sheet";
import { SendScreen } from "@/features/files/drop-panel";
import { ActiveTransfer } from "../transfers/active-transfer";
import { FileInbox } from "../transfers/inbox";
import { TransfersPanel } from "@/features/transfers/transfers-panel";
import { NotesPanel } from "@/features/notes/notes-panel";
import { ClipboardPanel } from "@/features/clipboard/clipboard-panel";
import { ConnectionDiagnostics } from "@/features/pairing/connection-diagnostics";
import { useNearShare } from "@/features/nearshare/store";
import { newId } from "@/features/nearshare/identity";
import { getServerBase } from "@/features/nearshare/server-url";
import { useTransportContext } from "@/features/nearshare/transport-provider";
import { canDirect, inboxAction, nativeInbox } from "../transfers/direct";
import { TopBar } from "./top-bar";
import { AppearanceButton } from "./appearance";
import { HistoryPanel } from "../history/history-panel";
import type { HistoryEntry } from "../history/history";
import { saveTransferFile } from "../transfers/save-file";
import { StoragePanel } from "../transfers/storage-panel";
import type { StagedFile } from "@nearshare/shared/upload";

export type DevicesActions = {
  showSend: () => void;
  open: (id: string) => void;
  move: (id: string, x: number, y: number) => void;
  drop: (id: string, files?: StagedFile[]) => void;
  dragging: boolean;
};

const screens = sections;

function fromLocation(): Screen {
  if (location.hash === "#settings") return "settings";
  return screens.find(([key]) => location.hash === "#" + key)?.[0] ?? "devices";
}

export function Workspace({ renderDevices, inbox, hostStorageBusy, hostSettings }: {
  renderDevices?: (actions: DevicesActions) => ReactNode;
  inbox?: ReactNode;
  hostStorageBusy?: boolean;
  hostSettings?: ReactNode;
} = {}) {
  const { host, disconnect } = useTransportContext();
  const transferring = useNearShare((state) => state.transfers.some((item) => item.state === "active"));
  const { devices, dragging, remoteDrag, setActiveDevice, setDragging, bridge } = useNearShare(useShallow((state) => ({
    devices: state.devices, dragging: state.dragging, remoteDrag: state.remoteDrag, setActiveDevice: state.setActiveDevice,
    setDragging: state.setDragging, bridge: state.bridge,
  })));
  const [screen, setScreen] = useState<Screen>("devices");
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const [visited, setVisited] = useState<ReadonlySet<Screen>>(() => new Set(["devices"]));
  useEffect(() => {
    if (!window.nearShareDesktop?.windows) return;
    const wide = matchMedia("(min-width: 768px)");
    const placeTabs = () => setSlot(wide.matches ? document.getElementById("title-tabs") : null);
    placeTabs();
    wide.addEventListener("change", placeTabs);
    return () => wide.removeEventListener("change", placeTabs);
  }, []);
  const [threadId, setThreadId] = useState<string | null>(null);
  const [resend, setResend] = useState<HistoryEntry>();
  const dragSession = useRef<string | null>(null);
  const lastMove = useRef(0);
  const navigate = useCallback((next: Screen) => {

    setScreen(next);
    if (location.hash !== "#" + next) history.pushState(null, "", "#" + next);
  }, []);
  useEffect(() => setVisited(previous => previous.has(screen) ? previous : new Set([...previous,screen])), [screen]);
  const showSend = useCallback(() => navigate("send"), [navigate]);
  useEffect(() => {
    const sync = () => {
      const next = fromLocation();
      if (location.hash && location.hash !== "#" + next) history.replaceState(null, "", "#devices");
      setScreen(next);
    };
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  useEffect(() => {
    const onBack = (event: Event) => {
      if (event.defaultPrevented) return;
      if (screen !== "devices") {
        event.preventDefault();
        navigate("devices");
      } else if (useNearShare.getState().transfers.some((item) => item.state === "active") &&
        !window.confirm("A transfer is still running. Leave NearShare?")) {
        event.preventDefault();
        toast("Transfer is still running");
      }
    };
    window.addEventListener("nearshare:back", onBack);
    return () => window.removeEventListener("nearshare:back", onBack);
  }, [navigate, screen]);

  const cancelDrag = () => {
    if (dragSession.current) bridge?.send({ type: "cross-drag-cancel", sessionId: dragSession.current });
    dragSession.current = null;
    setDragging(false);
  };

  const nav = <SectionNavigation current={screen} navigate={navigate} />;
  const deviceActions: DevicesActions = {
    showSend, open: setActiveDevice, dragging,
    move: (targetId, x, y) => {
      if (!dragSession.current || Date.now() - lastMove.current < 60) return;
      lastMove.current = Date.now();
      bridge?.send({ type: "cross-drag-move", sessionId: dragSession.current, targetId, x, y });
    },
    drop: (id, files) => { if (files?.length) void bridge?.upload(files, id); },
  };
  return <div className="ambient-field app-workspace min-h-dvh px-3 sm:px-6"
    onDragEnter={(event) => {
      if (!event.dataTransfer.types.includes("Files")) return;
      setDragging(true);
      if (!bridge || dragSession.current) return;
      dragSession.current = newId();
      bridge.send({ type: "cross-drag-start", sessionId: dragSession.current });
    }}
    onDragEnd={cancelDrag}
    onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) cancelDrag(); }}
    onDrop={cancelDrag}>
    <TopBar settingsOpen={screen === "settings"} onSettings={() => navigate("settings")} />
    {remoteDrag && <div className="pointer-events-none fixed z-50 max-w-[10rem] rounded-xl bg-surface-raised p-2 text-xs shadow"
      role="status" style={{ left: "min(" + (remoteDrag.x * 100) + "vw, calc(100vw - 10rem))", top: "min(" + (remoteDrag.y * 100) + "vh, calc(100vh - 3rem))" }}>
      {remoteDrag.name} is dragging files
    </div>}
    <div className="mx-auto max-w-[1100px]">
      {slot ? createPortal(nav, slot) : nav}
      <ActiveTransfer />
      <main className="space-y-4 ns-panel-stack">
        <div hidden={screen !== "devices"}>
          {renderDevices ? renderDevices(deviceActions) : <Panel title="Nearby devices" hint={dragging ? "Release over a device to send" : "Select a device to share with it."}>
            {devices.length ? <div className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,18rem),1fr))] gap-3">
              {devices.map((d) => <DeviceCard key={d.id} device={d} dragging={dragging} onOpen={() => deviceActions.open(d.id)}
                onMove={(x, y) => deviceActions.move(d.id, x, y)} onDrop={(files) => deviceActions.drop(d.id, files)} />)}
            </div> : <p className="rounded-xl bg-surface-sunken p-4 text-sm text-muted-foreground">Waiting for devices to join.</p>}
          </Panel>}
        </div>
        <div className="send-view" hidden={screen !== "send"}><SendScreen active={screen === "send"} onShare={showSend}
          resend={resend} onResendHandled={() => setResend(undefined)} /></div>
        <div hidden={screen !== "inbox"}>{inbox ?? ((screen==="inbox" || visited.has("inbox")) && <div className="space-y-4"><FileInbox onSend={showSend}/><TransfersPanel /></div>)}</div>
        {(screen === "history" || visited.has("history")) && <div hidden={screen !== "history"}><HistoryPanel onReveal={nativeInbox() ? async (entry, index) => {
          const relativePath = entry.files[index]!.relativePath;
          if (window.nearShareDesktop) await window.nearShareDesktop.revealInbox(entry.id, relativePath);
          else await inboxAction({ op: "open", uploadId: entry.id, relativePath });
        } : undefined} onLocate={window.nearShareDesktop?.locateFile ? async (entry, index) => {
          const file = entry.files[index]!;
          await window.nearShareDesktop?.locateFile?.({ id: entry.id, name: file.relativePath, bytes: file.bytes, sha256: file.sha256 });
        } : undefined} onResend={(entry) => {
          if (entry.status !== "Completed" && (entry.localHost !== Boolean(host) ||
              (!host && entry.hostBase !== (getServerBase() || location.origin)))) {
            toast.error("Reconnect to the original host to retry this transfer.");
            return;
          }
          setResend(entry); navigate("send");
        }} onDownload={async (entry, index) => {
          if (entry.localHost !== Boolean(host) || (!host && entry.hostBase !== (getServerBase() || location.origin))) {
            throw new Error("Reconnect to the original host to download this file.");
          }
          await saveTransferFile(entry.id, entry.files[index]!, host?.token);
        }} /></div>}
        <div hidden={screen !== "notes"}><NotesPanel threadId={threadId} setThreadId={setThreadId} /></div>
        <div hidden={screen !== "settings"} className="space-y-4">
          <Panel title="Appearance" hint="Choose a style, palette, and theme." action={<AppearanceButton />} />
          <StoragePanel visible={screen === "settings"} transferring={transferring || Boolean(hostStorageBusy)} />
          {hostSettings}
          {nativeInbox() && <Panel title="NearShare Direct" hint={host?"Stream to the selected host inbox.":"Automatically save verified files from paired apps in your local NearShare inbox."}>
            <label className="flex min-h-12 items-center gap-3 text-sm"><input type="checkbox" defaultChecked={canDirect()} onChange={event=>{
              void window.nearShareDesktop?.preferences({"ns-direct":event.target.checked?"on":"off"}).catch(()=>{});
              localStorage.setItem("ns-direct",event.target.checked?"on":"off");
              bridge?.send({type:"direct-ready",version:event.target.checked?1:0});
            }}/> Use Direct with compatible apps</label>
          </Panel>}
          <ClipboardPanel />
          {!host && <ConnectionDiagnostics server={getServerBase()} />}
          {!host &&
            <Panel title="Session" action={<Action className="min-h-12" onClick={disconnect}>Leave session</Action>} />}
        </div>
      </main>
    </div>
    <DeviceSheet onOpenNote={(id) => { setThreadId(id); navigate("notes"); }} />
  </div>;
}
