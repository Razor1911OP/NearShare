import { createSocket } from "node:dgram";

export function discoverHosts({ duration = 5500, port = 8788 } = {}) {
  return new Promise((resolve) => {
    const hosts = new Map();
    const socket = createSocket("udp4");
    const timer = setTimeout(finish, duration);
    function finish() {
      clearTimeout(timer);
      try { socket.close(); } catch {}
      resolve([...hosts.values()].sort((a, b) => a.name.localeCompare(b.name)));
    }
    socket.once("error", finish);
    socket.on("message", (payload, source) => {
      if (payload.length > 4096 || hosts.size >= 32 || source.address.startsWith("127.")) return;
      try {
        const beacon = JSON.parse(payload.toString("utf8"));
        if (beacon?.type !== "nearshare-discover" || !Number.isInteger(beacon.port) || beacon.port < 1 || beacon.port > 65535) return;
        const url = `http://${source.address}:${beacon.port}`;
        const name = typeof beacon.name === "string" && beacon.name.trim().slice(0, 80);
        hosts.set(url, { url, name: name || "NearShare host" });
      } catch {}
    });
    socket.bind(port);
  });
}
