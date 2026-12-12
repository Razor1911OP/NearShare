import { useShallow } from "zustand/react/shallow";
import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { SendHorizonal, Check, CheckCheck, Clock } from "lucide-react";
import { Panel, spring } from "@/components/ns/panel";
import { useNearShare } from "../nearshare/store";

export function NotesPanel({ threadId, setThreadId }: {
  threadId: string | null;
  setThreadId: (id: string) => void;
}) {
  const { notes, devices, sendNote, live } = useNearShare(useShallow((state) => ({ notes: state.notes, devices: state.devices, sendNote: state.sendNote, live: state.live })));
  const [draft, setDraft] = useState("");

  const threads = useMemo(
    () =>
      live
        ? [{ id: "host", name: "Everyone" }, ...devices.map((d) => ({ id: d.id, name: d.name }))]
        : devices.map((d) => ({ id: d.id, name: d.name })),
    [devices, live],
  );
  const active = threads.find((t) => t.id === threadId) ?? threads[0];
  const items = notes.filter(
    (n) => !active || n.deviceId === active.id || (active.id === "host" && n.deviceId === "host"),
  );

  if (!active) {
    return (
      <Panel title="Notes" hint="No devices yet">
        <p className="rounded-2xl bg-surface-sunken px-3 py-6 text-center text-xs text-muted-foreground">
          Pair a device to start a thread.
        </p>
      </Panel>
    );
  }

  return (
    <Panel
      title="Notes"
      hint={live ? "Delivered over the local link" : "Connect to send a note"}
      action={
        threads.length > 1 ? (
          <select
            value={active.id}
            onChange={(e) => setThreadId(e.target.value)}
            aria-label="Note thread"
            className="max-w-[9rem] rounded-xl bg-surface-sunken px-2.5 py-1.5 text-xs outline-none"
          >
            {threads.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        ) : null
      }
    >
      <div className="space-y-4">
        {items.length === 0 && (
          <p className="rounded-2xl bg-surface-sunken px-3 py-6 text-center text-xs text-muted-foreground">
            No notes in this thread yet.
          </p>
        )}
        <AnimatePresence initial={false}>
          {items.map((n) => (
            <motion.div
              key={n.id}
              layout
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={spring}
              className="min-w-0"
            >
              <p className="flex items-center gap-1.5 text-[0.65rem] uppercase tracking-wide text-muted-foreground">
                {n.mine ? "You" : n.author} · {n.at}
                {n.mine && n.status === "sending" && <Clock className="h-3 w-3" />}
                {n.mine && n.status === "delivered" && <Check className="h-3 w-3 text-positive" />}
                {n.mine && n.status === "read" && <CheckCheck className="h-3 w-3 text-positive" />}
              </p>
              <p
                className={
                  n.mine
                    ? "mt-1 wrap-anywhere text-sm leading-relaxed text-foreground"
                    : "mt-1 wrap-anywhere border-l-2 border-primary/40 pl-3 text-sm leading-relaxed text-foreground"
                }
              >
                {n.body}
              </p>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      <form
        className="mt-5 grid grid-cols-[minmax(0,1fr)_auto] items-center gap-2 rounded-2xl bg-surface-sunken p-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          if (!live) return;
          sendNote(active.id, draft.trim());
          setDraft("");
        }}
      >
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder={`Write to ${active.name}…`}
          aria-label="Write a note"
          className="min-w-0 bg-transparent px-3 py-2 text-base outline-none placeholder:text-muted-foreground"
        />
        <button
          type="submit"
          aria-label="Send note"
          disabled={!live || !draft.trim()}
          className="grid size-12 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground"
        >
          <SendHorizonal className="h-4 w-4" />
        </button>
      </form>
    </Panel>
  );
}
