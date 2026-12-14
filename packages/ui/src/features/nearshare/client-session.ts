import { Capacitor } from "@capacitor/core";
import { nativeNetwork } from "./native-network";
import { createPrivateSocketCodec, privateSocketProof, privateSocketProtocol } from "@nearshare/shared/private-socket";

export type ClientSession = { base: string; token: string; expiresAt: number; name: string; id: string; sessionKey?: string };
type Vault = {
  read(): Promise<string | null>;
  write(value: string | null): Promise<void>;
  download?(url: string): Promise<void>;
  beginPrivateDownload?(name: string): Promise<string | null>;
  writePrivateDownload?(id: string, bytes: Uint8Array): Promise<void>;
  finishPrivateDownload?(id: string, complete: boolean): Promise<void>;
};
declare global { interface Window { nearShareVault?: Vault } }
const key = "nearshare:client-session";
let current: ClientSession | null = null;

function vault(): Vault {
  if (window.nearShareVault) return window.nearShareVault;
  if (Capacitor.isPluginAvailable("NearShareNetwork")) {
    return { read: async () => (await nativeNetwork.readSession()).value ?? null, write: (value) => nativeNetwork.writeSession({ value }) };
  }
  return {
    read: async () => localStorage.getItem(key),
    write: async (value) => {
      if (value) localStorage.setItem(key, value);
      else localStorage.removeItem(key);
    },
  };
}

export async function restoreClientSession() {
  const previous = current;
  try {
    localStorage.removeItem("nearshare:session");
    const raw = await vault().read();
    if (!raw || current !== previous) return null;
    const session = JSON.parse(raw) as ClientSession | null;
    if (!session || session.expiresAt <= Date.now() || !/^[A-Za-z0-9_-]{43}$/.test(session.token) ||
        (session.sessionKey !== undefined && !/^[A-Za-z0-9_-]{86}$/.test(session.sessionKey))) {
      await saveClientSession(null);
      return null;
    }
    current = session;
    return session;
  } catch { return null; }
}

export async function saveClientSession(value: ClientSession | null) {
  current = value;
  try { await vault().write(value ? JSON.stringify(value) : null); } catch { /* memory-only session */ }
}

export function clientSession(base: string) {
  return current?.base === base && current.expiresAt > Date.now() ? current : null;
}

export function authorizedFetch(base: string, url: string, init: RequestInit = {}) {
  const session = clientSession(base);
  if (session?.sessionKey) {
    const credentials = { token: session.token, sessionKey: session.sessionKey };
    return import("@nearshare/shared/private-fetch").then(({ privateFetch }) => privateFetch(url, init, credentials));
  }
  const headers = new Headers(init.headers);
  if (session) headers.set("Authorization", `Bearer ${session.token}`);
  return fetch(url, { ...init, headers, redirect: "error" });
}

export async function checkClientSession(base: string, url: string) {
  const privateSession = Boolean(clientSession(base)?.sessionKey);
  try {
    return await authorizedFetch(base, url, { signal: AbortSignal.timeout(6000) });
  } catch (error) {
    if (privateSession) {
      const { UnverifiedPrivateResponse } = await import("@nearshare/shared/private-fetch");
      if (error instanceof UnverifiedPrivateResponse && (error.status === 401 || error.status === 403)) return null;
    }
    throw error;
  }
}

export function openClientSocket(url: string, session: ClientSession) {
  if (!session.sessionKey) return { socket: new WebSocket(url, ["nearshare.v1", session.token]), codec: null };
  const proof = privateSocketProof(session.sessionKey, url);
  const socket = new WebSocket(url, [privateSocketProtocol, session.token, proof]);
  socket.binaryType = "arraybuffer";
  return { socket, codec: createPrivateSocketCodec(session.sessionKey, proof, false) };
}

