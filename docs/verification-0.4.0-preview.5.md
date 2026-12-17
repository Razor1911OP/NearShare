# NearShare 0.4.0-preview.5 verification

This local preview applies style changes in the UI. It preserves the launchers used by existing installations and leaves the active Android component alone when switching styles. Liquid Glass uses transparent color fills and a backdrop blur on selected surfaces. Reduced effects keeps the transparent fills without blur. High Contrast uses opaque surfaces. [Android component state documentation](https://developer.android.com/reference/android/content/pm/PackageManager#DONT_KILL_APP) · [CSS backdrop filter](https://developer.mozilla.org/en-US/docs/Web/CSS/Reference/Properties/backdrop-filter)

The transfer protocol and package signing status follow the previous local preview. See the [0.4.0-preview.4 audit](verification-0.4.0-preview.4.md) for emulator transfers, Windows loopback resume and digest verification, and outstanding physical-device checks.

## Checked in this preview

- Upgraded the API 36 emulator from the previous preview with the Glass launcher active. Switched between Material and Glass five times while the same activity and process stayed in the foreground. The saved style returned on relaunch.
- The final APK and browser kept the Join form open when closing its Appearance panel. In Chrome, Light and Dark Liquid Glass were translucent with both Full and Reduced effects. Blur was applied only with Full effects. Material and High Contrast were opaque.
- In a clean worktree, ran the frozen install, type checks, 18 protocol tests, two history/inbox tests, static build, Fastify start, Next.js dev server, Windows NSIS packaging, Android client export, Android unit tests and APK assembly.
- Launched the unpacked app on Windows, opened the Windows hosting controls then available and reopened stored History. A Direct loopback upload of 2,147,483,665 bytes resumed across a host restart, restored History and matched SHA-256 after download.

Physical Android and OEM launcher behavior, elevated Windows installation and production signing remain pending. The Windows EXE is unsigned and the APK is debug-signed.
