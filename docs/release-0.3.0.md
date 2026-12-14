## NearShare 0.3.0

Choose **Host a session** on Windows and pair the Android app or another Windows client using the QR or one-time code. Approve the device on the Host.

- **NearShare Direct** starts native receiving during upload, automatically saves verified files, and supports simultaneous sends and receives. The Fastify host retains the archive. Browsers continue using Standard.
- **Windows** gets an integrated title bar, sliding tabs, Explorer-style file views, search, selection, and folder actions.
- **Android** gets category pills, recent files, a touch-friendly inbox, native Open With, and automatic verified saves.
- **Appearance** includes animated startup, reduced-motion support, system theme, and six accents.
- **Reliability** includes improved restart and resume handling, missing chunk recovery, storage checks, saved pairing preferences and credential recovery.

### Downloads

The Windows x64 installer is unsigned and may trigger a Windows warning. The Android APK is a debug build signed with the same development certificate as v0.2.0. These are preview packages for testing. Keep your inbox and session manifests. Save Android app-private files before uninstalling.

### Verification

Windows loopback checks passed for 2 GiB + 17 bytes with Private Direct and Standard, and 10 GiB + 17 bytes with Direct. The Android 36 emulator received a nested file before the sender finished and completed a 24 MiB Private upload with its display off. A physical Android phone and a second PC were unavailable. See the [test results and benchmark](https://github.com/Razor1911OP/NearShare/blob/v0.3.0/docs/verification-0.3.0.md).
