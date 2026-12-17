# NearShare 0.4.1-preview.3 verification

The Windows x64 installer and Android APK were built locally. The Windows installer is unsigned and the Android APK is debug-signed. No dependencies or Android permissions were added.

## Devices

Windows starts at Devices with Start hosting and an inline Join form. Starting the engine keeps the same window and address. Devices then shows the actual bound port, network adapter when available, invitation, approvals and trusted host identity. The invitation collapses to its summary when a client comes online. Stop hosting restores the opening choices. Older local links redirect to Devices and older remote links redirect to Join.

Electron in an isolated Windows profile exercised start, stop, same-page QR enlargement, approval, the collapsed invitation, the roster, Send, device removal and old saved navigation. It also confirmed that Stop prompts during an active receive and that the transfer can continue after dismissing the prompt. The test transferred a small file in each direction and checked the recipient's downloaded bytes and SHA-256 metadata. The unpacked packaged executable separately passed start and stop. At 360 × 640 the Join input and Start button fit when stopped, the pairing code and QR fit when running, and Send and the connected-device row fit when a client joined.

The [24 screen captures](screenshots/devices-opening.md) cover both styles, both color modes and all three opening states at 360 × 800 and 1280 × 800. Compact captures use an emulated viewport inside Electron.

## Protocol and Android

The 18 protocol and diagnostics checks and two history and inbox checks passed. These cover loopback host identity, self-pair rejection, client denial at admin endpoints, approvals, revocation, Private negotiation, Direct authorization, history and real port fallback. A separate Windows loopback Private Direct run resumed after a host restart and verified 2,147,483,665 bytes by SHA-256. Revocation interrupted the in-flight Private download.

The Android APK contains the client-only static export. The same bundle opened Join in Chrome, decoded a generated NearShare QR image, prefilled its code and paired with an isolated host after the test switched the address to loopback. This covers the web portion of the app. No physical phone was connected.

## Pending

Physical Android camera scanning, Wi-Fi pairing and transfer between real devices, TalkBack, the native folder picker and foreground transfer behavior still need a device check. Android hosting and remembered-device credentials remain pending. An elevated Windows installation, firewall prompt, Defender behavior and production signing were outside this local run.

## Reproduce on Windows

```powershell
pnpm build
node scripts/verify-devices-opening.mjs docs/screenshots/devices-opening
pnpm test:protocol
pnpm test:history
node scripts/verify-large-transfer.mjs --host-device --direct --private
```

The Devices test uses an isolated Electron profile and inbox. Set `NEARSHARE_EXE` to the unpacked packaged executable to run the packaged start and stop check.
