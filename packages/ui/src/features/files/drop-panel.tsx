"use client";

import { useShallow } from "zustand/react/shallow";
import { Capacitor } from "@capacitor/core";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Camera, Clipboard, File, Files, Folder, Image, Send, UploadCloud, X } from "lucide-react";
import { toast } from "sonner";
import { Action } from "@/components/ns/action";
import { chooseNativeFiles, chooseNativeFolder, listenForSharedFiles, releaseStagedFile, reopenNativeFiles } from "./native-files";
import { droppedFiles, selectedFiles } from "./selection";
import { formatBytes, useNearShare } from "../nearshare/store";
import { useTransportContext } from "../nearshare/transport-provider";
import type { StagedFile } from "../nearshare/upload";
import { loadHistory, useHistory, type HistoryEntry } from "../history/history";
import { safePath } from "@nearshare/shared/paths";

export function SendScreen({ active, onShare, resend, onResendHandled }: {
  active: boolean; onShare: () => void; resend?: HistoryEntry; onResendHandled: () => void;
}) {
  const { host } = useTransportContext();
  const { devices, live, status, bridge, transfers } = useNearShare(useShallow((s) => ({
    devices: s.devices, live: s.live, status: s.status, bridge: s.bridge, transfers: s.transfers,
  })));
  const [staged, setStaged] = useState<StagedFile[]>([]);
  const [sending, setSending] = useState(false);
  const sendingNow = useRef(false);
  const [dragging, setDragging] = useState(false);
  const [target, setTarget] = useState(host ? "" : "host");
  const [recoveryId, setRecoveryId] = useState("");
  const [repeatEntry, setRepeatEntry] = useState<HistoryEntry>();
  const [reopening, setReopening] = useState(false);
  const [pasted, setPasted] = useState("");
  const [capabilities, setCapabilities] = useState({ touch: false, folder: false });
  const files = useRef<HTMLInputElement>(null);
  const photos = useRef<HTMLInputElement>(null);
  const folder = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const recipient = useRef<HTMLDialogElement>(null);
  const paste = useRef<HTMLDialogElement>(null);
  const reopenRequest = useRef(0);
  useEffect(() => {
    if (!resend || sendingNow.current) return;
    setRepeatEntry(resend);
    setRecoveryId(resend.status !== "Completed" && resend.resumable ? resend.id : "");
    setTarget(resend.targetId ?? (host ? "" : "host"));
    onResendHandled();
    const request = ++reopenRequest.current;
    if (!resend.sources?.length || !Capacitor.isPluginAvailable("NearShareFiles")) return;
    setReopening(true);
    void reopenNativeFiles(resend.sources).then((entries) => {
      if (request === reopenRequest.current) {
        setStaged((current) => {
          current.forEach(releaseStagedFile);
          return entries;
        });
      } else entries.forEach(releaseStagedFile);
    }, () => {
      if (request === reopenRequest.current) toast.error("The original file is no longer available. Select it again.");
    }).finally(() => { if (request === reopenRequest.current) setReopening(false); });
  }, [host, onResendHandled, resend]);

  useEffect(() => {
    const pointer = matchMedia("(pointer: coarse)");
    const update = () => {
      const touch = Capacitor.isNativePlatform() || pointer.matches || !("ondrop" in document.documentElement);
      setCapabilities({ touch, folder: Capacitor.isPluginAvailable("NearShareFiles") || (!touch && "webkitdirectory" in document.createElement("input")) });
    };
    update();
    pointer.addEventListener("change", update);
    let disposed = false;
    let remove: (() => void) | undefined;
    void listenForSharedFiles((entries) => {
      if (disposed) return;
      setStaged((current) => [...entries, ...current]);
      onShare();
    }, (message) => toast.error(message)).then((cleanup) => {
      if (disposed) cleanup?.();
      else remove = cleanup;
    }, () => toast.error("Could not open the system share receiver."));
    return () => { disposed = true; remove?.(); pointer.removeEventListener("change", update); };
  }, [onShare]);

  useEffect(() => {
    if (!active || capabilities.touch) return;
    const over = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      setDragging(true);
    };
    const leave = (event: DragEvent) => { if (!event.relatedTarget) setDragging(false); };
    const drop = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      setDragging(false);
      void droppedFiles(event.dataTransfer).then((entries) => setStaged((current) => [...current, ...entries]),
        () => toast.error("Could not read the dropped folder."));
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
      setDragging(false);
    };
  }, [active, capabilities.touch]);

  const transferActive = sending || transfers.some((item) => item.state === "active");
  useEffect(() => {
    if (!transferActive || !navigator.wakeLock) return;
    let done = false;
    let lock: WakeLockSentinel | undefined;
    let requesting = false;
    const acquire = async () => {
      if (document.visibilityState !== "visible" || requesting || (lock && !lock.released)) return;
      requesting = true;
      try {
        const next = await navigator.wakeLock.request("screen");
        if (done) await next.release();
        else lock = next;
      } catch { /* Some devices or browsers disable wake locks. */ }
      finally { requesting = false; }
    };
    void acquire();
    document.addEventListener("visibilitychange", acquire);
    return () => { done = true; document.removeEventListener("visibilitychange", acquire); void lock?.release().catch(() => {}); };
  }, [transferActive]);

  const stage = (entries: StagedFile[]) => setStaged((current) => [...current, ...entries]);
  const pick = (input: HTMLInputElement) => { stage(selectedFiles(input.files ?? [])); input.value = ""; };
  const totalBytes = staged.reduce((size, entry) => size + entry.file.size, 0);
  const online = devices.filter(({ status }) => status === "online");
  const validTarget = target === "host" ? !host : online.some(({ id }) => id === target);
  const targetName = target === "host" ? "Host inbox" : online.find(({ id }) => id === target)?.name ?? "Choose recipient";
  const count = staged.length;
  const byPath = new Map(staged.map((entry) => [safePath(entry.relativePath || entry.file.name), entry]));
  const ordered = repeatEntry ? repeatEntry.files.map((file) => {
    const entry = byPath.get(file.relativePath);
    return entry?.file.size === file.bytes ? entry : undefined;
  }) : staged;
  const matching = count === ordered.length && ordered.every((entry): entry is StagedFile => Boolean(entry));
  const send = async () => {
    if (!count || !matching || reopening || !live || status !== "connected" || !bridge || sendingNow.current || !validTarget) return;
    sendingNow.current = true;
    setSending(true);
    try {
      if (await bridge.upload(ordered as StagedFile[], target === "host" ? undefined : target, recoveryId.trim() || undefined,
        repeatEntry?.status === "Completed" ? undefined : repeatEntry?.id)) {
        staged.forEach(releaseStagedFile);
        setStaged((current) => current.filter((entry) => !staged.includes(entry)));
        setRecoveryId("");
        setRepeatEntry(undefined);
      }
    } finally {
      sendingNow.current = false;
      setSending(false);
    }
  };
  const addText = () => {
    if (!pasted.trim()) return;
    const file = new globalThis.File([pasted], "clipboard.txt", { type: "text/plain" });
    stage([{ file, relativePath: file.name }]);
    setPasted("");
    paste.current?.close();
  };

  const nativePicker = Capacitor.isPluginAvailable("NearShareFiles");
  const choose = (picker: (remember: boolean) => Promise<void>) => void loadHistory().then(() =>
    picker(useHistory.getState().state === "ready" && useHistory.getState().preferences.enabled),
  ).catch(() => toast.error("Could not read the selection."));
  const choices = [
    { label: "Files", icon: Files, select: () => nativePicker ? choose(chooseNativeFiles) : files.current?.click() },
    { label: "Photos & videos", icon: Image, select: () => photos.current?.click() },
    ...(capabilities.folder ? [{ label: "Folder", icon: Folder, select: () => nativePicker ? choose(chooseNativeFolder) : folder.current?.click() }] : []),
    ...(capabilities.touch ? [{ label: "Camera", icon: Camera, select: () => camera.current?.click() }] : []),
    { label: "Paste text", icon: Clipboard, select: () => paste.current?.showModal() },
  ];

  return <section className="space-y-4" aria-labelledby="send-title">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <div>
        <h2 id="send-title" className="text-2xl font-semibold sm:text-3xl">Choose what to send</h2>
        <p className="mt-1 text-sm text-muted-foreground">Files transfer directly over your local network.</p>
      </div>
    </header>
    {repeatEntry && <div className="surface-panel flex flex-wrap items-center justify-between gap-2 rounded-xl p-3">
      <p className="text-sm">{reopening ? "Opening your original files…" : !count
        ? "Select the original files or folder to continue."
        : matching ? "The selected files match this history entry." : "These files do not match the history entry. Select the original files and folder paths."}</p>
      <Action className="min-h-12" disabled={sending} onClick={() => {
        reopenRequest.current++;
        setReopening(false); setRepeatEntry(undefined); setRecoveryId("");
      }}>Cancel {repeatEntry.status === "Completed" ? "resend" : "retry"}</Action>
    </div>}
    <input hidden ref={files} multiple type="file" onChange={(event) => pick(event.currentTarget)} />
    <input hidden ref={photos} multiple type="file" accept="image/*,video/*" onChange={(event) => pick(event.currentTarget)} />
    <input hidden ref={(node) => { folder.current = node; node?.setAttribute("webkitdirectory", ""); }} multiple type="file" onChange={(event) => pick(event.currentTarget)} />
    <input hidden ref={camera} type="file" accept="image/*" capture="environment" onChange={(event) => pick(event.currentTarget)} />
    {!capabilities.touch && <div className="send-drop-zone" data-dragging={dragging}>
      <UploadCloud size={38} aria-hidden />
      <strong>{dragging ? "Release to add files" : "Drop files or folders here"}</strong>
    </div>}
    {dragging && <div className="send-drop-overlay" aria-hidden>Release to add files</div>}
    <div className="send-choices">
      {choices.map(({ label, icon: Icon, select }) => <button key={label} type="button" className="send-tile" onClick={select} disabled={reopening}>
        <span className="send-tile-icon"><Icon size={22} aria-hidden /></span>
        <strong>{label}</strong>
        <ArrowUpRight size={18} aria-hidden className="justify-self-end text-muted-foreground" />
      </button>)}
    </div>
    {count > 0 && <div className="surface-panel rounded-2xl p-3 sm:p-4">
      <p className="text-sm font-semibold">{count} {count === 1 ? "file" : "files"} · {formatBytes(totalBytes)}</p>
      <ul className="mt-2 divide-y divide-border">
        {staged.map((entry, index) => <li key={entry.relativePath + "-" + index} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 py-1">
          <File size={18} aria-hidden className="text-primary" />
          <div className="min-w-0">
            <p className="truncate text-sm font-medium" title={entry.relativePath}>{entry.relativePath}</p>
            <p className="text-xs text-muted-foreground">{formatBytes(entry.file.size)}</p>
          </div>
          <button type="button" className="appearance-trigger" aria-label={"Remove " + entry.file.name} disabled={sending}
            onClick={() => { releaseStagedFile(entry); setStaged((current) => current.filter((_, i) => i !== index)); }}><X size={17} aria-hidden /></button>
        </li>)}
      </ul>
      <details className="mt-2">
        <summary className="flex min-h-12 cursor-pointer items-center text-sm font-medium">Resume from another address</summary>
        <input aria-label="Upload resume ID" value={recoveryId} disabled={sending}
          onChange={(event) => setRecoveryId(event.target.value)} placeholder="Upload resume ID"
          className="min-h-12 w-full rounded-lg bg-surface-sunken px-3 text-base" />
      </details>
    </div>}
    {transfers.some((entry) => entry.state === "active" || entry.state === "failed") && <ul className="space-y-2">
      {transfers.filter((entry) => entry.state === "active" || entry.state === "failed").slice(0, 4).map((entry) =>
        <li key={entry.id} className="surface-panel rounded-xl p-3">
          <p className="truncate text-sm font-semibold">{entry.fileName}</p>
          <span className="ns-mode">{entry.direct ? "Direct" : "Standard"}</span>
          <progress className="transfer-progress mt-2" aria-label={"Progress for " + entry.fileName} max={1} value={entry.progress} />
          <p className="mt-1 text-sm text-muted-foreground">{entry.state === "failed" ? entry.error : entry.progress===1?"Verifying file…":entry.speedMbps + " Mb/s"}{entry.state === "active" && entry.progress<1 && entry.speedMbps > 0 ? " · " + Math.ceil(entry.bytes * (1 - entry.progress) * 8 / (entry.speedMbps * 1_000_000)) + "s left" : ""}</p>
        </li>)}
    </ul>}
    <div className="send-bar" aria-label="Send actions">
      <button type="button" className="recipient-trigger" onClick={() => recipient.current?.showModal()}>
        <span className="text-xs text-muted-foreground">To</span><strong className="truncate">{targetName}</strong>
      </button>
      <Action className="min-h-12 shrink-0" variant="primary" onClick={send}
        disabled={!count || !matching || reopening || status !== "connected" || sending || !validTarget}>
        <Send size={17} aria-hidden /> {sending ? "Sending…" : count ? "Send " + count + (count === 1 ? " file" : " files") : "Send files"}
      </Action>
    </div>
    <dialog ref={recipient} className="appearance-dialog" aria-labelledby="recipient-title">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id="recipient-title" className="text-xl font-semibold">Choose recipient</h2>
        <form method="dialog"><button className="appearance-trigger" aria-label="Close recipient picker"><X size={18} aria-hidden /></button></form>
      </div>
      <div className="grid gap-2">
        {!host && <button type="button" className="accent-option" onClick={() => { setTarget("host"); recipient.current?.close(); }}>Host inbox</button>}
        {online.map((d) => <button key={d.id} type="button" className="accent-option break-words"
          aria-pressed={target === d.id} onClick={() => { setTarget(d.id); recipient.current?.close(); }}>{d.name}</button>)}
        {host && !online.length && <p className="text-sm text-muted-foreground">Waiting for devices to join.</p>}
      </div>
    </dialog>
    <dialog ref={paste} className="appearance-dialog" aria-labelledby="paste-title">
      <h2 id="paste-title" className="text-xl font-semibold">Paste text</h2>
      <label className="mt-3 block text-sm font-semibold" htmlFor="send-pasted-text">Text to send as a file</label>
      <textarea id="send-pasted-text" className="mt-2 min-h-28 w-full resize-y rounded-xl bg-surface-sunken p-3 text-base"
        value={pasted} onChange={(event) => setPasted(event.target.value)} />
      <div className="mt-3 flex justify-end gap-2">
        <form method="dialog"><button className="min-h-12 px-3 text-sm font-medium">Cancel</button></form>
        <Action className="min-h-12" variant="primary" disabled={!pasted.trim()} onClick={addText}>Add text</Action>
      </div>
    </dialog>
  </section>;
}
