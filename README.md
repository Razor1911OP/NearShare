# NearShare

NearShare shares files, clipboard text and notes over the LAN. Fastify serves the Lovable dashboard as a Next.js static export and owns all sessions, presence and inbox files.

## NearShare 0.3.0

[Release and installers](https://github.com/Razor1911OP/NearShare/releases/tag/v0.3.0) · [Verification and performance](docs/verification-0.3.0.md)

The local [0.4.0-preview.4 review](docs/verification-0.4.0-preview.4.md) includes screenshots and Windows and Android test results. Open **Appearance** and choose **Material 3** or **Liquid Glass**. The palette, light or dark mode, and accessibility preferences are independent.

Choose **Host a session** on Windows. On the other device, choose **Join a session**, scan the QR or type the code and approve the request on Windows. Select the device under **Send**. Two connected native apps negotiate **Direct** by default. Turn it off in Settings to use Standard for new transfers. Browser sessions always use Standard.

Direct starts writing incoming ranges to a temporary destination while the sender is still sending. It keeps a host archive for History and resume. A sender sees confirmation after a receiving app finishes checking the saved files. When Windows is the host, the selected host inbox is the destination. A Windows client stores downloads under `Downloads/NearShare/<transfer ID>`. Android uses an app-private inbox. Use **Open with** or **Save a copy** before uninstalling the Android app. Only accept files from devices you trust.

Open **Inbox** to search within a folder, switch views, select a sender or change sorting. Choose Date to group by day. Double-click a file on Windows or tap it on Android. Right-click or choose the three dots for file actions. Ctrl and Shift extend selections on Windows. Long-press to select on Android. Moving a file uses a folder relative to its own transfer. Deleting a host file moves it to `.nearshare-trash` in that transfer directory. Client actions change the local copy only. Original transfers remain recorded in History.

## Web

With Node.js 24 and pnpm 11.25.0:

```sh
pnpm install --frozen-lockfile
pnpm build
pnpm start
```

Open the local admin link printed by the host. Open the LAN address from a different device to enter the pairing code and request approval. When running `pnpm dev`, start the host separately and enter its URL from the Join page.

The original `shared-inbox/` remains the default. Keep the session manifests beside the files to preserve history and resume data. Configure the host with `NEARSHARE_INBOX`, `NEARSHARE_UI_DIR`, `HOST`, `PORT` or `DEVICE_HOST`. Use `NEXT_PUBLIC_NEARSHARE_SERVER` for an optional build-time host URL.

Resume by selecting the same files with the same sender and destination. Standard finalization needs room for both parts and assembled files. Direct uses one staged file per destination file. The default 2 GiB request and multipart cap is independent of chunked file size.

## Desktop

```sh
pnpm desktop
pnpm package:desktop --win
pnpm package:desktop --mac
pnpm package:desktop --linux
```

Build installers on their target OS. The tray opens the dashboard, sets start on login and selects an inbox. Folder changes take effect after restart. Development uses the repository inbox. Installed builds default to `Documents/NearShare/shared-inbox`. Select the original inbox from the tray to use it directly.

Quit from the tray to release the bound port shown in the Host dashboard. The update client accepts an HTTPS feed through `NEARSHARE_UPDATE_URL`. Production updates need release metadata and signed platform installers.

The opening screen offers **Join a session** and **Host a session**. Leave from client Settings or stop from the Host Hub or tray to return to the opening screen. The Windows installer requests administrator rights and adds an executable-scoped TCP rule for private networks and the local subnet. Use one host process per inbox. `NEARSHARE_PORT` selects the starting port for an isolated test.

## Mobile

```sh
pnpm mobile:sync android
pnpm --filter @nearshare/mobile android
pnpm mobile:sync ios
pnpm --filter @nearshare/mobile ios
```

Sync builds the client-only static export and generates the platform project if needed. For Android, use JDK 21, SDK Platform 36 and Build Tools 35.0.0. Build with Android Studio or run `gradlew.bat :app:assembleDebug` in `packages/mobile/android`. The debug APK is at `app/build/outputs/apk/debug/app-debug.apk`. For iOS, use macOS and a Capacitor 8-compatible Xcode version. Set the local-network usage description in Xcode and configure local networking for HTTP LAN hosts. Archive and sign in Xcode.

Choose a nearby host or scan its QR, then complete pairing. The Android live scanner asks for camera access when opened. You can also choose an existing QR image or enter the pairing code. **Advanced connection settings** accepts a manual address. Android's native document picker reads seekable files in chunks and uses a temporary cache copy for providers that do not support seeking. Share-sheet imports also use the cache. If a provider removes a saved file or its permission, select it again to resend.

**0.3.0 platform status** Windows can host or join. Android, plain web and iOS are Join-only. Native Android hosting and browser Lite hosting are pending. The iOS project is configured, with physical-device testing pending.

## Platform capabilities

| Capability | Web | Electron | Android | iOS |
| --- | --- | --- | --- | --- |
| Direct | Standard only | Host and client | Client, emulator verified | Standard only |
| Inbox | Browse and save | Explorer views, local file management | Touch views, local file management | Web experience, device testing pending |
| Pairing | Code, QR link or image | Code or QR image | Code or QR image, device test pending | Code or QR image, device test pending |
| Discovery | QR or manual URL | Nearby hosts via UDP and the embedded host beacon | Multiple nearby hosts via UDP and manual URL, device test pending | Manual host URL configured |
| Folder send | Browser folder picker or recursive drop | Folder picker or recursive drop | Native folder picker, nested upload verified on emulator | WebView support needs testing |
| Background transfer | Foreground, resumable | Tray keeps host running | Foreground service for long sends and Direct receive, screen-off verified on emulator | Foreground, resumable |
| Share-sheet receive | — | — | Native Android intent bridge, device test pending | — |
| Camera | — | — | System capture input, device test pending | System capture input, device test pending |
| Notifications | In-app | In-app | In-app | In-app, device test pending |

The Join sheet reads a QR image from the file picker or from the system camera where the device offers it. The system camera can also open the QR link in a browser. mDNS and OS-managed mobile background uploads are pending.

## Verification

Run `pnpm check`, `pnpm test:protocol` and `pnpm test:history`. See the [protocol v2 specification](docs/protocol-v2.md). Run `node scripts/verify-large-transfer.mjs` with and without `--private`. Add `--host-device` to exercise explicitly selecting the Host from the roster. Each run uses a separate inbox and port 18787, resumes 2 GiB + 17 bytes after a restart, verifies the completed history entry and compares the downloaded SHA-256. Allow about 4.1 GiB of temporary space.

## File history

Open **History** in a session or **View file history** on the opening screen. History stores transfer metadata in IndexedDB on web, in a desktop SQLite database, or in Android's app-private SQLite database. It is available without the host. Files themselves remain in their original locations or the host inbox. The history privacy controls can disable history, clear it on leaving or set a retention period. Deleting history does not remove completed files.

Use **Resend** or **Retry transfer** to bring the original selection back into Send. When a document source cannot be reopened, select the original files and folder paths. Downloading a received file requires a connection to its host.


## Building the 0.3.0 packages

Run from the repository root with the prerequisites above. The packaging commands below use Windows PowerShell.

```powershell
pnpm check
pnpm test:protocol
pnpm test:history
pnpm mobile:sync android
Push-Location packages/mobile/android
./gradlew.bat :app:testDebugUnitTest :app:assembleDebug
Pop-Location
pnpm build
pnpm --filter @nearshare/desktop exec electron-builder --win nsis --x64 --publish never
```

The Windows build uses Electron's [custom title bar and Window Controls Overlay](https://www.electronjs.org/docs/latest/tutorial/custom-title-bar). Android uses [FileProvider](https://developer.android.com/training/secure-file-sharing/setup-sharing) for read-only access to files selected for opening. No new npm or Gradle dependency was introduced in 0.3.0.

## Workspace dependencies

- Host carries Fastify, Fastify multipart/static, ws, qrcode and qrcode-terminal from the original implementation.
- UI carries React, Tailwind CSS, tw-animate-css, Framer Motion, Lucide, Sonner, clsx, tailwind-merge and Zustand from the Lovable project. Next.js 16.5 provides App Router static export. Tailwind PostCSS builds the styles. TypeScript and Node/React types check the port. Capacitor Core detects native platforms and exposes their bridge.
- Shared uses hash-wasm for incremental SHA-256 in a browser worker. Private transfers use `@serenity-kit/opaque` 1.1.0 for code-authenticated key exchange, `@noble/hashes` 2.2.0 for HKDF key derivation, and `@noble/ciphers` 2.4.0 for authenticated encryption. [OPAQUE integration](https://opaque-auth.com/docs/get-started/add-to-existing-project) · [Noble hashes](https://github.com/paulmillr/noble-hashes) · [Noble ciphers](https://github.com/paulmillr/noble-ciphers)
- The Join screen uses `@zxing/library` 0.23.0 to read invitation images when the browser barcode detector is unavailable. [ZXing library](https://www.npmjs.com/package/@zxing/library)
- Desktop adds Electron 43 for the shell and utility process, electron-builder 26 for installers and electron-updater 6 for release updates.
- Mobile uses Capacitor Core, CLI, Android and iOS 8.5 for platform configuration and sync. The Android share receiver and folder picker use native Android and Capacitor APIs.

[Next.js static exports](https://nextjs.org/docs/app/guides/static-exports) · [Electron releases](https://releases.electronjs.org/) · [electron-builder updates](https://www.electron.build/docs/features/auto-update/) · [Capacitor 8 requirements](https://capacitorjs.com/docs/v8/getting-started/environment-setup)

## Network diagnostics and recovery

NearShare starts at TCP 8787 and tries the next 31 ports when the preferred port is occupied. The Host dashboard's QR and network details use the bound port. The automated diagnostics checks cover HTTP health, an authenticated WebSocket upgrade and a small upload and download. Browsers can hide the underlying cause of a network error. The classifier labels those cases as unclassified.

Open **Advanced connection settings**, then **Network diagnostics** in the Join dialog to check reachability before pairing. Once paired, **Test connection** also checks the authenticated WebSocket and compares a 1 KiB upload/download byte for byte. **Copy diagnostic report** includes the tested address and the result of each check.

On Windows, the Electron tray's **Allow LAN access through Windows Firewall** action requests elevation. It scopes the rule to the app executable, bound TCP port and local subnet. The diagnostics report shows the Windows network profile.

When the host's IP address changes, pair again at the new URL. Choose the same file and destination, then enter the original upload ID under **Resume from another address**. Keep the upload ID private. A successful recovery keeps the saved chunks and their original chunk size. New large browser uploads request 8 MiB chunks and hash the file during transfer.

For HTTP on Android, use the host's private IPv4 address. The WebView allows cleartext to loopback, and the Android bridge binds the outgoing socket to Wi-Fi or a directly connected local network exposed by Android 15 or later. For a phone-hosted hotspot, use the Windows address on the hotspot. The app starts a data-sync foreground service for long uploads. If the system suspends the WebView or the app closes, reselect the same file to resume. Android targets SDK 36. [Android network capabilities](https://developer.android.com/reference/android/net/NetworkCapabilities#NET_CAPABILITY_LOCAL_NETWORK) · [Local-network permission](https://developer.android.com/privacy-and-security/local-network-permission) · [Network security configuration](https://developer.android.com/privacy-and-security/security-config) · [Foreground service timeouts](https://developer.android.com/develop/background-work/services/fgs/timeout)

Run `node --test scripts/network-diagnostics.test.mjs` for port fallback, diagnostics round-trip and error classification tests. Run `node scripts/verify-large-transfer.mjs` for chunk retries, restart recovery and a verified download.

## Host and Join testing

Open the local admin link printed by a foreground host or choose **Host a session** in Electron. The link is a local credential. Refresh a two-minute code or regenerate it on the Host screen. A client opens the LAN address, enters the code or scans its QR, and waits for the host to approve. Each code can be used by one client. The mobile export opens the Join screen.

An isolated test can use a separate directory via NEARSHARE_INBOX. Keep the production inbox and its manifests in place. For test runners only, set NODE_ENV=test and NEARSHARE_DEV_ALLOW_SELF_PAIR=1. The switch is ignored in production.

For a fresh manual LAN test, run `pnpm build` followed by `pnpm test:fresh`. Open the printed local launcher on the Windows host, then open the printed Phone Join URL on the phone. This uses a new temporary inbox, keeps host approval enabled, and enforces the production self-pairing guard. Ctrl+C stops the host and keeps the test files.

Run node --test scripts/nearshare-roles.test.mjs scripts/network-diagnostics.test.mjs and node scripts/verify-large-transfer.mjs. The transfer regression checks the authenticated development host with its own temporary inbox. Production desktop clients need a separate device to join the host.

## Private transfers

Enable **Require Private pairing** in Host mode before issuing an invitation. If you enter the code manually, select **Use Private pairing** on Join. An invitation QR carries this selection. To switch modes, resolve pending joins and remove existing clients first. A standalone or embedded host can also start in Private mode with `NEARSHARE_REQUIRE_PRIVATE=1`.

The Host saves its Private pairing and join approval preferences with the selected inbox. A new inbox defaults to approval on and Private pairing off. Restarting the Host reloads those preferences and starts a new session with new credentials and an empty device roster.

The installed client can establish a Private session with an HTTP LAN host. In a browser, use a trusted secure origin for the Join page. A phone opening the host's regular HTTP URL can pair in standard mode. Private mode authenticates the code exchange and encrypts session traffic, including transfer metadata, files, notes and clipboard messages. Local inbox files are ordinary files on the host. Network addresses, request timing and traffic sizes remain visible.

Private clients stream downloads into a native save destination on Windows or Android, or use the browser file picker where supported. A client without a supported save API can still send files. Android's native saver and background behavior require physical-device verification.

Run `node --test scripts/nearshare-roles.test.mjs scripts/private-pairing.test.mjs` for invitation, approval, replay, revocation and encrypted framing tests. Run `node scripts/verify-large-transfer.mjs --private` to verify an encrypted 2 GiB + 17 byte transfer with restart, resume, restored history and streamed download.
