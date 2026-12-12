"use client";

import { Radio, LogIn, MonitorUp } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import "@/features/shell/platform";
import { Toaster } from "@/components/ui/sonner";
import { ConnectSheet } from "@/features/pairing/connect-sheet";
import { AppearanceButton } from "@/features/shell/appearance";
import { Workspace } from "@/features/shell/workspace";
import { useNearShare } from "@/features/nearshare/store";
import { TransportProvider, useTransportContext } from "@/features/nearshare/transport-provider";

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
  useEffect(() => {
    const controller = window.nearShareDesktop;
    if (!controller) return;
    void controller.info().then(({ hosting, lastRole }) => {
      setDesktop(!hosting);
      setLastRole(lastRole);
    }).catch(() => {});
  }, []);
  return <main className="ambient-field grid min-h-dvh place-items-center p-4">
    <div className="fixed right-4 top-4"><AppearanceButton /></div>
    <section className="surface-panel w-full max-w-lg rounded-3xl p-6 sm:p-8">
      <Radio aria-hidden className="mb-4 size-10 text-primary" />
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
    </section>
  </main>;
}
