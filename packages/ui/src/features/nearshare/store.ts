import { newId } from './identity';
import { create } from "zustand";
import type { ClipItem, ConnectionStatus, Device, Note, Transfer } from "./types";
import type { HostClipboardItem, HostDevice, HostUpload } from "./protocol";
import { toDevice, toTransfer } from "./protocol";
import type { StagedFile } from "./upload";
import type { HostTransferProgress } from "@nearshare/shared/protocol";

/** Wired by useTransport once a live socket exists. */
export interface TransportBridge {
  send: (msg: Record<string, unknown>) => boolean;
  upload: (staged: StagedFile[], targetId?: string, recoveryId?: string, historyId?: string) => Promise<boolean>;
  syncClipboard: (value: string) => Promise<void>;
}

interface NearShareState {
  live: boolean;
  status: ConnectionStatus;
  error: string | null;
  serverLabel: string;
  hostName: string;
  hostId: string;
  selfId: string;
  selfName: string;
  latencyMs: number;

  devices: Device[];
  uploads: HostUpload[];
  transfers: Transfer[];
  liveTransfers: HostTransferProgress[];
  notes: Note[];
  clips: ClipItem[];
  activeDeviceId: string | null;
  dragging: boolean;
  remoteDrag: { id: string; name: string; x: number; y: number } | null;
  scanning: boolean;
  bridge: TransportBridge | null;

  setActiveDevice: (id: string | null) => void;
  setDragging: (v: boolean) => void;
  rescan: () => void;
  sendNote: (deviceId: string, body: string) => void;

  // transport surface
  setBridge: (b: TransportBridge | null) => void;
  setStatus: (status: ConnectionStatus, error?: string | null) => void;
  setIdentity: (p: {
    selfId: string;
    selfName: string;
    hostName?: string;
    hostId?: string;
    serverLabel?: string;
  }) => void;
  setLatency: (ms: number) => void;
  goLive: () => void;
  goOffline: () => void;
  applyDevices: (list: HostDevice[]) => void;
  applyUpload: (upload: HostUpload) => void;
  applyClip: (item: HostClipboardItem) => void;
  addNote: (note: Note) => void;
  setNoteStatus: (id: string, status: NonNullable<Note["status"]>) => void;
  upsertTransfer: (t: Transfer) => void;
  patchTransfer: (id: string, patch: Partial<Transfer>) => void;
}

const timeLabel = () => new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

export const useNearShare = create<NearShareState>((set, get) => ({
  live: false,
  status: "offline",
  error: null,
  serverLabel: "",
  hostName: "NearShare host",
  hostId: "",
  selfId: "",
  selfName: "This device",
  latencyMs: 0,

  devices: [],
  uploads: [], transfers: [], liveTransfers: [],
  notes: [],
  clips: [],
  activeDeviceId: null,
  dragging: false,
  remoteDrag: null,
  scanning: false,
  bridge: null,

  setActiveDevice: (id) => set({ activeDeviceId: id }),
  setDragging: (v) => set({ dragging: v }),
  rescan: () => {
    set({ scanning: true });
    get().bridge?.send({ type: "devices-request" });
    setTimeout(() => set({ scanning: false }), 1200);
  },

  sendNote: (deviceId, body) => {
    const { live, bridge, selfName } = get();
    const noteId = newId();
    const note: Note = {
      id: noteId,
      deviceId,
      author: "You",
      body,
      at: timeLabel(),
      mine: true,
      ...(live ? { status: "sending" as const } : {}),
    };
    set((s) => ({ notes: [...s.notes, note] }));
    if (live && bridge) {
      bridge.send({
        type: "send-note",
        noteId,
        text: body,
        targetId: deviceId === "host" ? "" : deviceId,
      });
      void selfName;
    }
  },

  setBridge: (bridge) => set({ bridge }),
  setStatus: (status, error = null) => set({ status, error }),
  setIdentity: (p) =>
    set((s) => ({
      selfId: p.selfId,
      selfName: p.selfName,
      hostName: p.hostName ?? s.hostName,
      hostId: p.hostId ?? s.hostId,
      serverLabel: p.serverLabel ?? s.serverLabel,
    })),
  setLatency: (ms) => set({ latencyMs: ms }),

  goLive: () =>
    set({ live: true, devices: [], uploads: [], transfers: [], liveTransfers: [], notes: [], clips: [], activeDeviceId: null }),
  goOffline: () =>
    set({
      live: false,
      status: "offline",
      devices: [],
      uploads: [], transfers: [], liveTransfers: [],
      notes: [],
      clips: [],
      activeDeviceId: null,
      bridge: null,
      hostId: "",
    }),

  applyDevices: (list) => {
    const { selfId, latencyMs, activeDeviceId } = get();
    const devices = list.filter((d) => d.id !== selfId).map((d) => toDevice(d, latencyMs));
    set({
      devices,
      activeDeviceId: devices.some((d) => d.id === activeDeviceId) ? activeDeviceId : null,
    });
  },

  applyUpload: (upload) => {
    set(s=>({uploads:[upload,...s.uploads.filter(item=>item.uploadId!==upload.uploadId)].slice(0,1000)}));
    const t = toTransfer(upload, get().selfId);
    get().upsertTransfer(t);
  },

  applyClip: (item) => {
    const kind: ClipItem["kind"] = /^https?:\/\//i.test(item.content)
      ? "link"
      : /^#[0-9a-f]{3,8}$/i.test(item.content.trim())
        ? "color"
        : "text";
    set((s) => ({
      clips: [
        {
          id: newId(),
          kind,
          value: item.content,
          from: item.senderName || "Unknown device",
          at: timeLabel(),
        },
        ...s.clips,
      ].slice(0, 50),
    }));
  },

  addNote: (note) => set((s) => ({ notes: [...s.notes, note] })),
  setNoteStatus: (id, status) =>
    set((s) => ({ notes: s.notes.map((n) => (n.id === id ? { ...n, status } : n)) })),

  upsertTransfer: (t) =>
    set((s) => {
      const exists = s.transfers.some((x) => x.id === t.id);
      return {
        transfers: exists
          ? s.transfers.map((x) => (x.id === t.id ? { ...x, ...t } : x))
          : [t, ...s.transfers],
      };
    }),

  patchTransfer: (id, patch) =>
    set((s) => ({ transfers: s.transfers.map((t) => (t.id === id ? { ...t, ...patch } : t)) })),
}));

export function formatBytes(bytes: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let i = 0;
  let v = bytes;
  while (v >= 1024 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v.toFixed(v < 10 && i > 1 ? 1 : 0)} ${units[i]}`;
}

export function etaFor(t: Transfer) {
  if (t.state !== "active" || t.speedMbps <= 0) return "—";
  const remaining = t.bytes * (1 - t.progress);
  const seconds = remaining / ((t.speedMbps * 1_000_000) / 8);
  if (seconds < 60) return `${Math.max(1, Math.round(seconds))}s`;
  return `${Math.round(seconds / 60)}m ${Math.round(seconds % 60)}s`;
}

