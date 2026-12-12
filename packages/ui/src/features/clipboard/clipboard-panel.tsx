import { useEffect, useState } from "react";
import { motion } from "framer-motion";
import { Link2, Type, Palette, Copy, Share2 } from "lucide-react";
import { toast } from "sonner";
import { Panel, spring } from "@/components/ns/panel";
import { Action } from "@/components/ns/action";
import { useNearShare } from "../nearshare/store";

const icons = { link: Link2, text: Type, color: Palette } as const;

export function ClipboardPanel() {
  const clips = useNearShare((s) => s.clips);
  const live = useNearShare((s) => s.live);
  const bridge = useNearShare((s) => s.bridge);
  const [busy, setBusy] = useState(false);
  const [canRead, setCanRead] = useState(false);
  const [draft, setDraft] = useState("");
  useEffect(() => setCanRead(Boolean(navigator.clipboard?.readText)), []);

  async function copy(value: string) {
    try {
      if (navigator.clipboard?.writeText) await navigator.clipboard.writeText(value);
      else {
        const input = document.createElement("textarea");
        input.value = value;
        input.className = "fixed -left-[10000px]";
        document.body.append(input);
        try {
          input.select();
          if (!document.execCommand("copy")) throw new Error("Clipboard copy is unavailable.");
        } finally {
          input.remove();
        }
      }
      toast.success("Copied to this device");
    } catch {
      toast.error("Clipboard copy is unavailable.");
    }
  }

  const push = async () => {
    if (!live || !bridge) {
      toast("Connect to a host to sync your clipboard");
      return;
    }
    setBusy(true);
    try {
      const value = canRead && !draft ? await navigator.clipboard.readText() : draft;
      if (!value.trim()) {
        toast("Clipboard is empty");
        return;
      }
      await bridge.syncClipboard(value);
      setDraft("");
      toast.success("Clipboard shared with nearby devices");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Clipboard access denied");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel
      title="Clipboard"
      hint={live ? "Synced across paired devices" : "Connect to share clipboard text"}
      action={
        <Action size="sm" onClick={push} disabled={!live || busy || (!canRead && !draft.trim())}>
          <Share2 className="h-3.5 w-3.5" /> Push
        </Action>
      }
    >
      {live && !canRead && <textarea aria-label="Clipboard text to share" value={draft}
        onChange={(event) => setDraft(event.target.value)} placeholder="Paste text to share"
        className="mb-3 w-full rounded-xl bg-surface-sunken p-2 text-sm" />}
      {clips.length === 0 ? (
        <p className="rounded-2xl bg-surface-sunken px-3 py-6 text-center text-xs text-muted-foreground">
          Nothing shared yet. Copy something and hit Push.
        </p>
      ) : (
        <ul className="space-y-2">
          {clips.map((c, i) => {
            const Icon = icons[c.kind];
            return (
              <motion.li
                key={c.id}
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ ...spring, delay: Math.min(i, 6) * 0.04 }}
              >
                <button
                  onClick={() => void copy(c.value)}
                  className="group grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-2xl bg-surface-sunken px-3 py-2.5 text-left transition-colors hover:bg-accent hover:text-accent-foreground"
                >
                  <span className="grid h-8 w-8 shrink-0 place-items-center rounded-xl bg-surface">
                    {c.kind === "color" ? (
                      <span className="h-3.5 w-3.5 rounded-full" style={{ background: c.value }} />
                    ) : (
                      <Icon className="h-3.5 w-3.5" strokeWidth={1.9} />
                    )}
                  </span>
                  <span className="min-w-0">
                    <span className="block truncate text-sm font-medium">{c.value}</span>
                    <span className="block truncate text-[0.68rem] text-muted-foreground">
                      {c.from} · {c.at}
                    </span>
                  </span>
                  <Copy className="h-3.5 w-3.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-70" />
                </button>
              </motion.li>
            );
          })}
        </ul>
      )}
    </Panel>
  );
}
