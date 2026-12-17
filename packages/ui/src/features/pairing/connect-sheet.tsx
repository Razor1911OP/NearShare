import { discoverHosts, hasNativeDiscovery } from "../files/native-files";
import type { DiscoveredHost } from "../shell/platform";
import { Capacitor } from "@capacitor/core";
import { androidIntent, parseInvitation, type Invitation } from "./invitation";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link2, Loader2, X, Server } from "lucide-react";
import { Action } from "@/components/ns/action";
import { AppearanceButton } from "@/features/shell/appearance";
import { useNearShare } from "../nearshare/store";
import { useTransportContext } from "../nearshare/transport-provider";
import { getServerBase, serverLabel } from "../nearshare/server-url";
import { makeDeviceIdentity } from "../nearshare/protocol";
import { ConnectionDiagnostics } from "./connection-diagnostics";
import { readInvitationQr } from "./read-invitation-qr";
import { QrCamera } from "./qr-camera";

const CODE_LENGTH = 6;

export function ConnectSheet({ inline = false, onBusy }: { inline?: boolean; onBusy?: (busy: boolean) => void } = {}) {
  const { connectOpen, closeConnect, connect, incomingInvitation } = useTransportContext();
  const active = inline || connectOpen;
  const status = useNearShare((s) => s.status);
  const error = useNearShare((s) => s.error);
  const [digits, setDigits] = useState<string[]>(Array(CODE_LENGTH).fill(""));
  const [server, setServer] = useState("");
  const [name, setName] = useState("");
  const [privateMode, setPrivateMode] = useState(false);
  const [privateInvitation, setPrivateInvitation] = useState(false);
  const [discovering, setDiscovering] = useState(false);
  const [nearby, setNearby] = useState<DiscoveredHost[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [readingQr, setReadingQr] = useState(false);
  const [cameraOpen, setCameraOpen] = useState(false);
  const [canStreamCamera, setCanStreamCamera] = useState(false);
  const [invitationError, setInvitationError] = useState("");
  const [invitation, setInvitation]=useState<Invitation>();
  const [offerApp,setOfferApp]=useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const qrInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const scanAttempt = useRef(0);
  const [phone,setPhone]=useState(false);
  useEffect(() => {
    const native = Capacitor.isNativePlatform();
    setPhone(native || /Android|iPhone/i.test(navigator.userAgent));
    setCanStreamCamera((!native || Capacitor.getPlatform() === "android") &&
      typeof navigator.mediaDevices?.getUserMedia === "function");
  }, []);
  const prefill = useCallback((value:Invitation) => {
    setInvitation(value);
    setServer(value.url.origin);
    setDigits(value.code.split(""));
    setPrivateMode(value.privateMode);
    setPrivateInvitation(value.privateMode);
  }, []);
  const readLiveQr = useCallback((text: string) => {
    setCameraOpen(false);
    try { prefill(parseInvitation(text)); }
    catch (error) {
      setInvitationError(error instanceof Error ? error.message : "Could not read the invitation.");
    }
  }, [prefill]);
  const scanQr = async (file: File) => {
    const attempt = ++scanAttempt.current;
    setReadingQr(true);
    setInvitationError("");
    try {
      const text = await readInvitationQr(file).catch(() => {
        throw new Error("No QR code found. Try a clearer image or enter the 6-digit code.");
      });
      const value = parseInvitation(text);
      if (scanAttempt.current === attempt) prefill(value);
    } catch (error) {
      if (scanAttempt.current === attempt) {
        setInvitationError(error instanceof Error ? error.message : "Could not read the invitation.");
      }
    } finally {
      if (scanAttempt.current === attempt) setReadingQr(false);
    }
  };

  const cells = useRef<(HTMLInputElement | null)[]>([]);

  useEffect(() => {
    const panel = dialog.current;
    if (!active) { panel?.close(); return; }
    if (panel && !panel.open) panel.showModal();
    const applyInvitation = (isOpening: boolean) => {
      const params = new URLSearchParams(window.location.hash.slice(1));
      const code = params.get("code");
      if (!isOpening && !code) return;
      scanAttempt.current++;
      setReadingQr(false);
      setCameraOpen(false);
      setInvitationError("");
      setName(makeDeviceIdentity().name);
      setInvitation(undefined);
      setOfferApp(false);
      setServer(getServerBase());
      setDigits(Array(CODE_LENGTH).fill(""));
      setPrivateMode(false);
      setPrivateInvitation(false);
      if (incomingInvitation) {
        prefill(incomingInvitation);
        return;
      }
      if (code) {
        try {
          const value = parseInvitation(location.href, true);
          prefill(value);
          setOfferApp(!params.has("web") && !Capacitor.isNativePlatform() && /Android/i.test(navigator.userAgent));
        } catch(error) {
          setInvitationError(error instanceof Error ? error.message : "Invalid invitation.");
        } finally {
          history.replaceState(null, "", location.pathname);
        }
        return;
      }
      if (!inline) requestAnimationFrame(() => cells.current[0]?.focus());
    };
    const onHashChange = () => applyInvitation(false);
    applyInvitation(true);
    window.addEventListener("hashchange", onHashChange);
    return () => {
      scanAttempt.current++;
      window.removeEventListener("hashchange", onHashChange);
    };
  }, [active, inline, incomingInvitation, prefill]);

  useEffect(() => {
    if (!active || !hasNativeDiscovery()) return;
    let discoveringHere = true;
    setDiscovering(true);
    setNearby(null);
    void discoverHosts().then(
      (hosts) => { if (discoveringHere) setNearby(hosts); },
      () => { if (discoveringHere) setNearby([]); },
    ).finally(() => { if (discoveringHere) setDiscovering(false); });
    return () => { discoveringHere = false; };
  }, [active]);

  useEffect(() => {
    onBusy?.(busy);
    return () => onBusy?.(false);
  }, [busy, onBusy]);

  const code = digits.join("");
  useEffect(() => {
    if (!active) return;
    const onBack = (event: Event) => {
      if (!event.defaultPrevented && (inline || Array.from(document.querySelectorAll("dialog[open]")).at(-1) === dialog.current) && busy) {
        event.preventDefault();
      }
    };
    window.addEventListener("nearshare:back", onBack, true);
    return () => window.removeEventListener("nearshare:back", onBack, true);
  }, [active, busy, inline]);

  const setDigit = (index: number, value: string) => {
    setInvitationError("");
    const chars = value.replace(/\D/g, "").split("");
    if (!chars.length) {
      setDigits((d) => d.map((c, i) => (i === index ? "" : c)));
      return;
    }
    setDigits((d) => {
      const next = [...d];
      chars.forEach((ch, k) => {
        if (index + k < CODE_LENGTH) next[index + k] = ch;
      });
      return next;
    });
    const focus = Math.min(index + chars.length, CODE_LENGTH - 1);
    cells.current[focus]?.focus();
  };

  const submit = async () => {
    if (code.length !== CODE_LENGTH || busy || readingQr || cameraOpen) return;
    setBusy(true);
    const ok = await connect({ code, server, name, privateMode });
    setBusy(false);
    if (ok) {
      void window.nearShareDesktop?.rememberJoin().catch(() => {});
      closeConnect();
    }
  };

  const form = <>
            {!inline && <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-border-strong sm:hidden" />}

            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold tracking-tight">{inline ? "Join" : "Connect to host"}</h2>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  {invitation ? "Join "+(invitation.name||invitation.url.host)+"?" : "Enter the six digits from your NearShare host."}
                </p>
              </div>
              {!inline && <div className="flex items-center gap-2">
                <AppearanceButton />
                <button className="appearance-trigger" aria-label="Close pairing" disabled={busy} onClick={closeConnect}><X size={17} aria-hidden /></button>
              </div>}
            </div>

            <div className="mt-3 flex justify-between gap-1 sm:gap-2">
              {digits.map((d, i) => (
                <input
                  key={i}
                  ref={(el) => {
                    cells.current[i] = el;
                  }}
                  value={d}
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  aria-label={`Pairing code digit ${i + 1}`}
                  onChange={(e) => setDigit(i, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Backspace" && !digits[i] && i > 0) cells.current[i - 1]?.focus();
                    if (e.key === "Enter") void submit();
                  }}
                  onPaste={(e) => {
                    e.preventDefault();
                    setDigit(0, e.clipboardData.getData("text"));
                  }}
                  className="text-numeric h-12 w-full min-w-0 rounded-xl border border-border-strong bg-surface-sunken text-center text-xl font-semibold sm:h-14"
                />
              ))}
            </div>

            {error && status === "denied" && (
              <p className="mt-4 rounded-2xl bg-destructive/10 px-3 py-2 text-xs text-destructive">
                {error}
              </p>
            )}

            {offerApp && invitation && <a className="mb-2 flex min-h-12 items-center justify-center rounded-full bg-primary px-4 text-sm font-semibold text-primary-foreground" href={androidIntent(invitation)}>Open in NearShare Android</a>}
            <Action variant={offerApp?"quiet":"primary"} className="min-h-12 w-full" onClick={submit} disabled={code.length !== CODE_LENGTH || busy || readingQr || cameraOpen}>
              {busy && <Loader2 className="h-4 w-4 motion-safe:animate-spin" />}
              {busy ? "Pairing…" : offerApp ? "Join in browser" : "Pair device"}
            </Action>
            <div className="mt-2 flex flex-wrap gap-2">
            {(canStreamCamera || phone) && (
              <Action size="sm" className="min-h-12" disabled={busy || readingQr || cameraOpen} onClick={() => {
                if (!canStreamCamera) {
                  cameraInput.current?.click();
                  return;
                }
                setInvitationError("");
                setCameraOpen(true);
              }}>Scan with camera</Action>
            )}
            {phone && canStreamCamera && <Action size="sm" className="min-h-12" disabled={busy || readingQr} onClick={() => {
              setCameraOpen(false);
              cameraInput.current?.click();
            }}>Take QR photo</Action>}
            <input ref={cameraInput} type="file" accept="image/*" capture="environment" className="hidden"
              onChange={event=>{const file=event.target.files?.[0];if(file)void scanQr(file);event.target.value="";}} />
            <Action size="sm" className="min-h-12" disabled={busy || readingQr} onClick={() => {
              setCameraOpen(false);
              qrInput.current?.click();
            }}>Choose QR image</Action>
            <input ref={qrInput} type="file" accept="image/*" className="hidden"
              onChange={(event) => {
                const file = event.target.files?.[0];
                if (file) void scanQr(file);
                event.target.value = "";
              }} />
            </div>
            {active && cameraOpen && <QrCamera onRead={readLiveQr} onClose={() => setCameraOpen(false)} />}
            {readingQr && <p role="status" className="mt-2 text-sm text-muted-foreground">Reading QR code…</p>}
            {invitationError && <p role="alert" className="mt-2 text-sm text-destructive">{invitationError}</p>}
            {(discovering || nearby) && <section className="mt-4" aria-label="Nearby hosts">
              <h4 className="text-sm font-semibold">Nearby hosts</h4>
              {discovering && <p role="status" className="ns-discover mt-1 text-sm text-muted-foreground">Looking for hosts on this network…</p>}
              {nearby?.length === 0 && <p className="mt-1 text-sm text-muted-foreground">No hosts found. Try a QR or enter the address under Advanced.</p>}
              {!!nearby?.length && <ul className="mt-2 grid gap-2">{nearby.map((host) => <li key={host.url}>
                <Action className="min-h-12 w-full justify-start wrap-anywhere" aria-pressed={server === host.url}
                  variant={server === host.url ? "primary" : "quiet"} onClick={() => setServer(host.url)}>{host.name}</Action>
              </li>)}</ul>}
            </section>}
            <details className="mt-1">
              <summary className="flex min-h-12 cursor-pointer items-center text-sm font-semibold">Advanced connection settings</summary>
              <div className="grid gap-2">
                <label className="flex min-h-12 items-center gap-2 text-sm">
                  <input type="checkbox" checked={privateMode} disabled={privateInvitation} onChange={(event) => setPrivateMode(event.target.checked)} />
                  Use Private pairing
                </label>
                <Field label="Host address" icon={Server}>
                  <input value={server} onChange={(event) => { setServer(event.target.value);setInvitation(undefined);setOfferApp(false); }} placeholder={serverLabel()}
                    aria-label="Host address" className="min-w-0 bg-transparent text-base outline-none" />
                </Field>
                <Field label="This device is called" icon={Link2}>
                  <input value={name} onChange={(event) => setName(event.target.value)} aria-label="Device name"
                    className="min-w-0 bg-transparent text-base outline-none" />
                </Field>
                <ConnectionDiagnostics server={server} />
                {phone && <p className="text-xs text-muted-foreground">Your camera or Google Lens can also open a NearShare invitation.</p>}
              </div>
            </details>
  </>;
  return inline ? <section className="surface-panel devices-choice" aria-label="Join" aria-busy={busy}>{form}</section>
    : <dialog ref={dialog} role="dialog" aria-label="Connect to a NearShare host"
        className="pairing-dialog surface-panel px-3 py-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6"
        onClose={(event) => { if (event.target === event.currentTarget) closeConnect(); }}
        onCancel={(event) => { if (event.target === event.currentTarget && busy) event.preventDefault(); }}>
        {form}
      </dialog>;
}

function Field({
  label,
  icon: Icon,
  children,
}: {
  label: string;
  icon: typeof Server;
  children: React.ReactNode;
}) {
  return (
    <label className="pairing-field grid min-h-12 grid-cols-[auto_minmax(0,1fr)] items-center gap-2 rounded-xl border border-border-strong bg-surface-sunken px-3 py-2">
      <Icon className="h-4 w-4 shrink-0 text-muted-foreground" strokeWidth={1.9} />
      <span className="flex min-w-0 flex-col">
        <span className="text-xs font-semibold text-muted-foreground">{label}</span>
        {children}
      </span>
    </label>
  );
}
