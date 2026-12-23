# NearShare 0.4.1-preview.6 local verification

The Windows x64 installer is unsigned and the Android APK is debug-signed. Android opens to Join. The Android Host card remains hidden while the physical-phone checks are pending. No new dependencies were added. [Android hosting and test commands](android-hosting.md)

| Area | Result |
| --- | --- |
| Android listener and roles | Android 16 emulator instrumentation verified the Wi-Fi listener, static Join page, loopback administration, rejection of LAN administration, and self-pairing protection. |
| Android large transfer | The Android 16 emulator received **2,147,483,665 bytes** in Private Direct mode over ADB forwarding. The sender resumed from two saved ranges and sent the remaining data with the emulator screen off. The foreground host verified SHA-256, copied the file into Downloads and matched its digest there. The copy completed in 220 seconds including verification and export. |
| Android inbox | The system picker saved `Documents/NearSharePreview6`. After the app relaunched, the host wrote and verified a nested **16 MiB + 17 byte** file there. The emulator rejected a 90 GiB transfer at preflight before sending data. |
| Reference host | The Windows Fastify host passed 18 protocol and diagnostics checks and two history and inbox checks. |
| Kotlin wire | All nine applicable shared wire tests passed. Four cases check Fastify-specific disk formats and settings. |
| Windows package | The packaged Electron app started and stopped its host from Devices using an isolated test profile. |
| Background | The procedural night and dawn scenes adapt to the palette and the screen. Chrome verified Join layout at five viewports, keyboard paste, and rendered contrast across all 48 style, theme and palette combinations. The lowest sampled text contrast was **5.19:1**, and the lowest sampled code outline was **3.79:1**. |
| Progress and storage | The gallery produced 96 screenshots at 360 × 800 and 1280 × 800. The lowest sampled meter fill-to-track contrast was **4.70:1**. Storage tests passed at the 15% and 5% thresholds and when an incoming file exceeds available space. |

The local verification archive includes before and after Join screenshots and the gallery captures. Physical hotspot transfer, screen-off behavior on a handset, and frame timing on a mid-range phone are pending.
