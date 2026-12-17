# Protocol documentation

[NearShare protocol v2](protocol-v2.md) specifies discovery, pairing and approval, HTTP endpoints and error codes, WebSocket events, resumable chunk layout, Private framing, and optional Direct negotiation. Fastify in `packages/host` is the reference implementation. The [architecture](ARCHITECTURE.md) describes the application components and local storage.

Pairing and approvals appear on Devices for the authenticated local host. Join links still use `/join` and take the client through the same code validation. Starting or stopping hosting in Electron keeps the renderer address stable. Clients use the actual bound Fastify LAN address and port.
