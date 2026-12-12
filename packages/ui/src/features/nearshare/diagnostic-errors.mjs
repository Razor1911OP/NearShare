export function diagnoseError(error, target, pageProtocol = "") {
  const message = error instanceof Error ? `${error.name}: ${error.message}` : String(error);
  if ((pageProtocol === "https:" && target.startsWith("http:")) || /cleartext|mixed content|err_blocked_by_response/i.test(message)) {
    return { kind: "cleartext-blocked", message, fix: "Open the host's HTTP URL directly, or use HTTPS for both the dashboard and host." };
  }
  if (/unknownhost|enotfound|name_not_resolved|unknown host|dns/i.test(message)) {
    return { kind: "dns", message, fix: "Use the numeric LAN address shown by the host, including its current port." };
  }
  if (/connection refused|econnrefused|err_connection_refused/i.test(message)) {
    return { kind: "refused", message, fix: "Start NearShare on the host and enter the address and port it prints." };
  }
  if (/timeout|timed out|aborterror/i.test(message)) {
    return { kind: "timeout", message, fix: "Join the same Wi-Fi, keep NearShare open on the host, and check its LAN firewall rule." };
  }
  return { kind: "unclassified", message, fix: "Open the host URL in a browser to see the network error. Check the host address, Wi-Fi, and firewall." };
}

