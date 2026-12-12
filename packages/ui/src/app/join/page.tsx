"use client";

import { Radio } from "lucide-react";
import { Toaster } from "@/components/ui/sonner";
import { Action } from "@/components/ns/action";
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
  return <main className="ambient-field grid min-h-dvh place-items-center p-4">
    <div className="fixed right-4 top-4"><AppearanceButton /></div>
    <section className="surface-panel w-full max-w-sm rounded-3xl p-6 text-center sm:p-8">
      <Radio aria-hidden className="mx-auto mb-4 size-10 text-primary" />
      <h1 className="text-2xl font-semibold">Join NearShare</h1>
      <p className="mt-2 text-sm text-muted-foreground">Enter the code displayed on the host.</p>
      {error && <p role="alert" className="mt-3 text-sm text-destructive">{error}</p>}
      <Action variant="primary" className="mt-5 min-h-12 w-full" onClick={openConnect}>Join a session</Action>
    </section>
  </main>;
}
