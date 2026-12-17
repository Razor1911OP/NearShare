"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Radio } from "lucide-react";
import { Action } from "@/components/ns/action";
import { Startup } from "@/features/shell/app-frame";
import { ClientOpening } from "@/features/shell/client-opening";
import { HostOpening } from "@/features/shell/host-opening";
import type { DesktopRole } from "@/features/shell/platform";
import { useNearShare } from "@/features/nearshare/store";
import { hostFetch, type HostIdentity } from "@/features/nearshare/use-transport";

export default function OpeningPage() {
  const identityRef = useRef<HostIdentity | undefined>(undefined);
  const [identity, setIdentity] = useState<HostIdentity>();
  const [desktop, setDesktop] = useState(false);
  const [ready, setReady] = useState(false);
  const [starting, setStarting] = useState(false);
  const [restoreClient, setRestoreClient] = useState(true);
  const [error, setError] = useState("");

  const applyIdentity = useCallback((next?: HostIdentity) => {
    if (identityRef.current?.token === next?.token) return;
    const old = identityRef.current;
    identityRef.current = next;
    if (old && !next) setRestoreClient(false);
    useNearShare.getState().goOffline();
    if (!next || !old) history.replaceState(null, "", location.pathname);
    setIdentity(next);
  }, []);

  const applyRole = useCallback((role: DesktopRole) => {
    applyIdentity(role.identity);
    setStarting(false);
    setReady(true);
  }, [applyIdentity]);

  useEffect(() => {
    const controller = window.nearShareDesktop;
    if (controller) {
      setDesktop(true);
      const unsubscribe = controller.onRoleChange(applyRole);
      let current = true;
      void controller.info().then((role) => { if (current) applyRole(role); }, () => {
        if (current) { setError("Could not read the local hosting engine."); setReady(true); }
      });
      return () => { current = false; unsubscribe(); };
    }

    const token = new URLSearchParams(location.hash.slice(1)).get("admin");
    try {
      if (token) sessionStorage.setItem("nearshare:admin", token);
      if (token) history.replaceState(null, "", location.pathname);
    } catch {}
    let stored = token;
    try { stored ||= sessionStorage.getItem("nearshare:admin"); } catch {}
    if (!stored || !/^(?:localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) {
      setReady(true);
      return;
    }
    const admin = stored;
    const signal = new AbortController();
    void hostFetch(admin, "/api/admin/state", { signal: signal.signal }).then(async (response) => {
      if (!response.ok) throw Error("Open the current local shortcut to manage this host.");
      const { instance } = await response.json();
      if (!signal.signal.aborted) applyIdentity({ token: admin, id: instance });
    }).catch((issue) => {
      if (!signal.signal.aborted) setError(issue.message);
    }).finally(() => {
      if (!signal.signal.aborted) setReady(true);
    });
    return () => signal.abort();
  }, [applyIdentity, applyRole]);

  if (!ready) return <Startup />;
  if (identity) return <HostOpening key={identity.token} identity={identity} desktop={desktop} />;
  return <ClientOpening error={error} restoreClient={restoreClient} hostChoice={desktop ? (pairing) =>
    <section className="surface-panel devices-choice" aria-label="Host">
      <div className="flex items-center gap-2"><Radio size={19} className="text-primary" aria-hidden /><h2 className="text-lg font-semibold">Host</h2></div>
      <p className="mt-0.5 text-xs text-muted-foreground">Let nearby devices join this computer.</p>
      <Action variant="primary" className="mt-3 min-h-12" disabled={starting || pairing} onClick={async () => {
        setStarting(true);
        setError("");
        try { applyRole(await window.nearShareDesktop!.startHost()); }
        catch (issue) {
          setStarting(false);
          setError(issue instanceof Error ? issue.message : "Could not start hosting.");
        }
      }}>{starting ? "Starting…" : "Start hosting"}</Action>
    </section> : undefined} />;
}
