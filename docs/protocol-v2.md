# NearShare protocol v2

The Fastify engine is the reference. The desktop app embeds it. The app release and the wire protocol have independent versions. Hosts listen on the advertised TCP port and serve HTTP and WebSocket on the same origin.

## Discovery and identity

An IPv4 UDP announcement on port 8788 is a UTF-8 JSON object with `type: "nearshare-discover"`, the actual TCP `port`, and `name`. The source address provides the host IP. Announcements contain no pairing code, tokens or admin URL.

`GET /api/health`, `/api/info` and `/api/ping` are public. They provide health and capability hints. `POST /api/pair` accepts the six-digit `code`, a stable `deviceId` and a display `name`. When approval is required, the response contains `pending` and `expiresAt`. Poll `POST /api/pair/claim` with the pending ID until approved, denied or expired. A successful grant contains a short-lived client token and its expiry. Invitations are single-use and rate-limited. A QR points to `/join#code=…`, with `private=1` for Private pairing. It only pre-fills the form.

Admin operations require a loopback peer, a loopback HTTP Host header and the running instance’s bearer token. Admin paths include `GET /api/admin/state`, `GET /api/admin/logs`, `POST /api/admin/settings`, `POST /api/admin/code`, `POST /api/admin/pending/:id` and `DELETE /api/admin/devices/:id`. A host may authenticate locally as a participant with that identity. Production hosts refuse code-based self-pairing.

`GET /api/client/session` checks a grant. `POST /api/client/forget` revokes it. Clients send bearer authentication on protected requests. The server scopes file send, receive, notes and clipboard capabilities and closes sockets for revoked tokens.

## Resumable uploads

1. `POST /api/upload/session/start` takes sender metadata, an optional target ID, optional `resumeUploadId` and a file list. Each file provides `name`, `relativePath`, `size`, MIME `type` and optional `lastModified`. Use the same file identity and destination to resume.
2. The response supplies `uploadId`, `chunkSize` and per-file `totalChunks` and `uploadedChunks`. `GET /api/upload/session/:uploadId` returns the current resume state. Relative paths are sanitized and scoped to the inbox.
3. `PUT /api/upload/session/:uploadId/chunk?fileIndex=N&chunkIndex=M` sends raw `application/octet-stream` starting at `M * chunkSize` within file N. Indexes are zero-based. Respect the negotiated chunk size, with only the final chunk shorter. The protected Private transport authenticates and unwraps the same chunk payload.
4. `POST /api/upload/session/:uploadId/complete` accepts `sha256s`, an ordered array of SHA-256 hex digests, finalizes only with every chunk present and reports `verified` after a digest match. The upload ID is also the completed transfer and history ID. `GET /api/history` lists recent completed transfers for the caller. Active session manifests preserve file and chunk metadata across restarts.
5. `POST /api/download-ticket` takes `uploadId` and `relativePath` and returns a short-lived path to `GET /api/download/:uploadId/:filePath`. Private clients instead use the authenticated `POST /api/client/private-download` stream.

Turbo permits plain LAN transport. Private uses the shared OPAQUE pairing implementation via `/api/pair/private/start` and `/api/pair/private/finish` (and `/api/pair/claim` when approval is needed). Both peers authenticate against the invitation and negotiate a session key. Private HTTP proofs, record framing, counters, authentication tags and derivation are defined by the `packages/shared/private-*.mjs` implementation and its tests. Never fall back to Turbo after a failed Private exchange.

## WebSocket and errors

`/events` upgrades with `nearshare.v1` and a client token, `nearshare.host.v1` and a local admin token, or the authenticated Private subprotocol defined by `packages/shared/private-socket.mjs`. The initial `hello` includes the host, self and roster. Server events include `devices`, `device-online`, `device-offline`, `files-received`, `clipboard-update`, `new-note` and `note-status`. Client requests include `ping`, `devices-request`, `send-note`, `note-read`, `clipboard` and the legacy drag/transfer-offer messages. Private encrypts and authenticates these messages. Rosters contain no grants or invitations.

Failure bodies include an `error` message. The status is the machine-readable signal. Relevant statuses include `400` for invalid parameters, `401` for a missing/invalid session or incorrect code, `403` for role/scope failures, `404` for unavailable or expired resources, `409` for conflicts or incomplete uploads, `410` for used/expired invitations where returned, `413` for size limits, `422` for digest mismatch and `429` for pairing throttles. WebSocket policy violations close with code `1008` or reject the upgrade.

## Conformance

Run `pnpm test:protocol` for the reference engine’s role and pairing checks, Private protocol tests and diagnostics. Run `node scripts/verify-large-transfer.mjs` and repeat with `--private` for interruption, restart, manifest recovery, history and end-to-end digest verification over 2 GiB. See the Android and browser status in the README for available engines.
