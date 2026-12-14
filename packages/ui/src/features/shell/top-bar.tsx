import { useShallow } from "zustand/react/shallow";
import { motion } from "framer-motion";
import { Radar, Plug, PlugZap, Unplug } from "lucide-react";
import { Action } from "@/components/ns/action";
import { spring } from "@/components/ns/panel";
import { cn } from "@/lib/utils";
import { AppearanceButton } from "./appearance";
import { useNearShare } from "../nearshare/store";
import { useTransportContext } from "../nearshare/transport-provider";

export function TopBar() {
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

  const subtitle = !live
    ? "Connect to a NearShare host"
    : status === "connected"
      ? `${hostName} · ${serverLabel} · ${online} online${latencyMs ? ` · ${latencyMs}ms` : ""}`
      : status === "denied"
        ? "Pairing rejected"
        : "Connecting to host…";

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
            <p key={status} role="status" className="ns-status-text truncate text-[0.7rem] text-muted-foreground">{subtitle}</p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2">
          <AppearanceButton />
          {connected ? (
            <Action size="sm" variant="quiet" onClick={rescan}>
              {scanning ? "Scanning…" : "Scan"}
            </Action>
          ) : !host && (
            <Action size="sm" variant="primary" onClick={openConnect}>
              {live ? <PlugZap className="h-3.5 w-3.5" /> : <Plug className="h-3.5 w-3.5" />}
              {live ? "Reconnect" : "Connect"}
            </Action>
          )}
          {live && !host && (
            <Action size="sm" variant="ghost" onClick={disconnect} aria-label="Forget this host">
              <Unplug className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Forget host</span>
            </Action>
          )}
        </div>
      </div>
    </header>
  );
}
