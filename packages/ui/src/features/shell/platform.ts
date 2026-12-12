export type DiscoveredHost = { name: string; url: string };

declare global {
  interface Window {
    nearShareDesktop?: {
      info(): Promise<{ hosting: boolean; lastRole?: "host" | "join" }>;
      startHost(): Promise<void>;
      stopHost(): Promise<void>;
      rememberJoin(): Promise<void>;
      discover(): Promise<DiscoveredHost[]>;
      revealInbox(uploadId: string, relativePath: string): Promise<void>;
    };
  }
}
