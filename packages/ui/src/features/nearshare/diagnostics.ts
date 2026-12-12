import { apiUrl, wsUrl } from "./server-url";
import { diagnoseError } from "./diagnostic-errors.mjs";
import { authorizedFetch, clientSession, openClientSocket, type ClientSession } from "./client-session";

export type DiagnosticStep = { stage: string; status: "passed" | "failed" | "skipped"; detail: string; fix?: string };
const timeout = 6000;

async function checkSocket(base: string, session: ClientSession) {
  await new Promise<void>((resolve, reject) => {
    const { socket, codec } = openClientSocket(wsUrl("/events?diagnostic=1", base), session);
    const timer = setTimeout(() => finish(new Error("WebSocket handshake timed out")), timeout);
    const finish = (error?: Error) => {
      clearTimeout(timer);
      socket.onmessage = socket.onerror = socket.onclose = null;
      socket.close();
      if (error) reject(error);
      else resolve();
    };
    socket.onmessage = (event) => {
      try {
        const message = codec ? codec.decode(new Uint8Array(event.data)) : JSON.parse(event.data);
        if (message?.type !== "diagnostic") throw new Error("Unexpected WebSocket reply");
        finish();
      } catch (error) { finish(error instanceof Error ? error : new Error(String(error))); }
    };
    socket.onerror = () => finish(new Error("WebSocket upgrade failed"));
    socket.onclose = () => finish(new Error("WebSocket closed before the diagnostic reply"));
  });
}

export async function testConnection(base: string, report: (step: DiagnosticStep) => void) {
  const target = base || window.location.origin;
  const check = async (stage: string, run: () => Promise<string>) => {
    try {
      const detail = await run();
      report({ stage, status: "passed", detail });
      return true;
    } catch (error) {
      const result = diagnoseError(error, target, window.location.protocol);
      report({ stage, status: "failed", detail: `${result.kind}: ${result.message}`, fix: result.fix });
      return false;
    }
  };
  if (!await check("HTTP health", async () => {
    if (window.location.protocol === "https:" && target.startsWith("http:")) {
      throw new Error("Cleartext blocked by the dashboard's HTTPS origin");
    }
    const response = await fetch(apiUrl("/api/health", base), { cache: "no-store", signal: AbortSignal.timeout(timeout) });
    if (!response.ok) throw new Error(`Host returned HTTP ${response.status}`);
    const health = await response.json();
    if (!health.ok || !Number.isInteger(health.port)) throw new Error("The server is not a NearShare diagnostics host");
    return `NearShare ${health.version}, TCP ${health.port}`;
  })) return;

  const session = clientSession(base);
  if (!session) {
    const detail = "Pair with this host to test authenticated traffic.";
    report({ stage: "WebSocket upgrade", status: "skipped", detail });
    report({ stage: "Small upload and download", status: "skipped", detail });
    return;
  }
  await check("WebSocket upgrade", async () => {
    await checkSocket(base, session);
    return "Received the host's diagnostic reply";
  });
  await check("Small upload and download", async () => {
    const sent = crypto.getRandomValues(new Uint8Array(1024));
    const response = await authorizedFetch(base, apiUrl("/api/diagnostics/transfer", base), {
      method: "POST", headers: { "Content-Type": "application/octet-stream" }, body: sent,
      signal: AbortSignal.timeout(timeout),
    });
    if (!response.ok) throw new Error(`Host returned HTTP ${response.status}`);
    const received = new Uint8Array(await response.arrayBuffer());
    if (received.length !== sent.length || received.some((byte, index) => byte !== sent[index])) {
      throw new Error("Returned bytes differ from the upload");
    }
    return "1 KiB round trip verified byte for byte";
  });
}

