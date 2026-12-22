# NearShare protocol v2

The Fastify engine is the reference. The desktop app embeds it. The app release and the wire protocol have independent versions. Hosts listen on the advertised TCP port and serve HTTP and WebSocket on the same origin.

## Discovery and identity

An IPv4 UDP announcement on port 8788 is a UTF-8 JSON object with `type: "nearshare-discover"`, the actual TCP `port`, and `name`. The source address provides the host IP. Announcements contain no pairing code, tokens or admin URL.

`GET /api/health`, `/api/info` and `/api/ping` are public. They provide health and capability hints. `POST /api/pair` accepts the six-digit `code`, a stable `deviceId` and a display `name`. When approval is required, the response contains `pending` and `expiresAt`. Poll `POST /api/pair/claim` with the pending ID until approved, denied or expired. A successful grant contains a short-lived client token and its expiry. Invitations are single-use and rate-limited. A QR points to `/join#code=…`, with `private=1` for Private pairing. It only pre-fills the form.

Admin operations require a loopback peer, a loopback HTTP Host header and the running instance’s bearer token. Admin paths include `GET /api/admin/state`, `GET /api/admin/logs`, `POST /api/admin/settings`, `POST /api/admin/code`, `POST /api/admin/pending/:id` and `DELETE /api/admin/devices/:id`. A host may authenticate locally as a participant with that identity. Production hosts refuse code-based self-pairing.

The local Devices page uses the admin state endpoint to display the bound `port`, `lanUrl`, adapter name when available, and whether the local participant is ready for Direct. The opening page on another device uses Join. Moving the controls on the local page does not change the invitation, approval, or transfer protocol.

`GET /api/client/session` checks a grant. `POST /api/client/forget` revokes it. Clients send bearer authentication on protected requests. The server scopes file send, receive, notes and clipboard capabilities and closes sockets for revoked tokens. If a Private session check receives HTTP 401 or 403 without authenticated response metadata, the client returns to Join and asks for a fresh code. It keeps the saved credential until it expires or is replaced.

The host saves the approval and Private pairing preferences with the selected inbox. Restarting creates a new host instance and invitation. The preferences file contains only the two settings.

## Resumable uploads

1. `POST /api/upload/session/start` takes sender metadata, an optional target ID, optional `resumeUploadId` and a file list. Each file provides `name`, `relativePath`, `size`, MIME `type` and optional `lastModified`. Use the same file identity and destination to resume.
2. The response supplies `uploadId`, `chunkSize` and per-file `totalChunks` and `uploadedChunks`. `GET /api/upload/session/:uploadId` returns the current resume state. Relative paths are sanitized and scoped to the inbox.
3. `PUT /api/upload/session/:uploadId/chunk?fileIndex=N&chunkIndex=M` sends raw `application/octet-stream` starting at `M * chunkSize` within file N. Indexes are zero-based. Respect the negotiated chunk size, with only the final chunk shorter. The protected Private transport authenticates and unwraps the same chunk payload.
4. `POST /api/upload/session/:uploadId/complete` accepts `sha256s`, an ordered array of SHA-256 hex digests, finalizes only with every chunk present and reports `verified` after a digest match. The upload ID is also the completed transfer and history ID. `GET /api/history` lists recent completed transfers for the caller. Active session manifests preserve file and chunk metadata across restarts.
5. `POST /api/download-ticket` takes `uploadId` and `relativePath` and returns a short-lived path to `GET /api/download/:uploadId/:filePath`. Private clients instead use the authenticated `POST /api/client/private-download` stream.

For an explicit recovery, supply `recover: true` and the existing `resumeUploadId`. Recovery still requires the same destination and file metadata. Hosts and clients can recover their own role's sessions. Legacy manifests without a role remain readable. The upload ID and saved chunks are unchanged when a session is recovered.

The default inbox and the current Host roster ID identify the same destination in new manifests. The host can accept either after a restart, when its instance ID changes. Transfers to a client still require the original recipient ID.

Turbo permits plain LAN transport. Private uses the shared OPAQUE pairing implementation via `/api/pair/private/start` and `/api/pair/private/finish` (and `/api/pair/claim` when approval is needed). Both peers authenticate against the invitation and negotiate a session key. Private HTTP proofs, record framing, counters, authentication tags and derivation are defined by the `packages/shared/private-*.mjs` implementation and its tests. Never fall back to Turbo after a failed Private exchange.

## WebSocket and errors

`/events` upgrades with `nearshare.v1` and a client token, `nearshare.host.v1` and a local admin token, or the authenticated Private subprotocol defined by `packages/shared/private-socket.mjs`. The initial `hello` includes the host, self and roster. Server events include `devices`, `device-online`, `device-offline`, `files-received`, `clipboard-update`, `new-note` and `note-status`. Client requests include `ping`, `devices-request`, `send-note`, `note-read`, `clipboard` and the legacy drag/transfer-offer messages. Private encrypts and authenticates these messages. Rosters contain no grants or invitations.

Failure bodies include an `error` message. The status is the machine-readable signal. Relevant statuses include `400` for invalid parameters, `401` for a missing/invalid session or incorrect code, `403` for role/scope failures, `404` for unavailable or expired resources, `409` for conflicts or incomplete uploads, `410` for used/expired invitations where returned, `413` for size limits, `422` for digest mismatch and `429` for pairing throttles. WebSocket policy violations close with code `1008` or reject the upgrade. Code `4001` indicates another connection is serving the same device. The replaced window stops reconnecting and retains its saved session for a later reload.

## Conformance

Run `pnpm test:protocol` for the reference engine’s role and pairing checks, Private protocol tests and diagnostics. Run `node scripts/verify-large-transfer.mjs --host-device` for interruption, restart, manifest recovery, history and SHA-256 verification over 2 GiB. The `--direct` and `--private` flags can be tested independently and together.

Use `NEARSHARE_CONFORMANCE_ADAPTER` with `node --test scripts/nearshare-roles.test.mjs` and the large-transfer runner to check a candidate. The adapter exports `start({ inbox, port, env })` and returns `{ base, admin, stop }`. The endpoint must be local or forwarded to loopback, the candidate must use a disposable inbox, and `stop()` must be idempotent. Repeated starts for the same inbox must recover its data. The runner provides short TTL, Private-mode and single-machine fixture settings as needed. An adapter must translate those test settings into its own fixture. Tests that inspect Fastify's exact on-disk format stay reference-only. Real LAN admission and device behavior require separate checks.

## Optional Direct v1 capability in 0.3.0

After the authenticated hello, each compatible native app registers a direct-ready message with version 1. Version 0 withdraws the capability. This advertisement grants no permissions. Session start requests carry a direct boolean and the host selects Direct only for two distinct currently capable sockets. A browser or older peer uses Standard. Existing session manifests keep their original storage layout and chunk size on resume.

Direct uses the normal authenticated PUT endpoint with disjoint positional writes under the session's hidden chunk directory. The host advertises only ranges whose writes have reached the manifest. It verifies the staged files against the submitted SHA-256 array before promoting them. A checksum mismatch invalidates that file's ranges. Host-bound transfers end at the host inbox.

For an addressed client, a direct-offer message carries the upload ID. The receiver posts the ID to /api/direct/read for metadata, then requests fileIndex and chunkIndex ranges. Only the intended client with receive scope and a live Direct capability can read them. HTTP 202 means the range has not arrived yet. HTTP 503 means the intended recipient needs to reestablish Direct readiness. HTTP 200 carries a bounded range or metadata. Private sessions authenticate and encrypt these requests, replies and socket messages using the same protocol as Standard. Completed metadata contains the SHA-256 values. Each recipient checks the destination file before making it available. The receiver sends ack after local verification. The sender can distinguish host acceptance from device confirmation.

The Fastify host remains the archive and relay for addressed client transfers. There is no new listening port or peer-to-peer trust path. Windows clients use a Downloads subfolder. Android uses an app-private directory excluded from backup. Downloads never launch automatically. A browser can download a completed archive copy as before.
