# NearShare

<img src="packages/ui/public/nearshare-material.svg" width="56" height="56" alt="NearShare logo">

Share files, folders, clipboard text and notes between devices on your local network.

[![GitHub prerelease](https://img.shields.io/github/v/release/Razor1911OP/NearShare?include_prereleases)](https://github.com/Razor1911OP/NearShare/releases) [![Release downloads](https://img.shields.io/github/downloads/Razor1911OP/NearShare/total)](https://github.com/Razor1911OP/NearShare/releases) [![Open issues](https://img.shields.io/github/issues/Razor1911OP/NearShare)](https://github.com/Razor1911OP/NearShare/issues)

**[Get NearShare 0.4.0 for Windows or Android](https://github.com/Razor1911OP/NearShare/releases/tag/v0.4.0).**

[Quick start](#quick-start) · [Platform support](#platform-support) · [How it works](#how-it-works) · [Transfer modes](#transfer-modes) · [Security](#security-and-privacy) · [Troubleshooting](#troubleshooting) · [Development](#development) · [Project status](#project-status)

![NearShare Devices with an active host and a connected device in Material](docs/screenshots/devices-opening/connected-desktop-material-light.webp)

[Devices screenshots](docs/screenshots/devices-opening.md) · [Active transfer](docs/images/transfer-glass.webp)

## Quick start

The following steps describe the current source and local preview. The download above is the published 0.4.0 release and uses the earlier Windows layout.

1. Open NearShare on Windows. On **Devices**, select **Start hosting**. The pairing code, QR code, port and LAN address appear on the same page.
2. Connect the other device to the same network. On Android, the opening page shows **Join**. You can also open the displayed LAN address in a phone browser.
3. Scan the QR code or enter the six digits and confirm. Approve the device on Windows. The new client appears in **Devices**.
4. Open **Send**, pick a file or folder, choose the recipient and send. The transfer card shows progress. Open **Inbox** on the receiving device to find the completed transfer.

The Windows installer is unsigned. The Android release asset is debug-signed. See the [release notes](docs/release-0.4.0.md) and the [current preview verification](docs/verification-0.4.1-preview.7.md).

## Platform support

| Capability | Windows desktop | Web client | Android | iOS |
| --- | --- | --- | --- | --- |
| Host | Embedded Fastify host with controls on Devices | Join only | Join only | Join only |
| Pairing and discovery | Code, QR and UDP discovery | Code, QR links/images or manual address | Code, QR and UDP discovery. Pairing verified on emulator | Manual address and web Join UI. Device verification pending |
| File and folder send | Verified | Verified in Windows Chrome | Native folder picker and nested transfers verified on emulator | Device verification pending |
| Direct transfers | Verified | Uses Standard | Verified on emulator | Uses Standard |
| Background transfers | Tray keeps the host running | Foreground with resume | Long uploads use a foreground service. Screen-off upload verified on emulator | Device verification pending |
| Share intake and camera | Live QR on compatible Windows builds | Live QR in secure contexts. QR image picking over LAN HTTP | Share intake and live camera preview verified on emulator | Device verification pending |

Windows can run the host and serve the browser UI. The browser opened from another device joins an existing host. In this table, verification predates the new Devices layout unless the current preview report lists a fresh check. Android reports refer to the emulator unless a physical device is specified.

## How it works

The **host** creates invitations, approves devices and owns the session, live roster and inbox. A **client** joins with a code or QR link. Both roles can share files during a session.

```mermaid
flowchart LR
    A["Devices on Windows"] -->|Manages invitations and approvals| H["Fastify host"]
    B["Phone or desktop client"] -->|Code or QR confirmation| H
    B <-->|Authenticated WebSocket presence| H
    B -->|Upload chunks with file and chunk indexes| H
    H -->|Write ranges and save resume state| I["Inbox and manifests"]
    H -->|Verified transfer goes to recipient| R["Receiving device"]
```

Uploads keep a record of confirmed chunks. Reselect the same files and destination to continue an interrupted transfer. Completed transfers appear in **History**. The live card shows progress, and supported active uploads offer Pause and Cancel. The workspace also shares notes and clipboard text. [Architecture](docs/ARCHITECTURE.md) · [Protocol](docs/protocol-v2.md)

## Transfer modes

| Setting or path | What happens | When to use it |
| --- | --- | --- |
| Standard, also called Turbo | The host receives resumable chunks and finalizes the file. Standard HTTP leaves session traffic unencrypted on the LAN. | Browser clients and ordinary transfers on a trusted LAN. |
| Direct | Capable native devices can write file ranges while the sender is still uploading. The host coordinates the transfer and keeps history. | Start receiving before the entire upload finishes. |
| Private | The code authenticates a key exchange. The negotiated key protects file contents, metadata, notes and clipboard traffic. Private can use Direct when both devices support it. | Require encrypted session traffic. Enable **Require Private pairing** on the host before creating the invitation. |

## Security and privacy

- The host generates a single-use code that expires after about two minutes by default. QR codes fill the Join form. Host approval is enabled by default. The host can revoke a device.
- Keep NearShare on a trusted LAN. Do not forward the host port through a router or expose it to the internet. Keep pairing codes, QR links, admin links and logs private.
- Private mode encrypts traffic. Local inbox files remain ordinary files. Network addresses, sizes and timing are visible on the network.
- Local History stores file names, sizes, device and transfer status. It can be cleared or disabled independently of the inbox. Restarting the host requires clients to pair again. [Security reporting](SECURITY.md)

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Phone cannot find or reach the host | Compare the host's displayed LAN address with the one you entered. Use the same Wi-Fi or hotspot and check for guest-network client isolation or a VPN. Try the alternate address listed in Host diagnostics. |
| Windows marks the network Public | On a trusted network, review the profile in Windows Settings. **Fix connection** requests consent for two app-scoped inbound rules on the local subnet under Private and Domain profiles. TCP uses the bound session port. UDP 8788 provides discovery. |
| Android reports cleartext or has Wi-Fi without internet | Use the host's private IPv4 address shown on Devices. The Android app routes supported local HTTP traffic through its native bridge. Try the host address on the current hotspot or Wi-Fi interface. |
| Default port is busy | The Fastify host starts at 8787 and searches higher ports if needed. Use the address and port shown on Devices. The host health route is `GET /api/health`. |
| A large transfer stalls | Keep both devices connected. Check available space on host and recipient. Standard assembly needs space for chunks and the finished file. Reselect the same files and destination to resume. |

Open **Advanced connection settings → Network diagnostics → Test connection**. NearShare checks HTTP reachability and, once paired, the WebSocket and a verified 1 KiB transfer. Scrub private addresses and names before sharing a diagnostic report.

## Development

Use Node.js **24** and pnpm **11.25.0**. For Android packaging also install JDK **21**, Android SDK **36** and Build Tools **35.0.0**. Use Windows for the NSIS installer.

```text
packages/host     Fastify server, pairing, transfers and inbox
packages/ui       NearShare UI built as a static Next.js export
packages/shared   Protocol, chunking, hashing and path handling
packages/desktop  Electron shell and installer configuration
packages/mobile   Capacitor projects and native Android bridges
scripts           Automated tests and transfer verification
docs              Protocol, architecture and verification reports
```

```powershell
pnpm install --frozen-lockfile
pnpm check
pnpm test:protocol
pnpm test:history
pnpm build
```

Run `pnpm start` to serve the export. Keep it running and use another terminal for `pnpm dev` if you need the Next.js development UI. Open the admin link printed by the host locally. From another device, use the Join address printed alongside it.

<details>
<summary>Build and package on Windows</summary>

```powershell
pnpm --filter @nearshare/desktop exec electron-builder --win nsis --x64 --publish never
pnpm mobile:sync android
Push-Location packages/mobile/android
.\gradlew.bat --offline :app:testDebugUnitTest :app:assembleDebug
Pop-Location
```

Build the UI first. The Windows installer is under `packages/desktop/dist`. The Android debug APK is under `packages/mobile/android/app/build/outputs/apk/debug`. Gradle offline mode needs a populated SDK and dependency cache. For first-time Android setup use Android Studio to install the SDK and prime the Gradle cache. Production signing needs the publisher's certificates and keys. Device and cross-platform packaging gaps are listed below.

</details>

<details>
<summary>Host settings and protocol checks</summary>

| Variable | Purpose |
| --- | --- |
| `HOST` | Fastify bind address. It defaults to all IPv4 interfaces. |
| `PORT` | Starting TCP port for the standalone host. |
| `NEARSHARE_PORT` | Starting TCP port for the embedded desktop host. |
| `NEARSHARE_INBOX` | Use an isolated inbox directory for testing. The default workspace inbox is `shared-inbox/`. |
| `NEARSHARE_UI_DIR` | Override the directory containing the static export. |
| `DEVICE_HOST` | Override the address advertised by the host. |
| `NEARSHARE_REQUIRE_PRIVATE` | Require Private pairing when set to `1`. |

`pnpm test:protocol` covers the reference Fastify implementation, including role boundaries, Private records, diagnostics and port fallback. To verify a Direct upload across a restart on Windows loopback, run:

```powershell
node scripts/verify-large-transfer.mjs --host-device --direct
```

The test creates a temporary inbox, sends 2 GiB plus 17 bytes, resumes after restart, restores History and compares SHA-256 on download. Allow at least 3 GiB of free temporary space. [Protocol spec and conformance](docs/protocol-v2.md#conformance)

The [CI workflow](.github/workflows/check.yml) runs type checks, protocol and history tests, both static exports, and Android unit tests.

</details>

## Project status

| Item | Status |
| --- | --- |
| Large transfers | Windows loopback verified Standard Direct at 10 GiB plus 17 bytes and Private Direct at 2 GiB plus 17 bytes across restart. Real Wi-Fi throughput is unmeasured. |
| Windows installer | NSIS package and unpacked app verified. Production signing and elevated install/upgrade/firewall checks are pending. |
| Android | Debug APK and emulator transfers verified. Physical-phone QR capture, hotspot, TalkBack, frame timing and multi-GiB transfer checks are pending. |
| Hosting and reconnection | Windows and the standalone Fastify host are available. Android includes the native Wi-Fi and hotspot host, and the Host card stays gated in the normal APK while physical-device conformance is pending. The [Android test build](docs/android-hosting.md) can exercise the Devices workflow. |

The optional Heroic device-name pack uses original names. NearShare has no affiliation with any entertainment company.
| macOS, Linux and iOS | Packaging or native project configuration is present. Installation and device verification are pending. |

[Verification for the 0.4 series](docs/verification-0.4.0-preview.5.md) · [Release history](CHANGELOG.md)

## Contributing and license

Start with [Contributing](CONTRIBUTING.md). Report vulnerabilities through [GitHub private reporting](SECURITY.md).

A repository license is pending the maintainer's choice. See [license status and options](docs/LICENSE-STATUS.md). This project uses Fastify, Next.js, React, Electron, Capacitor, Tailwind CSS, Zustand, Lucide and ZXing. See [architecture and acknowledgements](docs/ARCHITECTURE.md#acknowledgements) for details.
