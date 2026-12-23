# Changelog

Changes follow the [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) format. Preview builds are local until published.

## [Unreleased]

## [0.5.0] - 2026-12-23

### Added

- Windows hosting controls, invitations, approvals and device management on the Devices tab.
- A separate opt-in APK for testing Android Wi-Fi and hotspot hosting, with foreground service controls and exports to the inbox folder you choose. The standard APK stays client-only.
- Live transfer speed, ETA and interruption states, remembered device names and optional cleanup of managed partial transfers.
- Palette-aware backgrounds and motion controls for Material and Glass.

### Changed

- Transfer and storage screens share the same progress meters, show low-storage states and group completed files.

## [0.4.1-preview.7]

### Added

- Integrated the Android LAN engine with the Devices page through a native start, status and stop bridge. The normal APK keeps the Host card gated.
- Added compositor-driven waves, a motion preference, and automatic pauses during scrolling and when the app is hidden.
- Added host transfer progress, speed, ETA, stall and sender-disconnect states to the shared connection.
- Added stable device names, optional name packs, renaming and an offline roster.
- Added guarded partial-transfer cleanup, retention settings, and cleanup history for hosts and native clients. Auto-clean is opt-in.

## [0.4.1-preview.6]

### Added

- Added an instrumented Android host with a Wi-Fi and hotspot listener, LAN discovery beacons, static Join delivery, and verified copies to the Android folder selected in Storage.
- Added procedural night dunes and a matching dawn scene for all palettes, with Full, Reduced and Off settings.
- Added a transfer and storage gallery with contrast checks for Material and Glass.

### Changed

- Unified transfer and storage meters, added low and critical storage states, and moved chunk counts into transfer details.
- Grouped completed files into a collapsible list with an aggregate count and available Save actions.

## [0.4.1-preview.5]

### Added

- Added authenticated WebSocket presence, resumable Direct and Private transfers, and history to the Kotlin hosting candidate.
- Added an Android debug foreground service with a Stop action and an isolated provider that reuses the Windows host's OPAQUE implementation. Android continues to open as a client.

### Fixed

- Revoking a candidate client now also invalidates its cached Private approval.
- Candidate notes send a delivery receipt to the sender and deliver the note to the recipient.

## [0.4.1-preview.4]

### Changed

- Centered the Join card, clarified six-digit entry, added one QR scan action with alternate ways to join, and moved file history into Recent.
- Added checks for five viewport sizes and rendered pairing contrast across all 12 palettes in both styles and color modes.

## [0.4.1-preview.3]

### Changed

- Moved hosting status, invitations, approvals, devices and diagnostics onto Devices.
- Windows starts and stops its local host in the existing app window. Android and LAN browsers open directly to Join.
- Previous host links redirect to Devices locally and Join on another device.

## [0.4.1-preview.2]

### Fixed

- Retry interrupted Direct responses before writing the affected range. Keep partial files when finalization finds an incomplete receive.
- Validate Android's saved folder before receiving, reopen the picker at the last selected folder where supported, and account for both the app inbox and exported copy on shared storage.
- Exclude already-saved files from the remaining space estimate when resuming a Windows Direct receive.

## [0.4.1-preview.1]

### Added

- Added Storage settings for Windows and Android Direct receive, with writable-folder checks, free space, and saved locations.
- Added Windows History controls to open or locate a saved file and an inline notice when the Windows host uses a fallback port.

### Changed

- Increased light palette color across all 12 accents in Material and Glass.
- Fit the Send choices above the action bar on compact screens and moved Settings to the header.

## [0.4.0] - 2026-12-17

### Added

- Added Material 3 and Liquid Glass, 12 palettes with coordinated light and dark variants, and live QR scanning with an offline decoder.
- Added a top transfer card with progress and outgoing Pause and Cancel controls.

### Changed

- Reworked the sliding tab pill and added an Android landscape rail that responds to keyboard visibility.
- Scoped the consented Windows LAN firewall action to the executable, bound port and local subnet.

### Fixed

- Kept Android running when switching styles and kept the Join form open when its Appearance panel closes.
- Restored Pause and Cancel after resuming the same upload. Revoking a client ends its active uploads and downloads.

## [0.4.0-preview.5]

### Fixed

- Apply Material 3 and Liquid Glass changes inside the app without changing the active Android launcher component.
- Keep the Join form open when its Appearance panel closes.

### Changed

- Make Glass surfaces visibly translucent. Reduced effects keeps transparency and removes blur. High contrast uses opaque surfaces.

## [0.4.0-preview.4]

### Added

- Added live QR scanning for Electron, Android and compatible browser sessions, with inline retry feedback and the existing offline QR decoder. Pairing still requires a separate confirmation.

### Changed

- Reworked Material 3 and Liquid Glass for the shared Windows, Android and web UI. Slate, Orange, Purple and Rose use the supplied color boards. All 12 palettes have five-color previews and coordinated light and dark surfaces.
- Added a direction-aware sliding indicator that stretches and settles in Liquid Glass. Rapid selection changes retarget the same pill, and system reduced motion makes selection immediate.

### Fixed

- Fixed the landscape navigation rail and tied Android navigation visibility to the native keyboard state.
- Fixed Pause and Cancel after resuming an upload under the same transfer ID.

## [0.4.0-preview.3]

### Fixed

- Apply client revocation to uploads already being received or assembled. Keep acknowledged resumable chunks and discard incomplete legacy multipart uploads.

## [0.4.0-preview.2]

### Fixed

- Stop active Turbo downloads when the Host revokes the client. Keep browser download tickets tied to the paired device for the whole download.

## [0.4.0-preview.1]

### Added

- Added independent Material and Glass styles, 12 palettes, Android wallpaper colors, and reduced background effects.
- Replaced tab layout animation with a single transform-driven indicator and expanded mobile navigation.
- Added a top transfer card with real progress and outgoing pause and cancel.
- Rebuilt launcher, desktop, and web icons from shared artwork. Android can switch launcher icons with Style.
- Added copyable local invitations and an Android app link with an explicit confirmation. QR image and manual pairing remain available.
- Added scoped Windows firewall consent and a verified inbox copy fallback. Android detects changes to a native file source during transfer.

## [0.3.0] - 2026-12-14

### Added

- Added NearShare Direct negotiation over paired sockets, concurrent sends and receives, bounded positional writes, per-file SHA-256, recipient confirmation and automatic native inbox saving. Standard transfers remain available in browsers.
- Added Explorer-style Windows and touch-friendly Android inboxes with folders, search, selection, filtering, previews and local file actions. Host changes update the manifest and preserve removed bytes in a per-transfer trash directory.
- Integrated section tabs into the Windows title bar. Added motion-aware startup and loading states, sliding accent pills, system theme selection and persisted desktop display preferences.
- Added host and receiver free-space checks, native chunk sizing based on recent throughput, and isolated Direct benchmarks and regression tests.

### Fixed

- Improved Windows and Android client credential persistence across forced exit. Android excludes pairing credentials from backups and disables Capacitor bridge logging.
- Kept the saved client session when a newer window takes over the connection. Revoking the client still closes the active connection and clears its saved credential.
- Prevented a delayed reconnect response from interrupting a new pairing after the client forgets a host.
- Returned Private clients to Join with a fresh-code prompt when a restarted host could no longer confirm their saved session.
- Restored the saved session into memory without writing it back into the credential store during startup.
- Saved the Host’s Private mode and approval choices per inbox so a restart preserves the selected pairing policy.
- Fixed packaged Windows Host startup by removing a runtime TypeScript import from the embedded server.
- Kept restored History newest-first and allowed legacy default-inbox uploads to resume when a client explicitly selects the current Host.
- Checked recorded chunks against their files during startup so resume retries missing or truncated chunks.
- Kept a stable client identity across Windows launcher restarts and fresh pairing so local History can recognize earlier transfers.
- Restored upload retry from History when the Host dashboard restarts or when a client explicitly selected the Host as its destination.
- Fixed Android QR image decoding with the bundled decoder. The Android relay can also use a directly attached hotspot when Android exposes it as a local network.

## 0.2.0 preview

### Added

- Added the Windows opening screen with explicit Join and Host choices, remembered roles, and a confirmation when ending an active session.
- Added host discovery on desktop and Android. Each UDP announcement contains only the host name and port. Pairing still requires a valid code.
- Added the protocol v2 specification and reference conformance checks. The Windows installer configures Private-profile LAN access, and the tray still exposes start on login.
- Added searchable, per-device history, offline access, retention, resend and retry. Web uses IndexedDB. Windows and Android use local SQLite. Android can reopen files whose native document permissions are still present.
- Limited client history, file notifications and downloads to files the client sent or was selected to receive. New completed records keep their transfer mode, start time and digest verification state across host restart.
- Android, iOS and plain web remain Join-only. Native Android hosting, browser Lite hosting, iOS device verification and Android host battery measurements are pending.

## Appearance and workspace

- Added Orange, Green, Cyan, Purple, Red, and Yellow accents with light, dark, and high-contrast modes.
- Added loopback-authenticated host participation in the existing file, clipboard and note flows.
- Added full-page Send and Inbox views, a touch-friendly file picker, a recipient dialog, and Android Back handling. Kept the existing chunk upload and resume formats.

## Early workspace changes

### A · Workspace and host

Moved Fastify into the pnpm workspace, kept the inbox in place and restored the existing 7.59 GB record. Added atomic session manifest writes and chunk-length checks. The host resumed and downloaded a new 2 GiB + 17-byte test file across restarts with a matching SHA-256.

### B · Static Lovable UI

Ported the dashboard to Next.js App Router and removed the old build entry points. Added folder staging, a pairing QR, host diagnostics, a worker for incremental SHA-256 and a LAN-compatible device ID. Retained local drag work in the repository. The static export and TypeScript build passed. A Chrome smoke test paired through the exported UI and uploaded 2 GiB + 17 bytes and matched the host digest through its SHA-256 worker. Two physical devices and full cross-screen drag preview parity remain pending.

### C · Desktop

Added an Electron embedded host, tray, inbox picker, start on login, update-feed support and installer configuration. Built and installed the unsigned Windows x64 NSIS package with Electron 43.9.2. The installed host paired on an isolated port, resumed a 2 GiB + 17-byte transfer across restarts, and streamed the file back with matching SHA-256. Signed updates and phone acceptance remain pending.

### D and E · Mobile

Added Capacitor project sync, Android share receive and folder selection, and iOS build configuration. Native device tests, in-app QR scanning, mDNS and OS-managed mobile uploads remain pending.

### F · Regression checks

Added an isolated large-file smoke test and verified the existing history through the moved host.

### Network diagnostics and transfer recovery

- Added IPv4 binding, free-port fallback, health and diagnostic routes, and dynamic LAN and QR addresses.
- Added HTTP, WebSocket and transfer probes, report copying, and Windows profile and firewall controls.
- Added Android Wi-Fi routing, local HTTP restrictions and a foreground transfer service. Capacitor sync passed. Android SDK compilation and on-device behavior remain unverified.
- Increased new large browser chunks to 8 MiB, overlapped hashing with transfer, made duplicate chunk writes atomic and added recovery by upload ID after address changes.
- Removed the seeded UI data and narrowed store subscriptions. Windows Chrome passed all diagnostics and 20 tab switches without a stuck selection. Native icon and animated background work remains pending.

### Host and Client roles

- Added the local authenticated Host dashboard and separate Join route. Pairing uses short-lived, single-use codes, default approval, throttling, client tokens and token-authenticated WebSockets.
- Added client revocation, Windows Safe Storage and Android Keystore integration. Kept client recovery, transfer manifests and inbox history behind client authentication.
- Verified role boundaries, QR invitation contents, expiry and reuse rejection, IP throttling, WebSocket revocation and a verified 2 GiB + 17 byte transfer on Windows. Android bundle sync passed. Physical Android and Private transfer encryption remain open.
- Restored client connection diagnostics after the role split. Windows Chrome verified fallback QR decoding, approval, all three diagnostic stages and live revocation. The Windows x64 package passed Host fallback-port and client session re-launch tests.
- Built a client-only Next.js export for Android. Capacitor sync verified that the host route and its JavaScript are absent. Native compilation and physical-device tests remain open.
- Added protocol tests for code-authenticated OPAQUE key exchange, encrypted 8 MiB records and stream framing across fragmented reads.

### Private transfer integration

- Added the Host Private setting and matching Join flow. Private invitations require OPAQUE, preserve single-use codes and host approval, and deliver session credentials in an authenticated encrypted reply.
- Applied session encryption and replay protection to HTTP and WebSocket traffic. Private downloads stream authenticated records through the same host inbox without changing its file format or recovery manifests.
- Verified encrypted pairing, diagnostics and secure session restoration with the packaged Windows executable. The Private HTTP regression resumed, restored and downloaded 2 GiB + 17 bytes with matching SHA-256. Revoking a client interrupted an in-flight Private download.
- Compiled the client-only Android debug APK on Windows with JDK 21, Android SDK 36 and Build Tools 35.0.0. Verified its package ID, APK signature and Join-only route assets. Android now closes and discards incomplete Private destinations when the app is destroyed, where the document provider permits deletion.
- Enforced client scopes on HTTP routes and WebSocket messages. The Join UI checks whether the host requires Private pairing before submitting a standard code and rejects redirects during pairing.
- Verified the Windows native Save As flow with a Private file spanning two authenticated records. The saved 8 MiB + 23 byte file matched the original SHA-256.
