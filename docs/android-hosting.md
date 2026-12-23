# Android hosting

The APK opens as a client. The candidate engine lives in a separate JVM project and has no Android service, Capacitor registration, or production entry point.

| Phase | Status |
| --- | --- |
| A · Wire contract | The existing [protocol](protocol-v2.md) documents the reference wire format. A lifecycle adapter now runs the HTTP and WebSocket suite and large-transfer runner against candidate engines. Fastify still runs the on-disk migration checks. |
| B · Kotlin engine | The isolated Ktor fixture listens on loopback. Health, local admin authorization, Standard pairing, approvals, expiry, backoff and token revocation are implemented. The private chunk store persists acknowledged offsets, including offsets beyond 2 GiB, and verifies complete files. Host upload, history and download routes, WebSocket presence, QR, Direct, Private, SAF, and revocable remembered devices remain open. |
| C · Android service | Pending. Use Android's foreground-service rules for a user-started host. Define shutdown separately for the in-app or notification Stop action, recents dismissal, and system Stop. Keep transfer checkpoints recoverable after a process termination. Exercise local Wi-Fi and hotspot routing, notification permission, wake and Wi-Fi locks, battery restrictions, and background approval on a handset. |
| D · Devices integration | Pending. Enable the native Host card only after on-device conformance and the physical-device acceptance checks below. |

## Isolated dependencies

- Kotlin Gradle plugin **2.3.21** compiles the JVM prototype using JDK 21. This matches the Kotlin runtime used by the selected Ktor release. [Kotlin Gradle compatibility](https://kotlinlang.org/docs/gradle-configure-project.html)
- Ktor CIO **3.6.3** supplies the maintained embeddable HTTP engine and a path to WebSocket support. NanoHTTPD's latest tagged release is 2.3.1. [Ktor server engines](https://ktor.io/docs/server-engines.html) · [Ktor release](https://github.com/ktorio/ktor/releases/tag/3.6.3) · [NanoHTTPD releases](https://github.com/NanoHttpd/nanohttpd/releases)
- Kotlinx Serialization JSON **1.11.0** handles bounded fixture JSON. Kotlin Test uses the plugin version to test pairing and saved ranges. These dependencies belong to the isolated Gradle build.

Android system Stop can terminate an app without callbacks. Android 15 and newer also time-limit background `dataSync` foreground services for apps targeting API 35 or newer. The on-device implementation must choose its service type against that contract and retain saved transfer state. Android 17 local network permission applies when targeting API 37 or newer. [Active apps Stop](https://developer.android.com/develop/background-work/services/fgs/handle-user-stopping) · [Foreground-service timeout](https://developer.android.com/develop/background-work/services/fgs/timeout) · [Local network permission](https://developer.android.com/privacy-and-security/local-network-permission)

## Run on Windows

```powershell
.\packages\mobile\android\gradlew.bat -p packages/mobile/experimental-host test installDist
node scripts/verify-kotlin-host.mjs
$env:NEARSHARE_CONFORMANCE_ADAPTER = 'scripts/kotlin-host-adapter.mjs'
node --test --test-timeout=15000 scripts/nearshare-roles.test.mjs
```

Use JDK 21 for the candidate. The final command is expected to fail until the complete engine is implemented. The JVM adapter operates only on temporary local fixtures. A device adapter will need to start and stop a disposable Android host through an isolated test entry point and forward its admin connection to loopback.

## Gate for showing Host on Android

1. Pass the portable wire tests with the Android engine. Verify the LAN side denies admin access and that the browser, Windows client and Android client interoperate.
2. Verify a transfer over 2 GiB, interruption and resume, digest, and history in Standard and Direct, with Private both off and on when supported. Use the chosen Android inbox and preserve partial data after an interrupted service.
3. Pair from Windows and a second phone by code and QR. Check approval in foreground and background, ten minutes of screen-off hosting, hotspot or Wi-Fi without internet, and Stop from the notification.
