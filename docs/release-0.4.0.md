# NearShare 0.4.0

NearShare 0.4.0 brings Material 3, visibly translucent Liquid Glass and 12 palettes to the shared Windows, Android and browser UI. The sliding tab indicator follows rapid changes and respects reduced motion. On Android, switching styles keeps the app open and preserves the selected style across relaunch.

## Changes

- Live QR scanning uses the offline decoder on supported clients. Scanning prepares the Join form. Pairing still requires confirmation and host approval by default.
- The transfer card shows progress across tabs. Pause and Cancel are available again after resuming the same upload.
- Removing a client stops its active uploads and downloads. A resumable upload keeps its confirmed chunks.
- Android uses a landscape rail and hides navigation while the software keyboard is open. The Windows LAN firewall action requires consent and uses the bound port.

## Install

| Asset | Use |
| --- | --- |
| `NearShare-Windows-x64-0.4.0.exe` | Windows x64 installer. Unsigned. |
| `NearShare-Android-0.4.0.apk` | Android client APK. Debug-signed. |
| `SHA256SUMS.txt` | SHA-256 digests for both downloads. |

On Windows, install NearShare and choose **Host a session**. On Android or a separate device's browser, open **Join** and scan the host's QR code or enter the six digits. Approve the device on Windows, then choose a file under **Send**.

## Verification and limits

Preview testing covered renderer and Android style changes, QR retry, sharing and screen-off transfers on an Android API 36 emulator, and a 10 GiB plus 17 byte Direct transfer on Windows loopback across a host restart. The transfer was downloaded with a matching SHA-256. The 0.4.0 release build repeats the automated checks and Windows and Android package checks. See the [0.4 series verification report](verification-0.4.0-preview.5.md).

Physical-phone hotspot and multi-GiB transfers, elevated Windows installer and firewall behavior, production signing, and iOS device testing remain pending. Android joins an existing host. Native Android hosting and remembered pairing across host restarts remain open.
