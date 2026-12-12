export function diagnoseError(error: unknown, target: string, pageProtocol?: string): {
  kind: "cleartext-blocked" | "dns" | "refused" | "timeout" | "unclassified";
  message: string;
  fix: string;
};
