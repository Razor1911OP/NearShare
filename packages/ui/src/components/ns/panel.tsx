import { cn } from "@/lib/utils";
import { motion, type HTMLMotionProps } from "framer-motion";
import type { ReactNode } from "react";

export const spring = { type: "spring" as const, stiffness: 420, damping: 34, mass: 0.8 };
export const softSpring = { type: "spring" as const, stiffness: 220, damping: 28 };

interface PanelProps extends Omit<HTMLMotionProps<"section">, "children" | "title"> {
  title?: string;
  hint?: string;
  action?: ReactNode;
  children?: ReactNode;
  padded?: boolean;
  tone?: "default" | "raised";
}

export function Panel({
  title,
  hint,
  action,
  children,
  className,
  padded = true,
  tone = "default",
  ...rest
}: PanelProps) {
  return (
    <motion.section
      layout
      transition={softSpring}
      className={cn(
        "rounded-3xl",
        tone === "raised" ? "surface-raised" : "surface-panel",
        "overflow-hidden",
        className,
      )}
      {...rest}
    >
      {(title || action) && (
        <header className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-5 pt-5 sm:px-6">
          <div className="min-w-0">
            <h2 className="truncate text-[0.95rem] font-semibold tracking-tight">{title}</h2>
            {hint && <p className="mt-0.5 truncate text-xs text-muted-foreground">{hint}</p>}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </header>
      )}
      <div className={cn(padded && "px-5 pb-5 pt-4 sm:px-6")}>{children}</div>
    </motion.section>
  );
}

export function Chip({
  children,
  tone = "muted",
  className,
}: {
  children: ReactNode;
  tone?: "muted" | "primary" | "positive" | "signal";
  className?: string;
}) {
  const tones = {
    muted: "bg-muted text-muted-foreground",
    primary: "bg-primary-soft text-accent-foreground",
    positive: "bg-positive/12 text-positive",
    signal: "bg-signal/18 text-signal-foreground dark:text-signal",
  };
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[0.7rem] font-medium",
        tones[tone],
        className,
      )}
    >
      {children}
    </span>
  );
}
