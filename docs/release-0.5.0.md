# NearShare 0.5.0

Start hosting directly from Devices on Windows. Pairing codes, QR codes, approvals and connected devices share the same page. Transfers show progress, speed and estimated time remaining. Storage shows space warnings and can clean up eligible partial transfers when you opt in.

## Downloads

| File | Use |
| --- | --- |
| [NearShare-Windows-x64-0.5.0.exe](https://github.com/Razor1911OP/NearShare/releases/download/v0.5.0/NearShare-Windows-x64-0.5.0.exe) | Windows x64 installer. Unsigned. |
| [NearShare-Android-0.5.0.apk](https://github.com/Razor1911OP/NearShare/releases/download/v0.5.0/NearShare-Android-0.5.0.apk) | Standard Android app for joining a host. Debug-signed. |
| [NearShare-Android-Host-Opt-In-0.5.0.apk](https://github.com/Razor1911OP/NearShare/releases/download/v0.5.0/NearShare-Android-Host-Opt-In-0.5.0.apk) | Android testing build with **Start hosting** on Devices. Debug-signed. |
| [SHA256SUMS.txt](https://github.com/Razor1911OP/NearShare/releases/download/v0.5.0/SHA256SUMS.txt) | SHA-256 hashes for all three downloads. |

The APKs have the same app ID and signing certificate. Installing one over the other switches the mode. Export important app data before uninstalling an Android build.

## Android hotspot test

Install the opt-in APK, turn on the phone's hotspot and connect the sending device to it. In NearShare Storage, select an inbox folder on a filesystem that supports a single 10 GiB file. Allow room for the private staging copy and the verified exported copy. Start hosting from Devices, pair the sender using the displayed hotspot address and accept the join. Start the transfer, turn off the Android screen and keep the sender awake. Confirm the finished file appears in the selected Android folder and compare its size and SHA-256 with the original.

## Verification

For 0.5.0, the static build, type checks and all 24 protocol and history tests passed. The packaged Windows app started and stopped hosting from Devices. On an Android 16 emulator, the standard APK kept the Host card and native start action unavailable. The opt-in APK started and stopped the foreground service from Devices and showed the pairing QR code. Both APK signatures and all package versions were checked.

Earlier local runs verified Windows loopback transfers at 10 GiB plus 17 bytes and Android emulator transfers through an ADB tunnel. The Android Host card remains opt-in pending physical-phone conformance. Real hotspot throughput, screen-off hosting with a 10 GiB file, and elevated Windows installation and firewall behavior are pending. [Android hosting test guide](https://github.com/Razor1911OP/NearShare/blob/v0.5.0/docs/android-hosting.md) · [Preview verification](https://github.com/Razor1911OP/NearShare/blob/v0.5.0/docs/verification-0.4.1-preview.7.md)
