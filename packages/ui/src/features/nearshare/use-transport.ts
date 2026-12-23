import { authorizedFetch, checkClientSession, clientSession, openClientSocket, restoreClientSession, saveClientSession, type ClientSession } from "./client-session";
import type { PairResult } from "@nearshare/shared/private-join";
import { socketReplacedCode, socketReplacedReason } from "@nearshare/shared/socket";
import { controlUpload, stopUpload } from "../transfers/transfer-controls";
import { canDirect, receiveDirect, showProgress } from "../transfers/direct";
import { Capacitor } from "@capacitor/core";
import { newId } from './identity';
import { nativeTransfer, prepareNativeConnection } from "./native-network";
import { useCallback, useEffect, useRef } from "react";
import { toast } from "sonner";
import { useNearShare } from "./store";
import { apiUrl, getServerBase, normalizeBase, serverLabel, setServerBase, wsUrl } from "./server-url";
import {
  makeDeviceIdentity,
  persistDeviceName,
  type HostMessage,
  type HostUpload,
} from "./protocol";
import { uploadFiles, type StagedFile } from "@nearshare/shared/upload";
import type { Note } from "./types";
import { clearHistoryOnLeave, historyFromUploads, saveHistory, type HistoryEntry } from "../history/history";
import { safePath } from "@nearshare/shared/paths";
import { hostBaseFor } from "./native-host";
import type { HostTransferProgress } from "@nearshare/shared/protocol";

/**
 * Live connection to a NearShare host: pairing, signalling socket,
 * clipboard sync and resumable uploads.
 */
export type HostIdentity = { token: string; id: string; base?: string };
const unconfirmedPrivateSession = "The host could not confirm this Private session. Enter a fresh pairing code to reconnect.";

export function hostFetch(token: string, path: string, init: RequestInit = {}) {
  const origin = hostBaseFor(token) || window.location.origin;
  const url = new URL(path, origin);
  if (url.origin !== origin) throw new Error("The host identity can only be used locally.");
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${token}`);
  return fetch(url, { ...init, headers, redirect: "error", cache: "no-store" });
}

export function useTransport(host?: HostIdentity, restoreClient = true) {
  const hostToken = host?.token;
  const hostId = host?.id;
  const socketRef = useRef<WebSocket | null>(null);
  const socketCodec = useRef<ReturnType<typeof openClientSocket>["codec"]>(null);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pingRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const latestTransfers = useRef<HostTransferProgress[]>([]);
  const frame = useRef(0);
  const manualClose = useRef(false);
  const cancelReconnect = useCallback(() => {
    if (retryRef.current !== null) clearTimeout(retryRef.current);
    retryRef.current = null;
  }, []);
  const connectionBase = useCallback(() => hostToken ? hostBaseFor(hostToken) : getServerBase(), [hostToken]);
  const request = useCallback((path: string, init?: RequestInit) => {
    return hostToken ? hostFetch(hostToken, path, init) : authorizedFetch(getServerBase(), path, init);
  }, [hostToken]);

  const rememberUploads = useCallback((uploads: HostUpload[]) => {
    const store = useNearShare.getState();
    return saveHistory(historyFromUploads(uploads, {
      selfId: store.selfId, host: store.hostName, hostBase: hostToken ? "" : connectionBase() || location.origin,
      localHost: Boolean(hostToken), devices: store.devices,
    }));
  }, [connectionBase, hostToken]);

  const send = useCallback((msg: Record<string, unknown>) => {
    const s = socketRef.current;
    if (!s || s.readyState !== WebSocket.OPEN) return false;
    s.send(socketCodec.current ? socketCodec.current.encode(msg) : JSON.stringify(msg));
    return true;
  }, []);

  const hydrate = useCallback(async () => {
    const store = useNearShare.getState();
    const currentSocket = socketRef.current;
    try {
      const [history, clip] = await Promise.all([
        request(apiUrl("/api/history", connectionBase())).then((r) => r.json()),
        request(apiUrl("/api/clipboard/latest", connectionBase())).then((r) => r.json()),
      ]);
      if (currentSocket !== socketRef.current) return;
      const uploads = (history?.uploads ?? []) as HostUpload[];
      void rememberUploads(uploads);
      useNearShare.setState({uploads});
      uploads
        .slice(0, 25)
        .reverse()
        .forEach((u) => store.applyUpload(u));
      if (clip?.item) store.applyClip(clip.item);
    } catch {
      /* host may not expose history */
    }
  }, [connectionBase, rememberUploads, request]);

  const openSocket = useCallback((session: ClientSession) => {
    manualClose.current = false;
    cancelReconnect();
    const previous = socketRef.current;
    socketRef.current = null;
    previous?.close();
    const url = wsUrl("/events", session.base);
    useNearShare.getState().setStatus("connecting");
    const { socket, codec } = hostToken
      ? { socket: new WebSocket(url, ["nearshare.host.v1", hostToken]), codec: null }
      : openClientSocket(url, session);
    socketRef.current = socket;
    socketCodec.current = codec;
    socket.onmessage = (event) => {
      if (socketRef.current !== socket) return;
      try {
        const message = codec ? codec.decode(new Uint8Array(event.data)) : JSON.parse(String(event.data));
        handleMessage(message as HostMessage);
      } catch {
        if (codec) socket.close(1008, "Invalid Private message");
      }
    };

    socket.onclose = (event) => {
      if (socketRef.current !== socket) return;
      socketRef.current = null;
      const s = useNearShare.getState();
      if (manualClose.current) return;
      latestTransfers.current = s.liveTransfers.map((item) => ({ ...item, state: "waiting", speed: 0, instantaneous: 0, eta: null }));
      useNearShare.setState({ liveTransfers: latestTransfers.current });
      if (event.code === socketReplacedCode || (event.code === 1008 && event.reason === socketReplacedReason)) {
        s.goOffline();
        s.setStatus("denied", "This session is open in another NearShare window. Reload to use it here.");
        return;
      }
      if (event.code === 1008 && !hostToken) {
        s.goOffline();
        s.setStatus("denied", "This client session expired or was revoked.");
        void saveClientSession(null);
        return;
      }
      s.setStatus("connecting", "Reconnecting…");
      const retry = setTimeout(async () => {
        if (retryRef.current !== retry) return;
        try {
          if (!hostToken) {
            const status = await checkClientSession(session.base, apiUrl("/api/client/session", session.base));
            if (retryRef.current !== retry) return;
            if (!status || status.status === 401 || status.status === 403) {
              cancelReconnect();
              if (status) void saveClientSession(null);
              s.goOffline();
              s.setStatus("denied", status ? "This client session expired or was revoked." : unconfirmedPrivateSession);
              return;
            }
          }
        } catch {}
        if (retryRef.current === retry) openSocket(session);
      }, 1800);
      retryRef.current = retry;
    };

    socket.onerror = () => {
      if (socketRef.current !== socket) return;
      useNearShare.getState().setStatus("connecting", "Link unstable…");
    };
  }, [cancelReconnect, hostToken]);

  const handleMessage = useCallback(
    (msg: HostMessage) => {
      const store = useNearShare.getState();
      switch (msg.type) {
        case "hello": {
          store.setIdentity({
            selfId: msg.self?.id ?? store.selfId,
            selfName: msg.self?.name ?? store.selfName,
            hostId: msg.host?.id,
            hostName: msg.host?.name ?? "NearShare host",
            serverLabel: serverLabel(connectionBase()),
          });
          store.setStatus("connected");
          if (msg.devices) useNearShare.getState().applyDevices(msg.devices);
          if(canDirect()) send({type:"direct-ready", version:1});
          void hydrate();
          break;
        }
        case "direct-offer":
          if(!hostToken && msg.uploadId)void receiveDirect(msg.uploadId,connectionBase());
          break;
        case "direct-saved":
          toast.success("Recipient saved and verified the transfer");
          break;
        case "direct-progress":
          if(hostToken)showProgress(msg);
          break;
        case "transfer-progress":
          latestTransfers.current = msg.transfers ?? [];
          for (const remote of latestTransfers.current) if (remote.senderId === store.selfId && (remote.state === "paused" || remote.state === "cancelled")) {
            const local = store.transfers.find((item) => item.uploadId === remote.id && item.state === "active");
            if (local) stopUpload(local.id, remote.state === "paused" ? "pause" : "cancel");
          }
          if (!frame.current) frame.current = requestAnimationFrame(() => {
            frame.current = 0;
            useNearShare.setState({ liveTransfers: latestTransfers.current });
          });
          break;
        case "devices":
        case "device-paired":
        case "device-online":
        case "device-offline":
          if (msg.devices) store.applyDevices(msg.devices);
          if (msg.type === "device-online" && msg.device) toast(`${msg.device.name} is online`);
          break;
        case "cross-drag-start": {
          if (msg.sessionId && msg.sender) {
            const id = msg.sessionId;
            useNearShare.setState({ remoteDrag: { id, name: msg.sender.name, x: 0.5, y: 0.5 } });
            setTimeout(() => {
              if (useNearShare.getState().remoteDrag?.id === id) useNearShare.setState({ remoteDrag: null });
            }, 15000);
          }
          break;
        }
        case "cross-drag-move": {
          const current = store.remoteDrag;
          if (current && current.id === msg.sessionId) {
            useNearShare.setState({ remoteDrag: { ...current, x: msg.x ?? current.x, y: msg.y ?? current.y } });
          }
          break;
        }
        case "cross-drag-drop":
        case "cross-drag-cancel":
          if (store.remoteDrag?.id === msg.sessionId) useNearShare.setState({ remoteDrag: null });
          break;
        case "files-received":
          if (msg.upload) {
            store.applyUpload(msg.upload);
            void rememberUploads([msg.upload]);
            if (msg.upload.senderId !== store.selfId) {
              const sender=msg.upload.senderRole==="host"?store.hostName:msg.upload.senderName;
              if(!msg.upload.direct||hostToken||!canDirect())toast.success(sender+" sent "+msg.upload.fileCount+(msg.upload.fileCount===1?" file":" files"));
            }
          }
          break;
        case "clipboard-update":
          if (msg.item) {
            store.applyClip(msg.item);
            toast(`Clipboard from ${msg.item.senderName ?? "a device"}`);
          }
          break;
        case "new-note": {
          if (!msg.sender) break;
          const note: Note = {
            id: msg.noteId ?? newId(),
            deviceId: msg.targetId === "" ? "host" : msg.sender.id,
            author: msg.sender.name,
            body: msg.text ?? "",
            at: new Date(msg.at ?? Date.now()).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            }),
            mine: false,
          };
          store.addNote(note);
          if (msg.noteId) send({ type: "note-read", noteId: msg.noteId, senderId: msg.sender.id });
          break;
        }
        case "note-status":
          if (msg.noteId && (msg.status === "delivered" || msg.status === "read")) {
            store.setNoteStatus(msg.noteId, msg.status);
          }
          break;
        case "transfer-offer":
          if (msg.sender) toast(msg.fileCount === 0 ? `${msg.sender.name} pinged you` : `${msg.sender.name} wants to send ${msg.fileCount ?? 0} file(s)`);
          break;
        case "pairing-denied":
          store.setStatus("denied", msg.error ?? "Pairing denied.");
          break;
        case "error":
          if (msg.error) toast.error(msg.error);
          break;
        default:
          break;
      }
    },
    [connectionBase, hostToken, hydrate, rememberUploads, send],
  );

  const upload = useCallback(
    async (staged: StagedFile[], targetId?: string, recoveryId?: string, historyId?: string) => {
      const store = useNearShare.getState();
      const localId = newId();
      const controller = new AbortController();
      const removeControls = controlUpload(localId, controller);
      const base = connectionBase();
      const destinationId = !hostToken && targetId === store.hostId ? undefined : targetId;
      const totalBytes = staged.reduce((s, e) => s + e.file.size, 0);
      const label = staged.length === 1 ? staged[0]!.file.name : `${staged.length} files`;
      let record: HistoryEntry = {
        id: historyId ?? localId, direction: "Sent", status: "Queued",
        files: staged.map(({ file, relativePath }) => ({
          originalName: file.name, relativePath: safePath(relativePath || file.name),
          bytes: file.size, mimeType: file.type || "application/octet-stream",
        })),
        bytes: totalBytes, targetId: destinationId, device: store.devices.find(({ id }) => id === destinationId)?.name ?? store.hostName,
        host: store.hostName, hostBase: hostToken ? "" : base || location.origin, localHost: Boolean(hostToken),
        startedAt: Date.now(), mode: !hostToken && clientSession(base)?.sessionKey ? "Private" : "Turbo",
        verified: false, resumable: Boolean(recoveryId),
      };
      if (staged.every(({ sourceUri }) => Boolean(sourceUri))) {
        record.sources = staged.map(({ sourceUri }, index) => ({
          uri: sourceUri!, name: record.files[index]!.originalName,
          relativePath: record.files[index]!.relativePath, bytes: record.files[index]!.bytes,
        }));
      }
      void saveHistory([record]);

      store.upsertTransfer({
        id: localId,
        fileName: label,
        files: record.files,
        fileCount: staged.length,
        phase: "queued",
        bytes: totalBytes,
        progress: 0,
        speedMbps: 0,
        deviceId: destinationId ?? "host",
        direction: "out",
        state: "active",
        encryption: !hostToken && clientSession(base)?.sessionKey ? "Private" :
          window.location.protocol === "https:" && !base.startsWith("http:") ? "TLS" : "LAN",
        verified: false,
      });

      let finishNativeTransfer = () => {};
      let lastProgress: number | undefined;
      try {
        if (totalBytes >= 16 * 1024 * 1024) finishNativeTransfer = await nativeTransfer();
        const result = await uploadFiles({
          apiUrl: (route) => apiUrl(route, base),
          fetcher: (url, init) => hostToken ? hostFetch(hostToken, String(url), init) : authorizedFetch(base, String(url), init),
          staged,
          direct:canDirect(),
          signal: controller.signal,
          onPhase: (phase) => useNearShare.getState().patchTransfer(localId,{phase}),
          senderId: store.selfId,
          senderName: store.selfName,
          ...(destinationId ? { targetId: destinationId } : {}),
          ...(recoveryId ? { recovery: { uploadId: recoveryId } } : {}),
          onSession: (id,direct) => {
            useNearShare.getState().patchTransfer(localId,{direct,phase:"sending",uploadId:id});
            const previous = record.id;
            record = { ...record, id, status: "Sending", resumable: true };
            void saveHistory([record], previous);
          },
          onProgress: ({ progress, bps }) => {
            const now = performance.now();
            if (lastProgress !== undefined && now - lastProgress < 100 && progress < 1) return;
            lastProgress = now;
            useNearShare.getState().patchTransfer(localId, {
              progress,
              speedMbps: Math.round(((bps * 8) / 1_000_000) * 10) / 10,
            });
          },
        });
        const speedMbps = useNearShare.getState().transfers.find(({ id }) => id === localId)?.speedMbps;
        useNearShare.setState((state) => ({
          transfers: state.transfers.filter((transfer) => transfer.id !== localId),
        }));
        useNearShare.getState().applyUpload(result);
        await saveHistory([{
          ...record, id: result.uploadId, status: "Completed", verified: result.verified === true, speedMbps,
          finishedAt: Date.parse(result.receivedAt) || Date.now(),
        }], record.id);
        if (targetId) {
          send({
            type: "super-drag-drop",
            targetId,
            uploadHint: { uploadId: result.uploadId, fileCount: result.fileCount },
          });
        }
        toast.success(result.direct && result.targetRole==="client" ? "Verified at host · "+label : "Sent "+label);
        return true;
      } catch (err) {
        if(controller.signal.aborted){
          const paused = controller.signal.reason === "pause";
          if (record.resumable) void request(apiUrl("/api/upload/session/" + record.id + "/control", base), {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ state: paused ? "paused" : "cancelled" }),
          }).catch(() => {});
          await saveHistory([{ ...record, status: paused?"Paused":"Cancelled", finishedAt: Date.now() }]);
          useNearShare.getState().patchTransfer(localId,{state:paused?"paused":"cancelled",speedMbps:0});
          toast(paused?"Paused. Send the same selection to resume.":"Transfer cancelled");
          return false;
        }
        const message = err instanceof DOMException && err.name === "NotReadableError"
          ? "The file could not be read and may have changed. Select it again to retry."
          : err instanceof Error ? err.message : "Transfer failed";
        const reason = message.replace(/(?:https?:\/\/\S+|[A-Za-z0-9_-]{43,})/g, "[redacted]").slice(0, 500);
        await saveHistory([{ ...record, status: "Failed", error: reason, finishedAt: Date.now() }]);
        useNearShare
          .getState()
          .patchTransfer(localId, { state: "failed", error: message, speedMbps: 0 });
        toast.error(message);
        return false;
      } finally {
        removeControls();
        finishNativeTransfer();
      }
    },
    [connectionBase, hostToken, request, send],
  );

  const syncClipboard = useCallback(async (value: string) => {
    const store = useNearShare.getState();
    const res = await request(apiUrl("/api/clipboard", connectionBase()), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        type: "text",
        content: value,
        senderId: store.selfId,
        senderName: store.selfName,
      }),
    });
    if (!res.ok) throw new Error("Clipboard sync failed");
  }, [connectionBase, request]);

  const activate = useCallback((session: ClientSession, hostName?: string) => {
    const store = useNearShare.getState();
    store.goLive();
    store.setIdentity({
      selfId: session.id,
      selfName: session.name,
      hostName: hostName ?? "NearShare host",
      serverLabel: serverLabel(),
    });
    store.setBridge({ send, upload, syncClipboard });
    openSocket(session);
  }, [openSocket, send, upload, syncClipboard]);

  const connect = useCallback(async ({ code, server, name, privateMode }: {
    code: string; server: string; name: string; privateMode: boolean;
  }) => {
    const store = useNearShare.getState();
    if ((server.trim() || ((Capacitor.isNativePlatform() || window.nearShareDesktop) && !getServerBase())) && !normalizeBase(server)) {
      store.setStatus("denied", "Enter the full LAN address and port shown by the host.");
      return false;
    }
    const base = normalizeBase(server) || getServerBase();
    if (privateMode && !window.isSecureContext && !Capacitor.isNativePlatform()) {
      store.setStatus("denied", "Use the installed NearShare client or an HTTPS-served Join page for Private pairing.");
      return false;
    }
    const identity = makeDeviceIdentity();
    const deviceName = name.trim() || identity.name;
    store.setStatus("connecting");
    try {
      const deviceId = await window.nearShareDesktop?.deviceId() ?? identity.id;
      await prepareNativeConnection(base);
      const post = async (path: string, data: object) => {
        const response = await fetch(apiUrl(path, base), {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data), redirect: "error", signal: AbortSignal.timeout(8000),
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || `Host returned HTTP ${response.status}`);
        return result as PairResult;
      };
      const device = { deviceId, name: deviceName };
      if (!privateMode) {
        const response = await fetch(apiUrl("/api/info", base), {
          cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8000),
        });
        if (!response.ok) throw new Error(`Host returned HTTP ${response.status}`);
        const info = await response.json();
        if (info.privatePairing) throw new Error("This host requires Private pairing. Enable Use Private pairing or scan the host QR.");
      }
      const exchange = privateMode
        ? await (await import("@nearshare/shared/private-join")).startPrivateJoin(post, code, device)
        : null;
      let result = exchange?.result ?? await post("/api/pair", { code, ...device });
      if (result.pending) toast("Waiting for the host to approve your request.");
      while (result.pending && result.expiresAt > Date.now()) {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        result = exchange ? await exchange.claim(result.pending) : await post("/api/pair/claim", { pending: result.pending });
      }
      if (!result.token) throw new Error("The approval request expired.");
      const session = { base, token: result.token, name: deviceName, id: deviceId, expiresAt: result.expiresAt, sessionKey: exchange?.sessionKey };
      cancelReconnect();
      setServerBase(base);
      persistDeviceName(deviceName);
      await saveClientSession(session);
      activate(session, result.host?.deviceName);
      toast.success("Paired with "+(result.host?.deviceName || "NearShare"));
      return true;
    } catch (error) {
      store.setStatus("denied", error instanceof Error ? error.message : "Cannot reach host.");
      return false;
    }
  }, [activate, cancelReconnect]);

  const disconnect = useCallback(() => {
    if (useNearShare.getState().transfers.some((transfer) => transfer.state === "active") &&
        !window.confirm("Leave this session during an active transfer?")) return;
    const base = getServerBase();
    void authorizedFetch(base, apiUrl("/api/client/forget", base), { method: "POST" }).catch(() => {});
    manualClose.current = true;
    cancelReconnect();
    socketRef.current?.close();
    socketRef.current = null;
    void saveClientSession(null);
    void clearHistoryOnLeave();
    setServerBase("");
    useNearShare.getState().goOffline();
  }, [cancelReconnect]);

  // Restore only the token obtained from an explicit join.
  useEffect(() => {
    let active = true;
    void (async () => {
      if (hostToken && hostId) {
        activate({ base: hostBaseFor(hostToken), token: hostToken, id: hostId, name: "This device (Host)", expiresAt: Number.MAX_SAFE_INTEGER });
        return;
      }
      if (!restoreClient) return;
      const session = await restoreClientSession();
      if (!active || !session) return;
      try {
        await prepareNativeConnection(session.base);
        if (!active || clientSession(session.base) !== session) return;
        setServerBase(session.base);
        const response = await checkClientSession(session.base, apiUrl("/api/client/session", session.base));
        if (!active || clientSession(session.base) !== session) return;
        if (!response) {
          useNearShare.getState().setStatus("denied", unconfirmedPrivateSession);
          return;
        }
        if (!response.ok) {
          if (response.status === 401 || response.status === 403) await saveClientSession(null);
          return;
        }
        const result = await response.json();
        if (active && clientSession(session.base) === session) activate(session, result.host?.deviceName);
      } catch { /* open the Join screen after a network failure */ }
    })();
    return () => {
      active = false;
      manualClose.current = true;
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = 0;
      cancelReconnect();
      socketRef.current?.close();
    };
  }, [activate, cancelReconnect, hostId, hostToken, restoreClient]);

  // Latency probe while live.
  useEffect(() => {
    pingRef.current = setInterval(async () => {
      if (!useNearShare.getState().live) return;
      const t0 = performance.now();
      try {
        await fetch(apiUrl("/api/ping", connectionBase()), { cache: "no-store" });
        useNearShare.getState().setLatency(Math.round(performance.now() - t0));
      } catch {
        /* ignore */
      }
    }, 5000);
    return () => {
      if (pingRef.current) clearInterval(pingRef.current);
    };
  }, [connectionBase]);

  const controlTransfer = useCallback(async (id: string, state: "paused" | "cancelled") => {
    const response = await request(apiUrl("/api/upload/session/" + encodeURIComponent(id) + "/control", connectionBase()), {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ state }),
    });
    if (!response.ok) throw Error("Could not change this transfer.");
  }, [connectionBase, request]);
  return { connect, disconnect, controlTransfer };
}

