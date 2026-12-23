# NearShare 0.4.1-preview.5 local verification

The Windows x64 installer is unsigned. The Android APK is debug-signed. Android opens to Join and keeps the Host card hidden. [Android hosting phases and commands](android-hosting.md)

| Area | Result |
| --- | --- |
| Windows package | The packaged app started and stopped hosting from Devices on Windows using an isolated inbox and app profile. |
| Reference host | All 18 protocol and diagnostics checks and both history and inbox checks passed. |
| Kotlin host | All nine applicable wire checks passed, including presence, Private pairing, encrypted WebSocket traffic, revocation and Direct recipient isolation. The four skipped checks cover Fastify-specific storage or settings. |
| Large transfers | A Direct run and a Private Direct run each transferred and verified **2 GiB + 17 bytes** with the Kotlin host on Windows loopback. The Private run restored saved ranges and history after restart and cut off a download when the device was revoked. |
| Android bundle | The debug APK and instrumentation APK built. Both service tests passed on an isolated Android 16 emulator. They started, checked and stopped the Standard and Private listeners. A Node.js isolate also exercised the Android OPAQUE asset with the existing client and confirmed matching session keys. |

Physical Android hosting, cross-device LAN admission, screen-off transfers, hotspot behavior, and transfers into a user-selected Android inbox remain pending.
