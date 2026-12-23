import { discoverHosts, hasNativeDiscovery } from "../files/native-files";
import type { DiscoveredHost } from "../shell/platform";
import { Capacitor } from "@capacitor/core";
import { androidIntent, parseInvitation, type Invitation } from "./invitation";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Camera, ChevronDown, Link2, Loader2, QrCode, Server, X } from "lucide-react";
import { Action } from "@/components/ns/action";
import { AppearanceButton } from "@/features/shell/appearance";
import { useNearShare } from "../nearshare/store";
import { useTransportContext } from "../nearshare/transport-provider";
import { getServerBase, serverLabel } from "../nearshare/server-url";
import { makeDeviceIdentity } from "../nearshare/protocol";
import { ConnectionDiagnostics } from "./connection-diagnostics";
import { readInvitationQr } from "./read-invitation-qr";
import { QrCamera } from "./qr-camera";
import { nativeLinks } from "./native-links";

const CODE_LENGTH = 6;
const DISCOVERY_TIMEOUT_MS = 6500;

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
  const [canOpenExternalCamera, setCanOpenExternalCamera] = useState(false);
  const [invitationError, setInvitationError] = useState("");
  const [invitation, setInvitation]=useState<Invitation>();
  const [offerApp,setOfferApp]=useState(false);
  const [discoveryAttempt, setDiscoveryAttempt] = useState(0);
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const advanced = useRef<HTMLDetailsElement>(null);
  const hostAddress = useRef<HTMLInputElement>(null);
  const moreWays = useRef<HTMLDetailsElement>(null);
  const qrInput = useRef<HTMLInputElement>(null);
  const cameraInput = useRef<HTMLInputElement>(null);
  const scanAttempt = useRef(0);
  const [phone,setPhone]=useState(false);
  useEffect(() => {
    const native = Capacitor.isNativePlatform();
    setPhone(native || /Android|iPhone/i.test(navigator.userAgent));
    setCanStreamCamera((!native || Capacitor.getPlatform() === "android") &&
      typeof navigator.mediaDevices?.getUserMedia === "function");
    let current = true;
    void nativeLinks()?.hasExternalCamera().then(({ available }) => {
      if (current) setCanOpenExternalCamera(available);
    }).catch(() => {});
    return () => { current = false; };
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
    let awaiting = true;
    setDiscovering(true);
    setNearby(null);
    const finish = (hosts: DiscoveredHost[]) => {
      if (!awaiting) return;
      awaiting = false;
      window.clearTimeout(deadline);
      setNearby(hosts);
      setDiscovering(false);
    };
    const deadline = window.setTimeout(() => finish([]), DISCOVERY_TIMEOUT_MS);
    void discoverHosts().then(
      finish,
      () => finish([]),
    );
    return () => { awaiting = false; window.clearTimeout(deadline); };
  }, [active, discoveryAttempt]);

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
    const chars = value.replace(/\D/g, "").slice(0, CODE_LENGTH).split("");
    if (!chars.length) {
      setDigits((d) => d.map((c, i) => (i === index ? "" : c)));
      return;
    }
    if (chars.length === CODE_LENGTH) index = 0;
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

  const selectHost = (url: string) => {
    setServer(url);
    if (invitation && invitation.url.origin !== url) {
      setInvitation(undefined);
      setOfferApp(false);
      setPrivateInvitation(false);
      setDigits(Array(CODE_LENGTH).fill(""));
    }
    cells.current[0]?.focus();
  };
  const enterAddress = () => {
    if (advanced.current) advanced.current.open = true;
    hostAddress.current?.focus();
  };
  const pickQr = (input: HTMLInputElement | null) => {
    setCameraOpen(false);
    input?.click();
    if (moreWays.current) moreWays.current.open = false;
  };
  const scanDisabled = busy || readingQr || cameraOpen;
  const ready = code.length === CODE_LENGTH && !scanDisabled;
  const form = <div className="pair-content">
            {!inline && <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-border-strong sm:hidden" />}

            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
              <div className="min-w-0">
                <h2 className="text-lg font-semibold tracking-tight">{inline ? "Join" : "Connect to host"}</h2>
                <p className="mt-1 text-sm text-muted-foreground">
                  {invitation ? "Join "+(invitation.name||invitation.url.host)+"?" : "Pair with a host on your local network."}
                </p>
              </div>
              {!inline && <div className="flex items-center gap-2">
                <AppearanceButton />
                <button className="appearance-trigger" aria-label="Close pairing" disabled={busy} onClick={closeConnect}><X size={17} aria-hidden /></button>
              </div>}
            </div>

            <form className="pair-code-form" noValidate onSubmit={(event) => { event.preventDefault(); void submit(); }}>
              <fieldset className="min-w-0" aria-describedby={id + "-helper"}>
                <legend className="mb-2 text-sm font-semibold">Pairing code</legend>
                <div className="pair-code-grid">
              {digits.map((d, i) => (
                <input
                  key={i}
                  ref={(el) => {
                    cells.current[i] = el;
                  }}
                  value={d}
                  inputMode="numeric"
                  autoComplete={i === 0 ? "one-time-code" : "off"}
                  placeholder="·"
                  aria-label={`Pairing code digit ${i + 1}`}
                  spellCheck={false}
                  onFocus={(event) => event.currentTarget.select()}
                  onChange={(e) => setDigit(i, e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Backspace" && !digits[i] && i > 0) {
                      e.preventDefault();
                      setDigit(i - 1, "");
                      cells.current[i - 1]?.focus();
                    }
                  }}
                  onPaste={(e) => {
                    e.preventDefault();
                    setDigit(i, e.clipboardData.getData("text"));
                  }}
                  className="pair-code-cell text-numeric"
                />
              ))}
                </div>
              </fieldset>
            <Action type="submit" variant={offerApp?"quiet":"primary"} className="pair-submit min-h-12 w-full" disabled={!ready}>
              {busy && <Loader2 className="h-4 w-4 motion-safe:animate-spin" />}
              {busy ? "Pairing…" : offerApp ? "Join in browser" : "Pair device"}
            </Action>
            <p id={id + "-helper"} className="text-xs text-muted-foreground">
              {busy ? "Waiting for the host…" : code.length === CODE_LENGTH ? "The host may ask you to wait for approval." : "Enter or paste the six digits shown on the host."}
            </p>
            {error && status === "denied" && <p role="alert" className="rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p>}
            {offerApp && invitation && <a className="pair-option" href={androidIntent(invitation)}>Open in NearShare Android</a>}
            </form>
            <div className="pair-methods">
              <Action className="pair-scan min-h-12" disabled={scanDisabled} onClick={() => {
                setInvitationError("");
                if (canStreamCamera) setCameraOpen(true);
                else pickQr(phone ? cameraInput.current : qrInput.current);
              }}><QrCode size={17} aria-hidden /> Scan QR code</Action>
              <details ref={moreWays} className="pair-more">
                <summary className="pair-disclosure">More ways <ChevronDown size={16} aria-hidden /></summary>
                <div className="pair-more-menu surface-raised">
                  {phone && <button type="button" className="pair-option" disabled={busy || readingQr}
                    onClick={() => pickQr(cameraInput.current)}><Camera size={16} aria-hidden /> Take QR photo</button>}
                  <button type="button" className="pair-option" disabled={busy || readingQr}
                    onClick={() => pickQr(qrInput.current)}>Choose QR image</button>
                  {canOpenExternalCamera && <button type="button" className="pair-option" disabled={busy || readingQr}
                    onClick={() => {
                      setCameraOpen(false);
                      if (moreWays.current) moreWays.current.open = false;
                      void nativeLinks()?.openExternalCamera().catch(() => setInvitationError("Could not open a camera app. Choose a QR image or enter the code."));
                    }}>Open a camera app</button>}
                  <button type="button" className="pair-option" disabled={busy} onClick={() => {
                    if (moreWays.current) moreWays.current.open = false;
                    enterAddress();
                  }}>Enter host address</button>
                  {phone && <p className="px-2 py-1 text-xs text-muted-foreground">You can also open the invitation with your camera app or Google Lens.</p>}
                </div>
              </details>
            <input ref={cameraInput} type="file" accept="image/*" capture="environment" className="hidden"
              onChange={event=>{const file=event.target.files?.[0];if(file)void scanQr(file);event.target.value="";}} />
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
            {(discovering || nearby) && <section className="pair-nearby" aria-label="Nearby hosts">
              <h3 className="text-sm font-semibold">Nearby hosts</h3>
              {discovering && <p role="status" className="mt-1 flex items-center gap-2 text-sm text-muted-foreground">
                <Loader2 size={16} className="shrink-0 motion-safe:animate-spin" aria-hidden /> Looking for hosts on this network…
              </p>}
              {nearby?.length === 0 && <>
                <p className="mt-1 text-sm text-muted-foreground">No hosts found. Check that you’re on the same Wi-Fi.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  <Action className="min-h-12" variant="ghost" onClick={enterAddress}>Enter address</Action>
                  <Action className="min-h-12" variant="ghost" onClick={() => setDiscoveryAttempt((n) => n + 1)}>Scan again</Action>
                </div>
              </>}
              {!!nearby?.length && <ul className="mt-2 grid gap-2">{nearby.map((host) => <li key={host.url}>
                <button type="button" className="pair-host-row" aria-pressed={server === host.url} onClick={() => selectHost(host.url)}>
                  <Server size={18} aria-hidden /><span className="min-w-0"><strong className="block wrap-anywhere">{host.name}</strong>
                    <small className="block text-muted-foreground">Local network · {new URL(host.url).host}</small></span>
                </button>
              </li>)}</ul>}
            </section>}
            <details ref={advanced} className="pair-advanced">
              <summary className="pair-disclosure">Advanced connection settings <ChevronDown size={16} aria-hidden /></summary>
              <div className="grid gap-2">
                <label className="flex min-h-12 items-center gap-2 text-sm">
                  <input type="checkbox" checked={privateMode} disabled={privateInvitation} onChange={(event) => setPrivateMode(event.target.checked)} />
                  Use Private pairing
                </label>
                <Field label="Host address" icon={Server}>
                  <input ref={hostAddress} value={server} onChange={(event) => { setServer(event.target.value);setInvitation(undefined);setOfferApp(false);setPrivateInvitation(false); }} placeholder={serverLabel()}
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
  </div>;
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
