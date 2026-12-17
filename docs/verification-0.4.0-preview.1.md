# NearShare local preview verification

Local preview 0.4.0-preview.1 is for review on Windows x64 and Android. This build was made against the existing Fastify host, static Next.js UI, Electron shell, and Capacitor Android client. There are no new runtime dependencies. Packaging used the existing local toolchain, including Gradle offline. The Windows installer is unsigned. The Android APK uses the existing development certificate so it can update the v0.3.0 preview.

## Acceptance status

| Requested check | Status | Evidence or remaining work |
| --- | --- | --- |
| Android Host, two platforms joining, approvals and remembered clients | Pending | Android remains a client in this preview. The Kotlin host, shared host conformance suite, and revocable remembered-device credentials still need implementation. |
| Hosting controls on Devices | Superseded | This preview exercised the previous Windows hosting interface. See the [current Devices checks](verification-0.4.1-preview.3.md). Android hosting remains pending. |
| Tab switching and return to first tab | Partial | One persistent indicator uses cached positions and transforms. Chrome keyboard and reduced-motion checks passed. A before/after performance trace on a physical Android phone is pending. |
| Scoped firewall rules and consent | Partial | NSIS built with the consent prompt and specific TCP and UDP rules. The Fix connection action uses the actual host TCP port and scopes the operation to the executable, LocalSubnet, Private and Domain. Both scripts passed a PowerShell syntax and dry-run check. They respect PowerShell’s effective policy. An elevated install, uninstall, Defender check, and Authenticode signing remain pending. |
| 12 palettes, light and dark, both Styles | Partial | 48 computed combinations checked for primary text, regular and muted surface text, and progress fill against its track. Lowest observed ratios were 6.59, 12.58, 4.82 and 5.80 respectively. Phone display banding and full screenshots for every main screen remain pending. |
| App icons | Partial | Verified updating from the preview APK, resolving each launcher activity alias on Android 36, and swapping back. Normal and round resources and an Android 13+ monochrome layer are packaged. Physical launcher appearance and system-themed icon rendering remain pending. |
| Top progress card | Partial | Browser checks covered the transfer card across tabs and resume of a paused upload using the original session ID. Physical-phone frame timing remains pending. |
| Thicker bottom navigation | Partial | Chrome layout checks at seven viewports and Android 36 emulator check at 412 CSS px. Physical-phone gesture, rotation, keyboard, and TalkBack checks remain pending. |
| QR and app links | Partial | Emulator verified a native invitation opens confirmation without pairing, a public IP is rejected, and a Private QR image can be decoded and approved. Existing system camera capture and QR image picker are available. Google Code Scanner, phone-camera launch from Chrome, and no-app browser fallback on a phone remain pending. |
| Real network benchmark and large resume | Partial | Windows Direct loopback restarted and verified exactly 10,737,418,257 bytes by SHA-256. No physical phone was connected for the 5 GHz Wi-Fi matrix or throughput comparison. |

Windows Electron also passed local Private pairing, SQLite history persistence, the existing Host approval policy, and verified Direct receive. Android emulator coverage included Private pairing, Diagnostics, simultaneous transfers, a native-picker nested folder send, saving a nested file while the sender was still transmitting, a screen-off 24 MiB Private upload, and revocation. The existing 17 protocol and network diagnostic tests, Android unit tests, the SQLite history test, and the inbox exclusive-copy fallback test passed. iOS device verification remains pending.

## Recovery and test notes

- Pausing an outgoing transfer keeps the uploaded chunks. Send the same selection to resume. Cancelling stops the current attempt. Complete records are still verified before showing success.
- Android native file reads compare size, device, inode and modification time before and after reading. The existing checksum verification remains in place. Select the file again if a document provider reports that it changed.
- The Windows inbox uses a verified exclusive copy before removing the source if hard linking is unavailable. The fallback was tested using an injected unsupported-link error. Physical exFAT and network-volume checks are pending.
- Firewall setup uses separate TCP and UDP rules because each Windows Firewall rule matches one transport protocol. The installer uses TCP 8787. If the host falls back to another port, use the in-app Fix connection action. Standard Windows installer elevation and PowerShell policy still apply.
- These builds were kept local for review. No GitHub tag, release, or asset upload is needed for this test pass.

## Screenshots

| Style | Light | Dark |
| --- | --- | --- |
| Material · Teal | [Light](screenshots/preview-0.4.0/material-light-360.png) | [Dark](screenshots/preview-0.4.0/material-dark-360.png) |
| Glass · Copper | [Light](screenshots/preview-0.4.0/glass-light-360.png) | [Dark](screenshots/preview-0.4.0/glass-dark-360.png) |

See the [before-change baseline](v0.3.0-baseline.md) for the original Windows trace conditions and the v0.3.0 icon audit.
