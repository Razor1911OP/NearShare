import { newId } from './identity';
import type { Capability, Device, DeviceKind, Transfer } from "./types";

import type { HostDevice, HostUpload } from '@nearshare/shared/protocol';
export type * from '@nearshare/shared/protocol';

const kindHints: [RegExp, DeviceKind][] = [
  [/iphone|pixel|galaxy|phone|android|oneplus|xiaomi/i, "phone"],
  [/ipad|tablet|tab\b/i, "tablet"],
  [/imac|mac ?studio|desktop|tower|pc\b/i, "desktop"],
  [/watch/i, "watch"],
  [/hub|sensor|pi\b|esp|node/i, "iot"],
];

export function inferKind(name: string): DeviceKind {
  for (const [re, kind] of kindHints) if (re.test(name)) return kind;
  return "laptop";
}

const baseCapabilities: Capability[] = ["files", "clipboard", "notes", "notify"];

export function toDevice(d: HostDevice, latencyMs: number): Device {
  return {
    id: d.id,
    name: d.name,
    kind: d.kind ?? inferKind(d.name),
    os: d.online ? "Paired" : "Last seen offline",
    status: d.online ? "online" : "offline",
    latencyMs,
    signal: d.online
      ? latencyMs > 0
        ? Math.max(0.25, Math.min(1, 60 / (latencyMs + 40)))
        : 0.9
      : 0.1,
    capabilities: baseCapabilities,
    link: "LAN",
    trusted: Boolean(d.trusted),
  };
}

export function toTransfer(u: HostUpload, selfId: string): Transfer {
  const first = u.files?.[0];
  const extra = (u.fileCount ?? u.files?.length ?? 1) - 1;
  return {
    id: u.uploadId,
    fileName: first
      ? extra > 0
        ? `${first.originalName} +${extra} more`
        : first.originalName
      : `${u.fileCount ?? 0} files`,
    bytes: u.totalBytes ?? 0,
    progress: 1,
    speedMbps: 0,
    deviceId: u.senderId === selfId ? (u.targetRole === "host" ? "host" : u.targetId ?? "host") : u.senderId,
    direction: u.senderId === selfId ? "out" : "in",
    state: "done",
    direct:u.direct,
    encryption: u.mode==="Private" ? "Private" : "LAN",
    verified: Boolean(u.verified),
    uploadId: u.uploadId,
    files: u.files ?? [],
    at: u.receivedAt,
  };
}

export function makeDeviceIdentity() {
  const idKey = "nearshare:deviceId";
  const nameKey = "nearshare:deviceName";
  let id = "";
  let name = "";
  try {
    id = localStorage.getItem(idKey) ?? localStorage.getItem("ns.deviceId") ?? "";
    name = localStorage.getItem(nameKey) ?? localStorage.getItem("ns.deviceName") ?? "";
  } catch {
    /* ignore */
  }
  if (!id) {
    id = newId();
    try {
      localStorage.setItem(idKey, id);
    } catch {
      /* ignore */
    }
  }
  if (!name) name = guessDeviceName();
  return { id, name };
}

export function persistDeviceName(name: string) {
  try {
    localStorage.setItem("nearshare:deviceName", name);
  } catch {
    /* ignore */
  }
}

function guessDeviceName() {
  if (typeof navigator === "undefined") return "This device";
  const ua = navigator.userAgent;
  if (/iPhone/i.test(ua)) return "iPhone";
  if (/iPad/i.test(ua)) return "iPad";
  if (/Android/i.test(ua)) return "Android phone";
  if (/Macintosh/i.test(ua)) return "Mac";
  if (/Windows/i.test(ua)) return "Windows PC";
  if (/Linux/i.test(ua)) return "Linux box";
  return "This device";
}


