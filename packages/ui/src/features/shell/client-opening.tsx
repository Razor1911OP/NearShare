"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { Action } from "@/components/ns/action";
import { HistoryPanel } from "../history/history-panel";
import { useNearShare } from "../nearshare/store";
import { TransportProvider } from "../nearshare/transport-provider";
import { ConnectSheet } from "../pairing/connect-sheet";
import { BrandIcon } from "./app-frame";
import { AppearanceButton } from "./appearance";
import { Workspace } from "./workspace";

export function ClientOpening({ hostChoice, error, restoreClient }: {
  hostChoice?: (busy: boolean) => ReactNode;
  error?: string;
  restoreClient?: boolean;
} = {}) {
  const live = useNearShare((state) => state.live);
  const [pairing, setPairing] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const historyDialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!live && location.hash && !new URLSearchParams(location.hash.slice(1)).has("code")) {
      history.replaceState(null, "", location.pathname + location.search);
    }
  }, [live]);

  return <TransportProvider restoreClient={restoreClient}>
    {live ? <><Workspace /><ConnectSheet /></> :
      <main className="ambient-field min-h-dvh px-3 py-4 sm:px-6">
        <div className="mx-auto max-w-[1100px]">
          <header className="devices-opening-header flex items-center justify-between gap-4 pb-3">
            <div className="flex items-center gap-3">
              <BrandIcon size={36} className="rounded-xl" />
              <h1 className="text-lg font-semibold">Devices</h1>
            </div>
            <AppearanceButton />
          </header>
          {error && <p role="alert" className="mb-2 text-sm text-destructive">{error}</p>}
          <div className={hostChoice ? "devices-choices" : "max-w-lg"}>
            {hostChoice?.(pairing)}
            <ConnectSheet inline onBusy={setPairing} />
          </div>
          <Action className="min-h-12" variant="quiet" onClick={() => {
            setHistoryOpen(true);
            historyDialog.current?.showModal();
          }}>View file history</Action>
        </div>
        <dialog ref={historyDialog} className="appearance-dialog" aria-label="File history" onClose={() => setHistoryOpen(false)}>
          <form method="dialog" className="mb-2 flex justify-end">
            <button type="submit" className="appearance-trigger" aria-label="Close file history"><X size={18} aria-hidden /></button>
          </form>
          {historyOpen && <HistoryPanel />}
        </dialog>
      </main>}
    <Toaster position="top-center" />
  </TransportProvider>;
}
