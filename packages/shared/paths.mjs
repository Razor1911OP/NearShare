export function safePath(input) {
  const pieces = String(input || "file")
    .replaceAll("\\", "/")
    .split("/")
    .map((part) => part.trim())
    .filter((part) => part && part !== "." && part !== "..")
    .map((part) => part.replace(/[<>:"|?*\u0000-\u001F]/g, "_").slice(0, 200));
  return (pieces.join("/") || "file").slice(0, 2000);
}
