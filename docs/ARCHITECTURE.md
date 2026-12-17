# NearShare architecture

## Responsibilities

| Component | Responsibility |
| --- | --- |
| `packages/host` | Fastify serves the static UI and is the authority for pairing, approvals, presence, uploads, downloads and inbox manifests. |
| `packages/ui` | Next.js exports the Devices opening page and a client-only Join entry. Zustand stores UI state and one transport provider handles the active role. |
| `packages/shared` | Shared types and implementations for chunks, hashes, relative paths and Private record framing. |
| `packages/desktop` | Electron runs the Windows host in a utility process. The shell provides the tray, inbox selection, native file actions and local credential storage. |
| `packages/mobile` | Capacitor wraps the client export. Android adds selection, share intake, discovery, local-network routing and a foreground transfer service. |

## Session and data flow

A local Host session creates an invitation and owns the approval prompt. Devices join with a short-lived code. The host issues a client grant with send, receive, notes and clipboard scopes. Admin operations require the local admin identity. See the [wire protocol](protocol-v2.md).

On desktop, Devices shows Start hosting and Join while idle. Starting the utility process replaces those actions with the invitation and roster in the same window. A loopback-only Electron endpoint serves the renderer and streams active-host HTTP and WebSocket traffic to Fastify. It checks the local authority and origin. Only the desktop preload supplies the host identity. Fastify still enforces loopback admin authentication and advertises its real LAN port. Standalone hosts open Devices through their token-bearing loopback shortcut. LAN devices and the Android static bundle open Join. Older local admin bookmarks redirect to Devices and retain their fragment.

Clients use HTTP for chunks and downloads. Authenticated WebSocket events carry presence, notes, clipboard and transfer notifications. A file transfer starts with a manifest and negotiated chunk size. A Standard upload stages chunks on the host. Direct reads acknowledged ranges into a native receiving app while the sender is still uploading. Finalization verifies a supplied digest before marking a file verified. The host keeps its inbox and resumable manifests across a restart.

## Storage

The standalone host defaults to the workspace `shared-inbox/`. Windows desktop uses the selected inbox or a NearShare folder under Documents. Run one host per inbox and keep manifests with their files. An application restart restores eligible upload metadata, completed history and host preferences. It starts a new pairing session.

Client History stores metadata separately from file bytes. The browser uses IndexedDB. Windows and Android use local SQLite. A native receiver can save files to a local inbox. For resend, the app reopens the source where permission is still valid or asks the user to select it again.

## Acknowledgements

- [Fastify](https://github.com/fastify/fastify/blob/main/LICENSE), [Next.js](https://github.com/vercel/next.js/blob/canary/license.md), [React](https://github.com/facebook/react/blob/main/LICENSE), [Electron](https://github.com/electron/electron/blob/main/LICENSE), [Capacitor](https://github.com/ionic-team/capacitor/blob/main/LICENSE), [Tailwind CSS](https://github.com/tailwindlabs/tailwindcss/blob/main/LICENSE) and [Zustand](https://github.com/pmndrs/zustand/blob/main/LICENSE) are MIT-licensed.
- [Lucide](https://lucide.dev/license) uses the ISC License, with applicable Feather icon notices. [ZXing for JS](https://github.com/zxing-js/library/blob/master/LICENSE) is Apache-2.0.
- The UI uses system font fallbacks and Material 3 guidance for color roles, navigation and touch targets. [Material 3](https://m3.material.io/)
