/** Device record as published by the NearShare host. */
export interface HostDevice {
  id: string;
  name: string;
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
  uploadId: string;
  senderId: string;
  senderName: string;
  targetId?: string;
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

export type HostMessage = {
  type: string;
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


