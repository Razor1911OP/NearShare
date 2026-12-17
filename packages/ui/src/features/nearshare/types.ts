export type DeviceKind = "laptop" | "phone" | "tablet" | "desktop" | "watch" | "iot";

export type DeviceStatus = "online" | "idle" | "pairing" | "offline";

export type Capability = "files" | "clipboard" | "notes" | "camera" | "notify" | "iot";

export type ConnectionStatus = "offline" | "connecting" | "connected" | "denied";

export interface Device {
  id: string;
  name: string;
  kind: DeviceKind;
  os: string;
  status: DeviceStatus;
  latencyMs: number;
  signal: number; // 0..1 connection quality
  battery?: number; // 0..100
  capabilities: Capability[];
  link: "Wi-Fi Direct" | "LAN" | "Bluetooth LE";
  trusted: boolean;
}

export interface TransferFile {
  originalName: string;
  relativePath: string;
  bytes: number;
  mimeType: string;
  sha256?: string;
}

export interface Transfer {
  direct?: boolean;
  phase?: "queued" | "sending" | "receiving" | "verifying" | "finalizing";
  fileCount?:number;
  id: string;
  fileName: string;
  bytes: number;
  progress: number; // 0..1
  speedMbps: number;
  deviceId: string;
  direction: "in" | "out";
  state: "active" | "done" | "paused" | "failed" | "cancelled";
  encryption: string;
  verified: boolean;
  /** Present for completed host uploads — enables download links. */
  uploadId?: string;
  files?: TransferFile[];
  at?: string;
  error?: string;
}

export interface Note {
  id: string;
  deviceId: string;
  author: string;
  body: string;
  at: string;
  mine: boolean;
  status?: "sending" | "delivered" | "read";
}

export interface ClipItem {
  id: string;
  kind: "text" | "link" | "color";
  value: string;
  from: string;
  at: string;
}
