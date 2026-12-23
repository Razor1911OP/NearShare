/** Device record as published by the NearShare host. */
export interface HostDevice {
  id: string;
  name: string;
  kind?: "laptop" | "phone" | "tablet" | "desktop" | "watch" | "iot";
  online: boolean;
  trusted: boolean;
  uploads?: number;
  pairedAt?: string;
  lastSeenAt?: string;
}

export interface HostUploadFile {
  originalName: string;
  relativePath: string;
  bytes: number;
  mimeType: string;
  sha256?: string;
}

export interface HostUpload {
  direct?: boolean;
  uploadId: string;
  senderId: string;
  senderName: string;
  senderRole?: "host" | "client";
  targetId?: string;
  targetRole?: "host" | "client";
  note?: string;
  files: HostUploadFile[];
  fileCount: number;
  totalBytes: number;
  receivedAt: string;
  startedAt?: string;
  mode?: "Turbo" | "Private";
  verified?: boolean;
}

export interface HostClipboardItem {
  type: string;
  content: string;
  senderId?: string;
  senderName?: string;
  at?: string;
}

export type HostTransferProgress = {
  id: string;
  senderId: string;
  targetId: string;
  name: string;
  total: number;
  done: number;
  speed: number;
  instantaneous: number;
  eta: number | null;
  state: "active" | "stalled" | "waiting" | "paused" | "verifying" | "abandoned" | "cancelled";
  lastActivity: number;
  direct?: boolean;
  private?: boolean;
  files: { name: string; path: string; bytes: number; chunks: number; totalChunks: number }[];
};

export type HostMessage = {
  transfers?: HostTransferProgress[];
  uploadId?: string; senderId?:string; name?:string; total?:number; received?:number; private?:boolean;
  type: string;
  host?: { id: string; name: string };
  self?: HostDevice;
  devices?: HostDevice[];
  device?: HostDevice;
  sender?: HostDevice;
  upload?: HostUpload;
  item?: HostClipboardItem;
  pairingCode?: string;
  noteId?: string;
  status?: string;
  text?: string;
  at?: string;
  fileCount?: number;
  targetId?: string;
  sessionId?: string;
  x?: number;
  y?: number;
  error?: string;
};


