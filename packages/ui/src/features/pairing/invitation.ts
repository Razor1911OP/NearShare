export type Invitation = { url: URL; code: string; privateMode: boolean; name?: string };

export function privateInvitationHost(hostname: string, allowLoopback = false) {
  const host = hostname.toLowerCase();
  const parts = host.split(".");
  if (parts.length === 4 && parts.every((part) => /^\d+$/.test(part) && Number(part) < 256)) {
    const [first, second] = parts.map(Number);
    return (
      first === 10 ||
      (first === 172 && second! >= 16 && second! <= 31) ||
      (first === 192 && second === 168) ||
      (first === 169 && second === 254) ||
      (allowLoopback && first === 127)
    );
  }
  return (
    /^\[(?:f[cd][\da-f]{2}|fe[89ab][\da-f]):[\da-f:]+\]$/.test(host) ||
    (allowLoopback && (host === "localhost" || host === "[::1]"))
  );
}

export function parseInvitation(raw: string, allowLoopback = false): Invitation {
  if (raw.length > 1600) throw Error("Invitation link is too long.");
  const url = new URL(raw);
  const parameters = new URLSearchParams(url.hash.slice(1));
  const code = parameters.get("code") ?? "";
  if (
    !["http:", "https:"].includes(url.protocol) ||
    url.username ||
    url.password ||
    url.search ||
    !/^\/join(?:\.html|\/)?$/.test(url.pathname) ||
    !/^\d{6}$/.test(code)
  ) {
    throw Error("This is not a valid NearShare invitation.");
  }
  if (!privateInvitationHost(url.hostname, allowLoopback)) {
    throw Error(
      "This invitation points outside the local network. Enter a trusted host address manually.",
    );
  }
  return {
    url,
    code,
    privateMode: parameters.get("private") === "1",
    name: parameters.get("name")?.slice(0, 70),
  };
}

export function parseAppLink(raw: string) {
  const link = new URL(raw);
  if (
    link.protocol !== "nearshare:" ||
    link.hostname !== "join" ||
    link.pathname ||
    link.username ||
    link.password ||
    link.port ||
    link.hash
  )
    throw Error("Invalid NearShare link.");
  return parseInvitation(link.searchParams.get("invite") ?? "");
}

export function androidIntent(invitation: Invitation) {
  const invite = encodeURIComponent(invitation.url.href);
  const fallback = new URL(invitation.url);
  const fragment = new URLSearchParams(fallback.hash.slice(1));
  fragment.set("web", "1");
  fallback.hash = fragment.toString();
  return (
    "intent://join?invite=" +
    invite +
    "#Intent;scheme=nearshare;package=com.nearshare.mobile;S.browser_fallback_url=" +
    encodeURIComponent(fallback.href) +
    ";end"
  );
}
