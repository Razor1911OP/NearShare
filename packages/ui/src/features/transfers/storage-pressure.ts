export function storagePressure(free: number, total: number, required = 0): "primary" | "warning" | "critical" {
  if (required > free || free / total < 0.05) return "critical";
  if (free / total < 0.15) return "warning";
  return "primary";
}
