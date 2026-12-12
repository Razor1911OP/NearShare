import { Capacitor, registerPlugin } from "@capacitor/core";

export const nativeNetwork = registerPlugin<{
  openRelay(options: { host: string; port: number }): Promise<{ port: number }>;
  startTransfer(): Promise<void>;
  finishTransfer(): Promise<void>;
  readSession(): Promise<{ value?: string }>;
  writeSession(options: { value: string | null }): Promise<void>;
}>("NearShareNetwork");
const relayUrls = new Map<string, string>();

export function nativeProxyFor(base: string) {
  return relayUrls.get(base) ?? base;
}

export async function prepareNativeConnection(base: string) {
  if (!base || !Capacitor.isPluginAvailable("NearShareNetwork")) return base;
  const target = new URL(base);
  if (target.protocol !== "http:") return base;
  const { port } = await nativeNetwork.openRelay({ host: target.hostname, port: Number(target.port || 80) });
  const relay = `http://127.0.0.1:${port}`;
  relayUrls.set(base, relay);
  return relay;
}

export async function nativeTransfer() {
  if (!Capacitor.isPluginAvailable("NearShareNetwork")) return () => {};
  await nativeNetwork.startTransfer();
  return () => { void nativeNetwork.finishTransfer().catch(() => {}); };
}

