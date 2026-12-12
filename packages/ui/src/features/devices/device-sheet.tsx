import { useShallow } from "zustand/react/shallow";
import { useRef } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Clipboard, FileUp, MessageSquare, Bell, X, ShieldCheck } from "lucide-react";
import { toast } from "sonner";
import { Action } from "@/components/ns/action";
import { Chip, spring } from "@/components/ns/panel";
import { useNearShare } from "../nearshare/store";

const quickActions = [
  { key: "files", label: "Send files", icon: FileUp },
  { key: "clipboard", label: "Push clipboard", icon: Clipboard },
  { key: "notes", label: "Open note", icon: MessageSquare },
  { key: "notify", label: "Ping device", icon: Bell },
] as const;

export function DeviceSheet({ onOpenNote }: { onOpenNote: (id: string) => void }) {
  const { devices, activeDeviceId, setActiveDevice, live, bridge } = useNearShare(useShallow((state) => ({ devices: state.devices, activeDeviceId: state.activeDeviceId, setActiveDevice: state.setActiveDevice, live: state.live, bridge: state.bridge })));
  const device = devices.find((d) => d.id === activeDeviceId) ?? null;
  const picker = useRef<HTMLInputElement>(null);

  const run = async (key: (typeof quickActions)[number]["key"]) => {
    if (!device) return;
    if (key === "files") {
      if (live && bridge) {
        picker.current?.click();
        return;
      }
      setActiveDevice(null);
      return;
    }
    if (key === "clipboard") {
      if (!live || !bridge) {
        toast("Connect to a host to sync your clipboard");
      } else {
        try {
          const value = await navigator.clipboard.readText();
          await bridge.syncClipboard(value);
          toast.success("Clipboard shared");
        } catch (err) {
          toast.error(err instanceof Error ? err.message : "Clipboard access denied");
        }
      }
    }
    if (key === "notes") onOpenNote(device.id);
    if (key === "notify") {
      if (live && bridge) {
        if (bridge.send({ type: "transfer-offer", targetId: device.id, fileCount: 0, names: [] })) {
          toast.success(`Ping sent to ${device.name}`);
        } else {
          toast.error("The host connection is offline.");
        }
      }
    }
    setActiveDevice(null);
  };

  return (
    <AnimatePresence>
      {device && (
        <motion.div
          className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:items-center sm:p-6"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
        >
          <button
            aria-label="Close device actions"
            onClick={() => setActiveDevice(null)}
            className="absolute inset-0 bg-foreground/25 backdrop-blur-[3px]"
          />
          <motion.div
            role="dialog"
            aria-label={`${device.name} actions`}
            initial={{ y: 40, opacity: 0, scale: 0.98 }}
            animate={{ y: 0, opacity: 1, scale: 1 }}
            exit={{ y: 30, opacity: 0, scale: 0.98 }}
            transition={spring}
            className="surface-float relative w-full max-w-lg rounded-t-4xl p-6 sm:rounded-4xl"
          >
            <input
              ref={picker}
              type="file"
              multiple
              className="sr-only"
              onChange={async (e) => {
                const files = Array.from(e.target.files ?? []);
                e.target.value = "";
                const targetId = device.id;
                setActiveDevice(null);
                if (files.length && bridge) {
                  await bridge.upload(
                    files.map((file) => ({ file, relativePath: file.name })),
                    targetId,
                  );
                }
              }}
            />
            <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-border-strong sm:hidden" />
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start gap-3">
              <div className="min-w-0">
                <h3 className="truncate text-lg font-semibold">{device.name}</h3>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {device.os} · {device.link}
                  {device.latencyMs ? ` · ${device.latencyMs}ms` : ""}
                </p>
              </div>
              <Action
                size="icon"
                variant="ghost"
                aria-label="Close"
                onClick={() => setActiveDevice(null)}
              >
                <X className="h-4 w-4" />
              </Action>
            </div>

            <div className="mt-4 flex flex-wrap gap-1.5">
              <Chip tone="primary">
                <ShieldCheck className="h-3 w-3" />{" "}
                {device.trusted ? "Trusted device" : "Untrusted"}
              </Chip>
              <Chip tone="positive">{Math.round(device.signal * 100)}% link quality</Chip>
              {device.battery !== undefined && <Chip>{device.battery}% battery</Chip>}
            </div>

            <div className="mt-5 grid gap-2">
              {quickActions
                .filter((action) => live && device.capabilities.includes(action.key) &&
                  (action.key !== "clipboard" || typeof navigator !== "undefined" && !!navigator.clipboard))
                .map(({ key, label, icon: Icon }, i) => (
                  <motion.button
                    key={key}
                    initial={{ opacity: 0, y: 8 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ ...spring, delay: 0.03 * i }}
                    onClick={() => void run(key)}
                    className="flex items-center gap-3 rounded-2xl bg-surface-sunken px-4 py-3 text-left text-sm font-medium transition-colors hover:bg-accent hover:text-accent-foreground"
                  >
                    <Icon className="h-4 w-4 shrink-0" strokeWidth={1.9} />
                    {label}
                  </motion.button>
                ))}
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
