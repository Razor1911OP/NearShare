import { useShallow } from "zustand/react/shallow";
import { motion } from "framer-motion";
import { useId, useState } from "react";
import { ChevronDown, Radar, Plug, PlugZap, Settings, Unplug } from "lucide-react";
import { Action } from "@/components/ns/action";
import { spring } from "@/components/ns/panel";
import { cn } from "@/lib/utils";
import { AppearanceButton } from "./appearance";
import { useNearShare } from "../nearshare/store";
import { useTransportContext } from "../nearshare/transport-provider";

export function TopBar({ settingsOpen, onSettings }: { settingsOpen: boolean; onSettings: () => void }) {
  const [expanded, setExpanded] = useState(false);
  const connectionDetails = useId();
  const { rescan, scanning, devices, live, status, hostName, serverLabel, latencyMs } =
    useNearShare(useShallow((state) => ({ rescan: state.rescan, scanning: state.scanning, devices: state.devices, live: state.live, status: state.status, hostName: state.hostName, serverLabel: state.serverLabel, latencyMs: state.latencyMs })));
  const { openConnect, disconnect, host } = useTransportContext();
  const online = devices.filter((d) => d.status === "online").length;

  const connected = live && status === "connected";
  const dotTone = !live
    ? "bg-border-strong"
    : status === "connected"
      ? "bg-positive"
      : status === "denied"
        ? "bg-destructive"
        : "bg-signal";

  const loopback = /^(?:localhost|127(?:\.\d+){3}|\[::1\])(?::\d+)?$/i.test(serverLabel);
  const network = loopback ? (host ? "This device" : "Local network") : "Local network";
  const address = loopback && process.env.NODE_ENV !== "development" ? "" : serverLabel;
  const subtitle = connected ? `${network} · ${online} online`
    : status === "denied" ? "Pairing rejected"
    : live ? "Connecting to host…" : "Connect to a NearShare host";

  return (
    <header className="ns-top sticky top-0 z-40 -mx-3 mb-6 px-4 pt-4 sm:-mx-6 sm:px-6">
      <div className="surface-float grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 rounded-3xl px-4 py-3">
        <div className="flex min-w-0 items-center gap-3">
          <motion.span
            animate={{ rotate: scanning ? 360 : 0 }}
            transition={scanning ? { duration: 1.4, repeat: Infinity, ease: "linear" } : spring}
            className="grid h-9 w-9 shrink-0 place-items-center rounded-2xl bg-primary text-primary-foreground"
          >
            <Radar className="h-4.5 w-4.5" strokeWidth={2} />
          </motion.span>
          <div className="min-w-0">
            <h1 className="flex items-center gap-2 truncate text-sm font-semibold tracking-tight">
              NearShare
              <span
                aria-hidden
                className={cn(
                  "h-1.5 w-1.5 rounded-full",
                  dotTone,
                  live && status !== "connected" && "animate-pulse",
                )}
              />
            </h1>
            {connected ? <button type="button" className="ns-connection-toggle" aria-expanded={expanded}
              aria-controls={connectionDetails} onClick={() => setExpanded((value) => !value)}>
              <span className="ns-connection-name">{hostName || "NearShare host"}</span>
              <ChevronDown size={14} aria-hidden />
            </button> : <p role="status" className="ns-status-text text-xs text-muted-foreground">{subtitle}</p>}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <AppearanceButton />
          <button className="appearance-trigger" type="button" aria-label="Settings"
            aria-current={settingsOpen ? "page" : undefined} onClick={onSettings}>
            <Settings size={19} aria-hidden />
          </button>
          {!connected && !host && (
            <Action size="sm" variant="primary" onClick={openConnect}>
              {live ? <PlugZap className="h-3.5 w-3.5" /> : <Plug className="h-3.5 w-3.5" />}
              {live ? "Reconnect" : "Connect"}
            </Action>
          )}
        </div>
        {connected && <p role="status" className="ns-network-state">{subtitle}</p>}
        <div id={connectionDetails} className="ns-connection-details" hidden={!connected || !expanded}>
          {address && <p className="wrap-anywhere text-sm text-muted-foreground">{address}</p>}
          {latencyMs > 0 && <p className="text-sm text-muted-foreground">Latency {latencyMs} ms</p>}
          <div className="flex flex-wrap gap-2">
            <Action className="min-h-12" variant="quiet" onClick={rescan} disabled={scanning}>{scanning ? "Scanning…" : "Scan for devices"}</Action>
            {!host && <Action className="min-h-12" variant="ghost" onClick={disconnect}><Unplug size={16} aria-hidden /> Forget this host</Action>}
          </div>
        </div>
      </div>
    </header>
  );
}
