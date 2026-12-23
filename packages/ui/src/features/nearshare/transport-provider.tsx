import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useTransport, type HostIdentity } from "./use-transport";
import { nativeLinks } from "../pairing/native-links";
import { parseAppLink, type Invitation } from "../pairing/invitation";
import { toast } from "sonner";
import { useNearShare } from "./store";

interface TransportContextValue {
  connect: (p: { code: string; server: string; name: string; privateMode: boolean }) => Promise<boolean>;
  disconnect: () => void;
  controlTransfer: (id: string, state: "paused" | "cancelled") => Promise<void>;
  connectOpen: boolean;
  incomingInvitation?: Invitation;
  openConnect: () => void;
  closeConnect: () => void;
  host?: HostIdentity;
}

const TransportContext = createContext<TransportContextValue | null>(null);

export function TransportProvider({ children, host, restoreClient }: { children: ReactNode; host?: HostIdentity; restoreClient?: boolean }) {
  const { connect, disconnect, controlTransfer } = useTransport(host, restoreClient);
  const [connectOpen, setConnectOpen] = useState(false);
  const [incomingInvitation,setIncomingInvitation]=useState<Invitation>();
  useEffect(()=>{
    if(host)return;
    const links=nativeLinks();
    if(!links)return;
    let active=true;
    const receive=({url}:{url?:string})=>{
      if(!active||!url)return;
      if(useNearShare.getState().live){toast("Leave the current session before joining another host.");return;}
      try {
        setIncomingInvitation(parseAppLink(url));
        setConnectOpen(true);
      } catch(error) {
        toast.error(error instanceof Error?error.message:"Invalid invitation");
      }
    };
    const listener=links.addListener("invitation",receive);
    void links.pending().then(receive).catch(()=>{});
    return ()=>{active=false;void listener.then(handle=>handle.remove()).catch(()=>{});};
  },[host]);
  const live = useNearShare((state) => state.live);
  useEffect(() => {
    if (host || live) { setConnectOpen(false); return; }
    const openInvitation = () => {
      if (/^\d{6}$/.test(new URLSearchParams(location.hash.slice(1)).get("code") ?? "")) setConnectOpen(true);
    };
    openInvitation();
    window.addEventListener("hashchange", openInvitation);
    return () => window.removeEventListener("hashchange", openInvitation);
  }, [host, live]);

  const value = useMemo<TransportContextValue>(
    () => ({
      connect,
      disconnect,
      controlTransfer,
      connectOpen,
      incomingInvitation,
      openConnect: () => { if (!host) setConnectOpen(true); },
      closeConnect: () => { setConnectOpen(false); setIncomingInvitation(undefined); },
      host,
    }),
    [connect, disconnect, controlTransfer, connectOpen, host, incomingInvitation],
  );

  return <TransportContext.Provider value={value}>{children}</TransportContext.Provider>;
}

export function useTransportContext() {
  const ctx = useContext(TransportContext);
  if (!ctx) throw new Error("useTransportContext must be used inside <TransportProvider>");
  return ctx;
}
