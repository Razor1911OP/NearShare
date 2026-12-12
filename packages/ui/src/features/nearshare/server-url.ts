import { nativeProxyFor } from "./native-network";

/**
 * Decides which NearShare host the UI talks to.
 * 1. localStorage override (set from the Connect sheet)
 * 2. NEXT_PUBLIC_NEARSHARE_SERVER build-time env
 * 3. same origin
 */
const STORAGE_KEY = "nearshare:serverUrl";

function envBase() {
  try {
    return (process.env.NEXT_PUBLIC_NEARSHARE_SERVER ?? "").trim();
  } catch {
    return "";
  }
}

export function normalizeBase(value: string | null | undefined) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  const withScheme = /^https?:\/\//i.test(raw) ? raw : `http://${raw}`;
  try {
    const u = new URL(withScheme);
    if (!["http:", "https:"].includes(u.protocol) || u.username || u.password) return "";
    return u.origin;
  } catch {
    return "";
  }
}

export function getServerBase() {
  if (typeof window === "undefined") return "";
  let stored = "";
  try {
    stored = localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    /* private mode */
  }
  return normalizeBase(stored) || normalizeBase(envBase());
}

export function setServerBase(value: string) {
  const normalized = normalizeBase(value);
  try {
    if (normalized) localStorage.setItem(STORAGE_KEY, normalized);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
  return normalized;
}

export function apiUrl(path: string, base?: string) {
  const p = path.startsWith("/") ? path : `/${path}`;
  const b = nativeProxyFor(base ?? getServerBase());
  return b ? `${b}${p}` : p;
}

export function wsUrl(path: string, base?: string) {
  const p = path.startsWith("/") ? path : `/${path}`;
  const b = nativeProxyFor(base ?? getServerBase());
  if (b) return `${b.replace(/^http/i, "ws")}${p}`;
  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  return `${protocol}://${window.location.host}${p}`;
}

export function serverLabel(base?: string) {
  const b = base ?? getServerBase();
  if (b) return b.replace(/^https?:\/\//, "");
  if (typeof window === "undefined") return "same origin";
  return window.location.host;
}
