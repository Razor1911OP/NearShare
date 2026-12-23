import { cn } from "@/lib/utils";
import { useEffect, useRef, useState, type CSSProperties } from "react";

export function SignalBars({ value, className }: { value: number; className?: string }) {
  const bars = [0.25, 0.5, 0.75, 1];
  return (
    <span className={cn("inline-flex items-end gap-[2px]", className)} aria-hidden>
      {bars.map((b, i) => (
        <span
          key={b}
          style={{ height: `${5 + i * 3}px` }}
          className={cn(
            "w-[3px] rounded-full transition-colors",
            value >= b ? "bg-positive" : "bg-border-strong",
          )}
        />
      ))}
    </span>
  );
}

export function ProgressBar({ value, label = "Transfer progress", valueText, tone = "primary", motion = "still" }: {
  value?: number;
  label?: string;
  valueText?: string;
  tone?: "primary" | "warning" | "critical";
  motion?: "still" | "moving" | "paused";
}) {
  const target = value === undefined ? undefined : Math.max(0, Math.min(1, value));
  const [shown, setShown] = useState({ target, valueText });
  const lastPaint = useRef(0);
  useEffect(() => {
    const paint = () => {
      lastPaint.current = performance.now();
      setShown({ target, valueText });
    };
    const wait = motion === "moving" ? Math.max(0, 100 - (performance.now() - lastPaint.current)) : 0;
    const timer = window.setTimeout(paint, wait);
    return () => window.clearTimeout(timer);
  }, [target, valueText, motion]);

  const waiting = value === undefined;
  return <span className="ns-meter" role="progressbar" aria-label={label}
    aria-valuenow={waiting ? undefined : Math.round((shown.target ?? 0) * 100)}
    aria-valuetext={waiting ? valueText : shown.valueText} data-tone={tone}
    data-motion={waiting ? "waiting" : motion}>
    <span className="ns-meter-fill" style={{ "--progress": shown.target ?? 0 } as CSSProperties} />
  </span>;
}
