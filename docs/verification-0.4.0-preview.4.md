# NearShare 0.4.0-preview.4 verification

The local x64 Windows installer and Android debug APK use the same NearShare UI. Open **Appearance** to switch between **Material 3** and **Liquid Glass**. The 12 palettes stay available in light, dark and system themes. Slate, Orange, Purple and Rose use the five colors from the supplied boards. Accent tones for buttons, icons and text are tuned separately for contrast. Liquid Glass uses translucent surfaces, a soft edge highlight and a deforming tab indicator. Reduced background effects and high contrast use simpler opaque surfaces. System reduced motion makes the indicator move instantly.

## Results

| Area | Verified |
| --- | --- |
| Appearance | All 48 combinations of 12 palettes, two styles and light/dark passed computed checks for primary button text, body text, muted text and progress fill. The lowest measured ratios were 6.58:1, 11.49:1, 7.11:1 and 5.27:1 respectively. |
| Navigation | In Windows Chrome, one pill followed rapid changes and reversals at 360 × 640, 640 × 360 and 1200 × 800. Keyboard switching and reduced motion passed. Seven viewports between 320 and 1280 CSS pixels passed the workspace overflow check. |
| Recovery | A browser upload was paused twice using the same session ID, then completed with digest verification. Inbox search, grid view and connected Host UI passed. |
| Live QR | Chrome with a virtual camera passed a permission denial, a retry using the offline decoder and camera shutdown after decoding. The invitation filled the join form. The host received the approval request only after the user action. |
| Windows x64 | Built the NSIS installer. Launched its unpacked app on Windows and verified the Windows hosting controls then available and SQLite History across app restarts. Isolated Direct transfers resumed after host restart and downloaded 2,147,483,665 bytes in Private mode and 10,737,418,257 bytes in Standard mode. Each matched its SHA-256. |
| Android API 36 emulator | Upgraded from 0.3.0, switched the launcher icon for each style, retried an unreadable QR image and paired using a valid Private QR with host approval. Verified all three diagnostics stages, nested Direct receive, a 24 MiB Private upload with the display off, and clearing the saved credential on revocation. |
| Android layout and camera | Confirmed the Android keyboard hides the tab bar and Back restores it. Rotated to a working landscape rail. All six rail tabs retained at least 48 CSS pixels of touch height and the Inbox fit at 135% text sizing. The live preview opened the emulator camera and closing it released the track. |
| Android sharing | An emulator `ACTION_SEND` intent staged a content URI. After pressing Send in NearShare, the Windows host stored the test file with a matching SHA-256. A physical phone and a third-party source app are still needed to verify the system chooser and cross-app URI grants. |
| Windows Firewall | Both PowerShell helpers passed a dry run with the test app. The install helper reported the supplied fallback TCP port, discovery UDP port and the Private/Domain local-subnet scope. |
| Automated checks | TypeScript and both static exports passed. All 18 protocol and network tests, two history/inbox tests and three Android unit tests passed. |

## Screenshots

| Material 3 | Liquid Glass |
| --- | --- |
| [Slate, light](screenshots/preview-0.4.0-preview.4/material-light-slate-360.png) | [Rose, light](screenshots/preview-0.4.0-preview.4/glass-light-rose-360.png) |
| [Purple, dark](screenshots/preview-0.4.0-preview.4/material-dark-purple-360.png) | [Orange, dark](screenshots/preview-0.4.0-preview.4/glass-dark-orange-360.png) |

[Android appearance and palette picker](screenshots/preview-0.4.0-preview.4/android-appearance.png)

## Open items

The Android build is still client-only. Native Android hosting and remembered-device pairing across host restarts remain open. The live scanner uses the existing offline decoder and requests camera access when opened. Google Code Scanner from the [earlier preview scope](verification-0.4.0-preview.1.md) would use a separate Play Services module. QR images and manual codes work without camera access. Browser camera support depends on the page being a secure context. [Browser camera requirements](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)

Physical Android testing is still needed for camera capture, rotation and keyboard behavior, TalkBack, hotspot transfers, launcher appearance, frame timing and real LAN throughput. The Windows installer is unsigned. Its elevated upgrade and Defender/firewall behavior, production APK signing and iOS device behavior were outside this local check.
