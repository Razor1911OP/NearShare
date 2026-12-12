import { cn } from "@/lib/utils";
import { motion } from "framer-motion";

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

export function ProgressRing({
  value,
  size = 96,
  stroke = 8,
  label,
  sub,
}: {
  value: number;
  size?: number;
  stroke?: number;
  label?: string;
  sub?: string;
}) {
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <div className="relative grid place-items-center" style={{ width: size, height: size }}>
      <svg
        width={size}
        height={size}
        className="-rotate-90"
        role="img"
        aria-label={`${Math.round(value * 100)}%`}
      >
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          strokeWidth={stroke}
          className="stroke-border fill-none"
        />
        <motion.circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          strokeWidth={stroke}
          strokeLinecap="round"
          className="fill-none stroke-primary"
          style={{ strokeDasharray: c }}
          animate={{ strokeDashoffset: c * (1 - value) }}
          transition={{ type: "spring", stiffness: 90, damping: 22 }}
        />
      </svg>
      <div className="absolute text-center">
        <div className="text-numeric text-lg font-semibold">
          {label ?? `${Math.round(value * 100)}%`}
        </div>
        {sub && <div className="text-[0.65rem] text-muted-foreground">{sub}</div>}
      </div>
    </div>
  );
}

export function ProgressBar({ value }: { value: number }) {
  return <progress className="transfer-progress" aria-label="Transfer progress" max={1} value={Math.min(1, Math.max(0, value))} />;
}
