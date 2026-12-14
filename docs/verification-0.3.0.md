# NearShare 0.3.0 verification

Run date 14 December 2026. All transfer fixtures used separate test directories. The original shared inbox was excluded from packaging and Git.

## Host benchmark

One before/after sample on the Windows development PC with Node 24. Both ends ran in a single Node process on loopback. The fixture was a 512 MiB file, four concurrent requests, 4 MiB per chunk, with SHA-256 verification. The test measured from session creation to host finalization, excluding fixture generation. CPU and peak resident memory include the synthetic client.

| Measurement | Standard baseline | Direct |
| --- | ---: | ---: |
| Throughput | 214 MiB/s | 279 MiB/s |
| Total duration | 2,389 ms | 1,837 ms |
| Finalization | 870 ms | 369 ms |
| Process CPU time | 5,141 ms | 4,562 ms |
| Peak resident memory | 219 MiB | 214 MiB |

This sample showed 30% greater throughput and 58% shorter finalization. Disk caches, CPU load and Wi-Fi can change the result. The benchmark excludes a second native receiver, Android bridge overhead and Private encryption. It cannot predict a phone's Wi-Fi transfer speed.

```sh
node scripts/benchmark-transfer.mjs
node scripts/benchmark-transfer.mjs --direct
node scripts/verify-large-transfer.mjs --host-device
node scripts/verify-large-transfer.mjs --direct --private --host-device
node scripts/verify-large-transfer.mjs --direct --ten-gib --host-device
```

The benchmark obtains an ephemeral admin link in its temporary directory. The large transfer fixture uses its own fixed test port and temporary inbox. Allow at least 12 GiB free for the last command.

## Results by phase

| Phase | Checked | Remaining limits |
| --- | --- | --- |
| A · Audit | Measured the original assembly write and reviewed authentication, inbox restore and platform builds. | No real Wi-Fi benchmark. |
| B · Motion | Static builds, Chrome navigation, inbox filters, grid view, six accents and light, dark and system themes. Checked overflow at 320×640, 360×640, 360×800, 393×852, 640×360, 768×860 and 1280×800. | No frame-rate certification or assistive technology lab run. |
| C · Window | Packaged x64 Windows Electron opened both roles in isolated profiles. Checked integrated six-tab header, no host code field, saved pairing policy, QR, client pairing and SQLite after relaunch. | No interactive Windows Snap flyout test or elevated overwrite of the installed preview. |
| D · Direct | Authenticated socket negotiation, browser fallback, unauthorized range denial, out-of-order and duplicate chunks, corrupt checksum rejection, early reads and private delivery. Tested 2,147,483,665 bytes in Private Direct and Standard, then 10,737,418,257 bytes in Direct. Restart, resume, history, downloaded size and SHA-256 matched on Windows. Revocation interrupted a Private download. | Multi-GiB tests used Node endpoints on Windows. No second physical PC or phone at this size. |
| E · Inbox | Electron client wrote the first 1 MiB before the second was sent, then verified and displayed a nested file. Tested admin-only move, invalid paths, restart and recoverable removal using isolated data. | Windows file management uses hard links for safe no-overwrite changes. Filesystems without link support can reject moves. |
| F · Android | API 36 emulator, client-only APK, Private QR, approval, diagnostics, nested automatic save, native picker save, SQLite, force-stop restore and revocation. A Private 24 MiB send and a 3 MiB receive overlapped with the display off. Checked a 1 MiB partial before allowing upload completion, then compared the saved SHA-256. | No physical Android phone, camera, hotspot, OEM power policy or real-device long transfer test. The foreground service cannot guarantee survival of a forced process stop. |
| G · Regression | TypeScript and host syntax, 17 protocol and diagnostic tests, desktop history test, Android debug unit tests and both static exports passed. | iOS remains unverified. |
| H · Packaging | Built NSIS x64 and the Android debug APK locally. Checked Android package version, code 3 and the signing fingerprint against 0.2.0. | Windows is unsigned. Android is debug-signed. These builds are for testing. |

## Recovery

A native receive error leaves the original host upload available through **Save a copy** once it completes. Reconnect while the transfer is active or select the same files and target to resume the upload. A Host restart requires fresh pairing. Avoid renaming files on disk while they are being transferred.

No new runtime, Gradle or npm dependencies were added. The app uses the existing Framer Motion, Lucide and Capacitor packages and built-in Electron, Android and Node APIs.
