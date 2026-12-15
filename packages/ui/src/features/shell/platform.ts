export type DiscoveredHost = { name: string; url: string };

declare global {
  interface Window {
    nearShareDesktop?: {
      inbox(options: Record<string, unknown>): Promise<{offset?:number; done?:boolean; image?:string; files?:{uploadId:string;relativePath:string;bytes:number;receivedAt:string}[]}>;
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
    };
  }
}
