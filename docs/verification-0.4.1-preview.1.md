# NearShare 0.4.1-preview.1 local verification

Builds start from the shipped 0.4.0 implementation and its CI update. The Windows x64 installer is unsigned and the Android APK uses the existing debug signing key. This is a local build. There are no new application dependencies. The screenshot measurement uses the local Python Pillow installation.

## 1. Light palettes

Light backgrounds, cards and selection colors are derived from each palette's existing seed. Both styles use the tinted page wash. The Material and Glass palettes keep the existing contrast roles. See the [design spec](m3-spec.md) and [48 screenshots with measurements](screenshots/palette-preview-0.4.1.md).

Chrome measured L* 91.6–92.6 and C* 11.4–15.3 across the light backgrounds. The accent-hued share of the light screenshots ranged from 49% to 84%. The lowest computed text contrast was 6.15:1. The lowest icon contrast was 4.73:1 and progress fill was at least 5.21:1. The screenshot test checks the first viewport, layout overflow, and the rendered palette combinations. Real-phone display banding remains open.

## 2. Compact layout

Settings moved to the header, leaving five primary tabs. The header exposes the full host name and expands for connection details. The UI labels the connection as a local network because browser sessions do not have a portable Wi-Fi name and the app requests no permission to read an SSID. Loopback addresses are hidden from the production connection panel.

At 360 × 640 in Chrome, the four Send tiles and the disabled Send button were visible above the navigation, with Settings reachable from the header. The checked sections had no horizontal overflow, and the five tabs met the minimum touch target and label sizes. Send also fit at 768 and 1280 CSS pixels. The action bar is opaque, with space below the scrollable content measured from the bar's actual height.

## 3. Storage

Windows validates the selected folder, reports free space and common volume risks, and blocks folder changes during a Direct receive. A client can ask for a folder before each Direct transfer. Already-started transfers retain the original root using a local upload-ID mapping. Existing files stay where they are. The Host uses the new inbox after restarting it. History can locate an existing file by size and, where recorded, SHA-256. Windows uses the documented verified exclusive-copy fallback if linking a staged file fails.

The Windows storage test uses disposable directories and a simulated folder-picker choice. It verifies drive-root rejection, insufficient-space rejection, change blocking during receive, preserved legacy files, and resuming in the original directory after changing the default. It also verifies Ask, Reset and listing the previous file. Physically mounted exFAT, FAT32 and network drives were unavailable. The installer uses its existing program-directory selection. Host inbox selection is in the app after installation.

The packaged Windows executable opened the Windows hosting and joining interfaces then available, reported version 0.4.1-preview.1, and retained SQLite history across process restarts in an isolated profile. The installer built successfully. Running the executable from the package does not exercise the NSIS installation or firewall prompt.

The Android build adds a persisted Storage Access Framework folder choice. On a fresh Android 10+ install the default export is Downloads/NearShare. An upgrade keeps the existing app inbox. Verified Direct receives keep their app-inbox copy and save a SHA-256 checked copy through MediaStore or the chosen folder provider. The private staging path remains resumable. The Android 11 picker can restrict the volume root and the Downloads directory itself. [Android Storage Access Framework](https://developer.android.com/training/data-storage/shared/documents-files) · [Android 11 storage restrictions](https://developer.android.com/about/versions/11/privacy/storage)

Per-transfer Android destination prompts, provider-direct ranged writes, an organize-by-sender/date policy, and bulk migration remain open. Storage settings govern automatic Direct receive. Manual Standard downloads still use the platform's existing save flow. The Android private staging copy and exported copy both consume space. The app can report the destination's free space when Android exposes it. A paused Windows host upload left in its previous inbox can resume when that inbox is selected again. Windows history resolves through saved transfer roots and Locate file bookmarks. A portable location-ID migration schema and an end-to-end upgrade with populated 0.3.0 or 0.4.0 inboxes still need verification or implementation.

The APK metadata reports version 0.4.1-preview.1, version code 10, minimum API 24 and target API 36. Android debug signing was verified with `apksigner`. The offline Gradle Android unit tests and APK build succeeded. The API 36 test emulator failed to finish booting and no physical handset was connected. MediaStore export, SAF permission persistence, and the fresh-install versus upgrade behavior still need runtime verification.

## 4. Prior partial items

| Item | Status |
| --- | --- |
| Android hosting and revocable remembered devices | Pending. Android remains a client. The Kotlin host and cross-engine conformance work are separate from this local build. |
| Sliding pill, progress, keyboard and navigation | Compact styles tested in Chrome. Physical phone frame profile, gestures, rotation, TalkBack and display checks remain pending. |
| App icon and themed launcher | Existing assets kept. Real launcher and monochrome treatment remain pending. |
| QR and app links | Existing live camera decoder and confirmation kept. Google Code Scanner and external camera and browser fallback on a real phone remain pending. |
| Firewall | The Windows hosting controls offered the consented fix when the preferred port was busy. Protocol tests check the actual fallback port. Elevated install, uninstall, Defender and Authenticode checks remain pending. |
| Large transfer resume and network throughput | Windows loopback Private Direct resumed across a host restart, restored history, and verified 2,147,483,665 bytes by SHA-256. Revocation interrupted the in-flight Private download. Real Wi-Fi throughput remains pending. No physical Android device was available. |
| Storage hardware and signing | Pending. A physical SD card, Windows exFAT/network volumes, iOS device testing and production signing were unavailable. |

The TypeScript check, the 18 protocol and diagnostic tests, and the two history and inbox tests passed on the preview source.

See the [0.4.0 preview audit](verification-0.4.0-preview.1.md) for baseline evidence on transfers, discovery and approval.

## Reproduce

```powershell
pnpm build
node scripts/verify-appearance.mjs captures
python scripts/measure-palette-screens.py captures docs/screenshots/preview-0.4.1
pnpm --filter @nearshare/desktop exec electron verify-storage.mjs
pnpm test:protocol
pnpm test:history
node scripts/verify-large-transfer.mjs --host-device --direct --private
```

The appearance script uses a local Chrome installation. Set `NEARSHARE_CHROME` if Chrome is installed elsewhere. The Python measurement needs Pillow. The storage command fakes the Windows folder chooser and uses an isolated Electron profile.
