# NearShare 0.4.1-preview.4 local verification

Windows x64 NSIS and Android debug packages were built locally. The Windows installer is unsigned and the Android APK uses the debug signing key. The APK ships the polished client and has no Host card. No shipping app dependencies or Android permissions were added.

## Devices polish

The Join card is centered on wide screens. Pairing uses six equal input boxes with a visible empty state, focus treatment and a labeled group. Pair follows the code immediately, with a readable disabled label and helper. QR controls use one Scan QR code action with photo and image choices where supported. The advanced settings and More ways controls are native disclosures. History moved into Recent. Discovery gives a timed search, nearby host rows and a manual-address recovery action. The discovery beacon supplies a name and address, so the rows show a local-network label.

Chrome passed the layout checks at 360 × 640, 412 × 915, 800 × 1280, 915 × 412, and 1280 × 800. Across all 48 palette, style and color-mode combinations the lowest sampled text contrast was **6.14:1** and the lowest sampled code outline contrast was **3.70:1**. The test sampled rendered screenshot backgrounds so Glass compositing is included. It also confirmed a full six-digit paste at the fourth cell. [20 screenshots and contrast data](screenshots/join-opening.md)

Isolated Windows Electron passed start and stop, approval, removal, old saved navigation and a small file in both directions. The packaged executable passed start and stop. The Android export opened Join in Chrome, decoded a QR image and paired with the test host. More ways includes the Android camera-app chooser when a compatible app resolves, alongside the photo picker and link handoff. Physical camera, app chooser, TalkBack, and Android discovery are still pending.

## Android hosting phases

The reusable conformance runner passed all 18 reference-host protocol and diagnostics tests. Two history and inbox tests passed. The reference host resumed a Private Direct transfer across restart and verified **2 GiB + 17 bytes** by SHA-256.

The loopback-only JVM prototype passed its pairing and chunk-store unit tests and a separate HTTP pairing smoke check. The full candidate suite did not pass. The candidate is outside the APK and cannot enable its Host card. The Android foreground lifecycle, notification controls, a Capacitor bridge and device verification remain open. [Phase status, dependencies and test commands](android-hosting.md)
