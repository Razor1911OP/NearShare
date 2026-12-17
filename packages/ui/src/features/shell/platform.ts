export type DiscoveredHost = { name: string; url: string };
export type StorageStatus = {
  path: string; label: string; free?: number; total?: number; fileSystem?: string;
  warnings: string[]; canChange: boolean; canOpen?: boolean; canAsk: boolean;
  ask: boolean; busy: boolean; host?: boolean; nextPath?: string;
};

declare global {
  interface Window {
    nearShareDesktop?: {
      inbox(options: Record<string, unknown>): Promise<{offset?:number; done?:boolean; image?:string; files?:{uploadId:string;relativePath:string;bytes:number;receivedAt:string}[]}>;
      storage?(operation: string, ask?: boolean): Promise<StorageStatus>;
      windows: boolean;
      fixFirewall(): Promise<boolean>;
      preferences(options?:Record<string,string>):Promise<Record<string,string>>;
      chrome(dark: boolean): Promise<void>;
      info(): Promise<{ hosting: boolean; lastRole?: "host" | "join" }>;
      startHost(): Promise<void>;
      stopHost(): Promise<void>;
      rememberJoin(): Promise<void>;
      deviceId(): Promise<string>;
      discover(): Promise<DiscoveredHost[]>;
      revealInbox(uploadId: string, relativePath: string): Promise<void>;
      locateFile?(fields: { id: string; name: string; bytes: number; sha256?: string }): Promise<void>;
    };
  }
}
