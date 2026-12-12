import { useRef, useState } from "react";
import { Action } from "@/components/ns/action";
import { normalizeBase } from "../nearshare/server-url";
import { testConnection, type DiagnosticStep } from "../nearshare/diagnostics";
import { prepareNativeConnection } from "../nearshare/native-network";
import { diagnoseError } from "../nearshare/diagnostic-errors.mjs";

export function ConnectionDiagnostics({ server = "" }: { server?: string }) {
  const [steps, setSteps] = useState<DiagnosticStep[]>([]);
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [target, setTarget] = useState("");
  const text = useRef<HTMLTextAreaElement>(null);
  const diagnosticText = JSON.stringify({ target, checks: steps }, null, 2);
  return <details className="rounded-2xl bg-surface-sunken p-3 text-xs">
    <summary className="cursor-pointer font-semibold">Network diagnostics</summary>
    <Action size="sm" className="mt-3" disabled={busy} onClick={async () => {
      setBusy(true);
      setCopied(false);
      setSteps([]);
      const base = normalizeBase(server);
      setTarget(base || location.origin);
      try {
        if (server.trim() && !base) {
          setSteps([{ stage: "Network setup", status: "failed", detail: "Invalid host address.", fix: "Enter the LAN address shown by the host." }]);
          return;
        }
        await prepareNativeConnection(base);
        await testConnection(base, (step) => setSteps((current) => [...current, step]));
      } catch (error) {
        const failure = diagnoseError(error, server, window.location.protocol);
        setSteps([{ stage: "Network setup", status: "failed", detail: `${failure.kind}: ${failure.message}`, fix: failure.fix }]);
      } finally {
        setBusy(false);
      }
    }}>{busy ? "Testing connection…" : "Test connection"}</Action>
    {steps.length > 0 && <>
      <ol className="mt-3 space-y-2" aria-live="polite">
        {steps.map((step) => <li key={step.stage}>
          <strong>{step.stage}</strong> · {step.status} · {step.detail}
          {step.fix && <p>{step.fix}</p>}
        </li>)}
      </ol>
      <textarea ref={text} aria-label="Diagnostic report" readOnly value={diagnosticText}
        className="mt-3 w-full rounded-lg bg-surface px-2 py-1 font-mono" rows={3} />
      <Action size="sm" className="mt-2" onClick={async () => {
        try {
          if (!navigator.clipboard?.writeText) throw new Error("Clipboard unavailable");
          await navigator.clipboard.writeText(diagnosticText);
          setCopied(true);
        } catch {
          text.current?.focus();
          text.current?.select();
          setCopied(document.execCommand("copy"));
        }
      }}>{copied ? "Copied" : "Copy diagnostic report"}</Action>
    </>}
  </details>;
}

