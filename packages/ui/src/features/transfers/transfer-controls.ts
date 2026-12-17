const uploads = new Map<string, AbortController>();

export function controlUpload(id: string, controller: AbortController) {
  uploads.set(id, controller);
  return () => {
    if (uploads.get(id) === controller) uploads.delete(id);
  };
}

export function canStopUpload(id: string) {
  const controller = uploads.get(id);
  return Boolean(controller && !controller.signal.aborted);
}

export function stopUpload(id: string, reason: "pause" | "cancel") {
  uploads.get(id)?.abort(reason);
}
