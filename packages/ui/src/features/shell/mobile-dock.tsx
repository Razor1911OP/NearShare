import { motion } from "framer-motion";
import { LayoutGrid, Send, MessageSquare, Clipboard } from "lucide-react";
import { cn } from "@/lib/utils";
import { spring } from "@/components/ns/panel";

export type Section = "devices" | "send" | "notes" | "clipboard";

const items: { key: Section; label: string; icon: typeof LayoutGrid }[] = [
  { key: "devices", label: "Devices", icon: LayoutGrid },
  { key: "send", label: "Send", icon: Send },
  { key: "notes", label: "Notes", icon: MessageSquare },
  { key: "clipboard", label: "Clips", icon: Clipboard },
];

export function MobileDock({
  value,
  onChange,
}: {
  value: Section;
  onChange: (s: Section) => void;
}) {
  return (
    <nav
      aria-label="Sections"
      className="fixed inset-x-3 bottom-3 z-40 lg:hidden"
      style={{ paddingBottom: "env(safe-area-inset-bottom)" }}
    >
      <div className="surface-float flex items-center gap-1 rounded-3xl p-1.5">
        {items.map(({ key, label, icon: Icon }) => {
          const active = value === key;
          return (
            <button
              key={key}
              onClick={() => onChange(key)}
              aria-current={active}
              className={cn(
                "relative flex min-h-11 flex-1 flex-col items-center justify-center gap-0.5 rounded-2xl px-2 py-2 text-[0.65rem] font-medium transition-colors",
                active ? "text-primary-foreground" : "text-muted-foreground",
              )}
            >
              {active && (
                <motion.span
                  layoutId="dock-pill"
                  transition={spring}
                  className="absolute inset-0 -z-10 rounded-2xl bg-primary"
                />
              )}
              <Icon className="h-4 w-4" strokeWidth={1.9} />
              {label}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
