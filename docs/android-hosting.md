# Android hosting

The APK opens as a client. Android instrumentation can start the debug Kotlin host on IPv4 Wi-Fi or hotspot interfaces. Administration stays on loopback. The Host card remains hidden while physical-device conformance is pending.

| Phase | Status |
| --- | --- |
| A · Wire contract | The existing [protocol](protocol-v2.md) documents the reference wire format. A lifecycle adapter now runs the HTTP and WebSocket suite and large-transfer runner against candidate engines. Fastify still runs the on-disk migration checks. |
| B · Kotlin engine | The Ktor fixture provides health, local admin authorization, QR, expiring invitations, approvals, revocation, authenticated WebSocket presence, Direct ranges and Private HTTP and WebSocket records. The store verifies completed files and recovers acknowledged ranges and history after restart. The loopback JVM runner verifies the existing wire protocol. |
| C · Android service | The debug service binds the selected local Wi-Fi and hotspot IPv4 adapters plus loopback. It serves the static Join app, advertises its bound port, and offers a foreground notification with Stop. CPU and Wi-Fi locks cover active transfer work. Private pairing uses a WebView-backed isolated OPAQUE provider. |
| D · Inbox and Devices | The Android picker retains read/write access to the chosen folder. Hosting stages resumable files in app storage and publishes a second verified copy to the transfer's pinned folder. Physical hotspot testing, the public Android Host card and remembered devices remain pending. |

## Isolated dependencies

- Kotlin Gradle plugin **2.3.21** compiles the JVM prototype using JDK 21. This matches the Kotlin runtime used by the selected Ktor release. [Kotlin Gradle compatibility](https://kotlinlang.org/docs/gradle-configure-project.html)
- Ktor CIO and Ktor Server WebSockets **3.6.3** provide the HTTP listener and authenticated events. [Ktor release](https://github.com/ktorio/ktor/releases/tag/3.6.3)
- Kotlinx Serialization JSON **1.11.0** handles bounded fixture JSON. Kotlin Test uses the plugin version to test pairing and saved ranges. These dependencies belong to the isolated Gradle build.
- Google Tink **1.24.0** handles the existing XChaCha20-Poly1305 and HKDF protocol operations in Kotlin. ZXing Core **3.5.4** renders pairing QR codes. [Tink release](https://github.com/tink-crypto/tink-java/releases/tag/v1.24.0) · [ZXing release](https://github.com/zxing/zxing/releases/tag/zxing-3.5.4)
- AndroidX JavaScriptEngine **1.1.1** isolates the existing `@serenity-kit/opaque` WebAssembly library from the app. The Kotlin host performs encrypted transfers directly. The Android debug provider requires API 26 and a WebView with WebAssembly, named data and promise support. [AndroidX release](https://developer.android.com/jetpack/androidx/releases/javascriptengine) · [JavaScript and WebAssembly on Android](https://developer.android.com/develop/ui/views/layout/webapps/jsengine)
- esbuild **0.28.2** bundles the shared OPAQUE server code into a debug Android asset. [esbuild release](https://github.com/evanw/esbuild/releases/tag/v0.28.2)

Android system Stop can terminate an app without callbacks. Android 15 and newer also time-limit background `dataSync` foreground services for apps targeting API 35 or newer. The on-device implementation must choose its service type against that contract and retain saved transfer state. Android 17 local network permission applies when targeting API 37 or newer. [Active apps Stop](https://developer.android.com/develop/background-work/services/fgs/handle-user-stopping) · [Foreground-service timeout](https://developer.android.com/develop/background-work/services/fgs/timeout) · [Local network permission](https://developer.android.com/privacy-and-security/local-network-permission)

## Run on Windows

```powershell
.\packages\mobile\android\gradlew.bat -p packages/mobile/experimental-host test installDist
node scripts/verify-kotlin-host.mjs
$env:NEARSHARE_CONFORMANCE_ADAPTER = 'scripts/kotlin-host-adapter.mjs'
node --test --test-timeout=15000 scripts/nearshare-roles.test.mjs
node scripts/verify-large-transfer.mjs --host-device --direct --private
node --test scripts/android-opaque.test.mjs
pnpm mobile:sync android
.\packages\mobile\android\gradlew.bat -p packages/mobile/android :app:testDebugUnitTest :app:assembleDebug :app:assembleDebugAndroidTest
```

Use JDK 21 for the candidate. The JVM adapter operates on temporary local fixtures. Four Fastify-specific tests cover the reference engine's on-disk migration, finalization and settings checks. Run `:app:connectedDebugAndroidTest` with the intended test device selected to exercise the service.

The Android LAN test checks separate listeners, loopback-only administration, the Join export and self-pairing protection. With both debug APKs installed, `node scripts/verify-android-host.mjs <serial> --screen-off` uses ADB for local admin and connects for the transfer over the phone's advertised network address. Start with Wi-Fi or Android's system hotspot already enabled. The default export is `/sdcard/Download/NearShare`. Pass `--inbox=/sdcard/Documents/YourFolder` for a folder chosen in Android Storage. The test creates a named fixture and leaves its verified copy available in the selected folder. Changing networks requires restarting the debug host.

For an isolated Android emulator, `node scripts/verify-android-folder.mjs emulator-5574 NearSharePreview6` exercises the system folder picker and checks that the selection survives relaunch. The transfer script accepts `--emulator-forward` on an emulator, using an ADB tunnel for the transfer path. An emulator-forward result does not qualify as Wi-Fi or hotspot verification.

## Gate for showing Host on Android

1. Pass the portable wire tests with the Android engine. Verify the LAN side denies admin access and that the browser, Windows client and Android client interoperate.
2. Verify a transfer over 2 GiB, interruption and resume, digest, and history in Standard and Direct, with Private both off and on when supported. Use the chosen Android inbox and preserve partial data after an interrupted service.
3. Pair from Windows and a second phone by code and QR. Check approval in foreground and background, ten minutes of screen-off hosting, hotspot or Wi-Fi without internet, and Stop from the notification.
