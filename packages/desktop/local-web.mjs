import { createServer, request as forward } from "node:http";
import { createReadStream } from "node:fs";
import { resolve, sep, extname } from "node:path";
import { once } from "node:events";

const mime = {
  ".html": "text/html", ".js": "application/javascript", ".css": "text/css",
  ".png": "image/png", ".svg": "image/svg+xml", ".woff2": "font/woff2",
  ".ico": "image/x-icon", ".txt": "text/plain",
};

export async function openLocalWeb(bundle, hostPort) {
  const root = resolve(bundle);
  const server = createServer((request, reply) => {
    const url = localRequest(request, server);
    if (!url) { reply.writeHead(403).end(); return; }
    if (url.pathname.startsWith("/api/")) {
      const port = hostPort();
      if (!port) { reply.writeHead(503, { "Content-Type": "application/json" }).end('{"error":"Hosting is stopped."}'); return; }
      const upstream = forwardHost(request, url, port);
      upstream.on("response", (response) => {
        reply.writeHead(response.statusCode, response.headers);
        response.on("error", () => reply.destroy());
        response.pipe(reply);
      });
      upstream.on("error", () => {
        if (reply.headersSent) reply.destroy();
        else reply.writeHead(502, { "Content-Type": "application/json" }).end('{"error":"The local host is unavailable."}');
      });
      reply.on("close", () => { if (!reply.writableFinished) upstream.destroy(); });
      request.pipe(upstream);
      return;
    }

    try {
      const pathname = decodeURIComponent(url.pathname);
      if (/^\/host(?:\.html|\/)?$/.test(pathname) || pathname === "/join" || pathname === "/join.html") {
        reply.writeHead(302, { Location: "/" + url.search }).end();
        return;
      }
      const file = resolve(root, "." + (pathname === "/" ? "/index.html" : pathname));
      if (!file.startsWith(root + sep)) { reply.writeHead(404).end(); return; }
      const stream = createReadStream(file);
      stream.once("open", () => {
        reply.setHeader("Content-Type", mime[extname(file)] || "application/octet-stream");
        reply.setHeader("X-Content-Type-Options", "nosniff");
        stream.pipe(reply);
      });
      stream.once("error", () => { if (reply.headersSent) reply.destroy(); else reply.writeHead(404).end(); });
      reply.on("close", () => stream.destroy());
    } catch { reply.writeHead(400).end(); }
  });
  server.on("upgrade", (request, socket, head) => {
    const url = localRequest(request, server);
    const port = hostPort();
    if (!url || url.pathname !== "/events" || !port) { socket.destroy(); return; }
    const upstream = forwardHost(request, url, port);
    upstream.on("upgrade", (response, peer, first) => {
      peer.on("error", () => socket.destroy());
      socket.on("error", () => peer.destroy());
      socket.once("close", () => peer.destroy());
      peer.once("close", () => socket.destroy());
      const lines = ["HTTP/1.1 101 Switching Protocols"];
      for (let index = 0; index < response.rawHeaders.length; index += 2) {
        lines.push(response.rawHeaders[index] + ": " + response.rawHeaders[index + 1]);
      }
      socket.write(lines.join("\r\n") + "\r\n\r\n");
      if (first.length) socket.write(first);
      if (head.length) peer.write(head);
      socket.pipe(peer).pipe(socket);
    });
    upstream.on("response", (response) => { response.resume(); socket.destroy(); });
    upstream.on("error", () => socket.destroy());
    socket.on("error", () => upstream.destroy());
    upstream.end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server;
}

function localRequest(request, server) {
  const host = `127.0.0.1:${server.address().port}`;
  const origin = `http://${host}`;
  if (request.headers.host !== host || (request.headers.origin && request.headers.origin !== origin)) return null;
  const url = URL.parse(request.url, origin);
  return url?.origin === origin ? url : null;
}

function forwardHost(request, url, port) {
  // Keep the original loopback authority so Fastify's admin Origin check still applies.
  return forward({
    hostname: "127.0.0.1", port, path: url.pathname + url.search,
    method: request.method, headers: request.headers, agent: false,
  });
}
