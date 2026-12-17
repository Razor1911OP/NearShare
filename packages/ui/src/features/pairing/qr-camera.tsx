import { useEffect, useRef, useState } from "react";
import { Action } from "@/components/ns/action";
import { readQrFrame } from "./read-invitation-qr";

export function QrCamera({
  onRead,
  onClose,
}: {
  onRead: (text: string) => void;
  onClose: () => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [status, setStatus] = useState("Waiting for camera access…");

  useEffect(() => {
    const element = video.current;
    if (!element) return;
    let stream: MediaStream | undefined;
    let timer: number | undefined;
    let stopped = false;
    const stop = () => {
      stopped = true;
      window.clearTimeout(timer);
      stream?.getTracks().forEach((track) => track.stop());
      element.srcObject = null;
    };
    const stopInBackground = () => {
      if (!stopped && stream && document.hidden) {
        stop();
        setStatus("Camera paused. Close the preview and reopen it to scan.");
      }
    };
    document.addEventListener("visibilitychange", stopInBackground);
    async function scan(element: HTMLVideoElement) {
      if (stopped) return;
      if (element.videoWidth && element.videoHeight) {
        const text = await readQrFrame(element, element.videoWidth, element.videoHeight).catch(() => "");
        if (stopped) return;
        if (text) {
          stop();
          onRead(text);
          return;
        }
      }
      timer = window.setTimeout(() => void scan(element), 250);
    }
    void navigator.mediaDevices.getUserMedia({
      video: { facingMode: { ideal: "environment" }, width: { ideal: 960 } },
      audio: false,
    }).then(async (capture) => {
      if (stopped) {
        capture.getTracks().forEach((track) => track.stop());
        return;
      }
      stream = capture;
      stopInBackground();
      if (stopped) return;
      element.srcObject = stream;
      await element.play();
      if (stopped) return;
      setStatus("Hold the NearShare QR code in view.");
      void scan(element);
    }).catch((error: unknown) => {
      if (stopped) return;
      stop();
      setStatus(error instanceof DOMException && error.name === "NotAllowedError"
        ? "Camera access was denied. Choose a QR image or enter the code."
        : "The camera is unavailable. Choose a QR image or enter the code.");
    });
    return () => {
      document.removeEventListener("visibilitychange", stopInBackground);
      stop();
    };
  }, [onRead]);

  return (
    <div className="mt-3 space-y-2 rounded-2xl bg-surface-sunken p-3">
      <video ref={video} muted playsInline aria-label="QR camera preview" className="max-h-52 w-full rounded-xl object-contain" />
      <p role="status" className="text-sm text-muted-foreground">{status}</p>
      <Action className="min-h-12" onClick={onClose}>Close camera</Action>
    </div>
  );
}
