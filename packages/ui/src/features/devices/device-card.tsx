import { droppedFiles } from "../files/selection";
import type { StagedFile } from "@nearshare/shared/upload";
import { toast } from "sonner";
import { motion } from "framer-motion";
import { Laptop, Smartphone, Tablet, Monitor, Watch, Cpu, BatteryMedium, Zap } from "lucide-react";
import { cn } from "@/lib/utils";
import { Chip, spring } from "@/components/ns/panel";
import { ProgressBar, SignalBars } from "@/components/ns/meters";
import { formatBytes, useNearShare } from "../nearshare/store";
import { progressValue, transferStateLabel } from "../transfers/live-transfer";
import type { Device, DeviceKind } from "../nearshare/types";

const icons: Record<DeviceKind, typeof Laptop> = {
  laptop: Laptop,
  phone: Smartphone,
  tablet: Tablet,
  desktop: Monitor,
  watch: Watch,
  iot: Cpu,
};

const capLabel: Record<string, string> = {
  files: "Files",
  clipboard: "Clipboard",
  notes: "Notes",
  camera: "Camera",
  notify: "Notify",
  iot: "IoT",
};

const statusTone = {
  online: "bg-positive",
  idle: "bg-signal",
  pairing: "bg-primary",
  offline: "bg-border-strong",
} as const;

export function DeviceCard({
  device,
  dragging,
  onOpen,
  onMove,
  onDrop,
  compact = false,
}: {
  device: Device;
  dragging: boolean;
  onOpen: () => void;
  onMove: (x: number, y: number) => void;
  onDrop: (files?: StagedFile[]) => void;
  compact?: boolean;
}) {
  const Icon = icons[device.kind];
  const armed = dragging && device.status !== "offline";
  const active = useNearShare((state) => state.liveTransfers.find((item) =>
    (item.senderId === device.id || item.targetId === device.id) && item.state !== "abandoned" && item.state !== "cancelled"));

  return (
    <motion.button
      type="button"
      onClick={onOpen}
      onDragOver={(event) => {
        event.preventDefault();
        onMove(event.clientX / window.innerWidth, event.clientY / window.innerHeight);
      }}
      onDrop={(e) => {
        e.preventDefault();
        void droppedFiles(e.dataTransfer).then(onDrop, () => toast.error("Could not read dropped files."));
      }}
      initial={{ opacity: 0, y: 12 }}
      animate={{ opacity: 1, y: armed ? -6 : 0, scale: armed ? 1.02 : 1 }}
      whileHover={{ y: -4 }}
      whileTap={{ scale: 0.985 }}
      transition={spring}
      className={cn(
        "group relative w-full overflow-hidden rounded-3xl text-left",
        compact ? "min-h-12 p-2" : "p-5",
        armed ? "surface-float ring-2 ring-primary/60" : "surface-panel",
      )}
    >
      <div className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3">
        <span
          className={cn(
            "grid shrink-0 place-items-center rounded-2xl",
            compact ? "size-8" : "size-11",
            "bg-primary-soft text-accent-foreground",
          )}
        >
          <Icon className="h-5 w-5" strokeWidth={1.9} />
        </span>
        <span className="min-w-0">
          <span className="flex items-center gap-2">
            <span className="truncate text-sm font-semibold">{device.name}</span>
            <span className={cn("h-1.5 w-1.5 shrink-0 rounded-full", statusTone[device.status])} />
          </span>
          <span className="mt-0.5 block truncate text-xs text-muted-foreground">
            {device.os} · {device.link}
          </span>
        </span>
        {!compact && <SignalBars value={device.signal} className="shrink-0" />}
      </div>
      {active && <span className="mt-2 block space-y-1">
        <span className="block text-xs text-muted-foreground">
          {active.state === "active" ? active.senderId === device.id ? "Sending" : "Receiving" : transferStateLabel[active.state]}
          {active.speed > 0 ? " · " + formatBytes(active.speed) + "/s" : ""}
        </span>
        <ProgressBar label={`Transfer with ${device.name}`} value={progressValue(active)} tone={active.state === "stalled" ? "warning" : "primary"} />
      </span>}

      {!compact && <>
      <div className="mt-4 grid grid-cols-3 gap-2 rounded-2xl bg-surface-sunken px-3 py-2.5">
        <Stat
          icon={<Zap className="h-3 w-3" />}
          label="latency"
          value={device.latencyMs ? `${device.latencyMs}ms` : "—"}
        />
        <Stat label="quality" value={`${Math.round(device.signal * 100)}%`} />
        <Stat
          icon={device.battery ? <BatteryMedium className="h-3 w-3" /> : undefined}
          label="battery"
          value={device.battery ? `${device.battery}%` : "—"}
        />
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        {device.capabilities.slice(0, 4).map((c) => (
          <Chip key={c}>{capLabel[c]}</Chip>
        ))}
        {device.trusted && <Chip tone="positive">Trusted</Chip>}
        {device.status === "pairing" && <Chip tone="signal">Pairing…</Chip>}
      </div>
      </>}

      {armed && (
        <motion.span
          layoutId={`drop-${device.id}`}
          className="pointer-events-none absolute inset-x-5 bottom-4 text-center text-xs font-medium text-primary"
        >
          Release to send
        </motion.span>
      )}
    </motion.button>
  );
}

function Stat({ icon, label, value }: { icon?: React.ReactNode; label: string; value: string }) {
  return (
    <span className="min-w-0">
      <span className="flex items-center gap-1 text-[0.62rem] uppercase tracking-wide text-muted-foreground">
        {icon}
        {label}
      </span>
      <span className="text-numeric mt-0.5 block truncate text-sm font-medium">{value}</span>
    </span>
  );
}
