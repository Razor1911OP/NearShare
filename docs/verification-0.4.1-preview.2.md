# NearShare 0.4.1-preview.2 local build

The Windows x64 NSIS installer and Android debug APK were built locally. Runtime verification, including installer runs, emulator and phone use, and transferring files, was left for the local tester. This build adds no dependencies or Android permissions.

## Changes from preview 1

- Direct receive retries a failed or incomplete HTTP range before writing bytes from that range. The host returns a retryable response while an authorized recipient's socket is reconnecting. Existing role and device checks still apply.
- Android verifies the selected directory and its read and write grant before a transfer, and the picker can reopen at the saved directory on Android 8 and later. An unsuccessful change keeps the previous selection. Known shared volumes are checked for the remaining private staging bytes plus the verified export; earlier exports are counted only if they need to be recreated.
- Windows resume preflight counts the bytes still missing. Existing destination files still have their digest checked. On Windows and Android, an incomplete file is kept for resume if finalization is attempted too early.

## Local checks

1. Pair the Android app to the Windows host. In Android **Settings → Storage**, choose or create a subfolder under **Documents**. Reopen the app and check that the selected folder is still shown. Open the picker and cancel it. Confirm the existing selection stays.
2. Send a small nested folder from Windows to the Android device with Direct enabled. Confirm the files appear under the chosen Android folder and that their paths and sizes match. While it transfers, try opening **Settings → Storage** and check that changes are disabled.
3. Send one file bigger than 2 GiB from Windows to Android with Direct enabled and enough free space for both Android copies. Briefly disconnect Android Wi-Fi during the receive, reconnect to the same network, and check that the transfer continues from its saved offset. Compare the SHA-256 of the completed file with the original. Repeat from Android to Windows to cover host receive.

```powershell
Get-FileHash -LiteralPath 'C:\path\to\your-file' -Algorithm SHA256
```

The Android storage path still stages a verified private copy before export. Provider-direct writes, per-transfer Android folder prompts, Android hosting, and elevated Windows installer and firewall checks remain open. See the [preview 1 report](verification-0.4.1-preview.1.md) for earlier evidence and the broader verification backlog.
