import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTransport, type HostIdentity } from "./use-transport";
import { useNearShare } from "./store";

interface TransportContextValue {
  connect: (p: { code: string; server: string; name: string; privateMode: boolean }) => Promise<boolean>;
  disconnect: () => void;
  connectOpen: boolean;
  openConnect: () => void;
  closeConnect: () => void;
  host?: HostIdentity;
}

const TransportContext = createContext<TransportContextValue | null>(null);

export function TransportProvider({ children, host }: { children: ReactNode; host?: HostIdentity }) {
  const { connect, disconnect } = useTransport(host);
  const [connectOpen, setConnectOpen] = useState(!host);
  const live = useNearShare((state) => state.live);
  useEffect(() => { setConnectOpen(!host && !live); }, [host, live]);

  const value = useMemo<TransportContextValue>(
    () => ({
      connect,
      disconnect,
      connectOpen,
      openConnect: () => { if (!host) setConnectOpen(true); },
      closeConnect: () => setConnectOpen(false),
      host,
    }),
    [connect, disconnect, connectOpen, host],
  );

  return <TransportContext.Provider value={value}>{children}</TransportContext.Provider>;
}

export function useTransportContext() {
  const ctx = useContext(TransportContext);
  if (!ctx) throw new Error("useTransportContext must be used inside <TransportProvider>");
  return ctx;
}
