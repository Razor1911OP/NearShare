"use client";

import { Startup } from "@/features/shell/app-frame";
import { Radio, LogIn, MonitorUp, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import "@/features/shell/platform";
import { Toaster } from "@/components/ui/sonner";
import { ConnectSheet } from "@/features/pairing/connect-sheet";
import { AppearanceButton } from "@/features/shell/appearance";
import { Workspace } from "@/features/shell/workspace";
import { useNearShare } from "@/features/nearshare/store";
import { TransportProvider, useTransportContext } from "@/features/nearshare/transport-provider";
import { Action } from "@/components/ns/action";
import { HistoryPanel } from "@/features/history/history-panel";

export default function Page() {
  const live = useNearShare((state) => state.live);
  return <TransportProvider>
    {live ? <Workspace /> : <JoinLanding />}
    <ConnectSheet />
    <Toaster position="top-center" />
  </TransportProvider>;
}

function JoinLanding() {
  const { openConnect } = useTransportContext();
  const error = useNearShare((state) => state.status === "denied" ? state.error : undefined);
  const [desktop, setDesktop] = useState(false);
  const [lastRole, setLastRole] = useState<"host" | "join">();
  const [starting, setStarting] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const controller = window.nearShareDesktop;
    if (!controller) return;
    void controller.info().then(({ hosting, lastRole }) => {
      setDesktop(!hosting);
      setLastRole(lastRole);
    }).catch(() => {});
  }, []);
  if (starting) return <Startup />;
  return <main className="ambient-field grid min-h-dvh place-items-center p-4">
    <div className="fixed right-4 top-4"><AppearanceButton /></div>
    <section className="surface-panel w-full max-w-lg rounded-3xl p-6 sm:p-8">
      <img src="/icon-192.png" width={52} height={52} alt="" className="mb-5 rounded-2xl" />
      <h1 className="text-2xl font-semibold">NearShare</h1>
      <p className="mt-2 text-sm text-muted-foreground">Share files with devices on your local network.</p>
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      <div className="mt-6 grid gap-3">
        <button type="button" className="role-choice role-join" disabled={starting} onClick={() => {
          openConnect();
          void window.nearShareDesktop?.rememberJoin().catch(() => {});
        }}>
          <LogIn aria-hidden />
          <span><strong>Join a session</strong><small>Enter a code or scan a host QR.{lastRole === "join" && " Last used"}</small></span>
        </button>
        {desktop && <button type="button" className="role-choice" disabled={starting} onClick={async () => {
          setStarting(true);
          try { await window.nearShareDesktop?.startHost(); }
          catch { toast.error("Could not start hosting."); setStarting(false); }
        }}>
          <MonitorUp aria-hidden />
          <span><strong>{starting ? "Starting…" : "Host a session"}</strong><small>Show a pairing code for other devices.{lastRole === "host" && " Last used"}</small></span>
        </button>}
      </div>
      <Action className="mt-3 min-h-12" variant="quiet" onClick={() => {
        setHistoryOpen(true); historyDialog.current?.showModal();
      }}>View file history</Action>
    </section>
    <dialog ref={historyDialog} className="appearance-dialog" aria-label="File history" onClose={() => setHistoryOpen(false)}>
      <form method="dialog" className="mb-2 flex justify-end"><button type="submit" className="appearance-trigger" aria-label="Close file history"><X size={18} aria-hidden /></button></form>
      {historyOpen && <HistoryPanel />}
    </dialog>
  </main>;
}
