"use client";

import {
  useState,
  useRef,
  useEffect,
  useMemo,
  useId,
  type PointerEvent as ReactPointer,
} from "react";
import {
  ArrowDownUp,
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronRight,
  File,
  FileArchive,
  FileAudio,
  FileImage,
  FileText,
  FileVideo,
  Folder,
  FolderOpen,
  Grid2X2,
  Inbox,
  List,
  ListTree,
  MoreHorizontal,
  Package,
  Search,
  Send,
  X,
  type LucideIcon,
} from "lucide-react";
import { toast } from "sonner";
import { formatBytes, useNearShare } from "../nearshare/store";
import type { HostUpload, HostUploadFile } from "@nearshare/shared/protocol";
import { Pill, Skeleton } from "../shell/app-frame";
import { inboxAction, nativeInbox } from "./direct";
import { saveTransferFile } from "./save-file";
import { useTransportContext } from "../nearshare/transport-provider";
import { hostFetch } from "../nearshare/use-transport";

const categories: [string, LucideIcon, RegExp][] = [
  ["Images", FileImage, /\.(png|jpe?g|heic|webp|bmp|gif|avif)$/i],
  ["Videos", FileVideo, /\.(mov|mkv|mp4|webm|avi|3gp)$/i],
  ["Audio", FileAudio, /\.(mp3|wav|ogg|aac|m4a|flac)$/i],
  ["Documents", FileText, /\.(txt|pdf|md|xlsx?|docx?|pptx?|csv|rtf|odt)$/i],
  ["APKs", Package, /\.apk$/i],
  ["Archives", FileArchive, /\.(zip|rar|tar|gz|xz|7z)$/i],
  ["Others", File, /.*/],
];
const category = (path: string) => categories.find((c) => c[2].test(path))!;
const columns = ["Name", "Size", "Type", "Sender", "Date"] as const;
type Sort = (typeof columns)[number];
const views = [
  ["Details", ListTree],
  ["List", List],
  ["Grid", Grid2X2],
] as const;
type View = (typeof views)[number][0];
type Row = {
  key: string;
  uploadId: string;
  relativePath: string;
  name: string;
  bytes: number;
  date: number;
  sender: string;
  local: boolean;
  remote?: HostUploadFile;
  folder?: boolean;
};
const rowKey = (id: string, path: string) => id + "/" + path;
type Item = { header: string } | { rows: Row[] };
function dateGroup(time: number) {
  const date = new Date();
  date.setHours(0, 0, 0, 0);
  if (time >= +date) return "Today";
  const monday = (date.getDay() + 6) % 7;
  if (time >= date.setDate(date.getDate() - 1)) return "Yesterday";
  if (time >= date.setDate(date.getDate() + 1 - monday)) return "This week";
  return "Older";
}
function Thumb({ file }: { file: Row }) {
  const [src, setSrc] = useState("");
  const [kind, Icon] = category(file.name);
  useEffect(() => {
    if (!file.local || !nativeInbox() || !(kind === "Images" || kind === "Videos")) return;
    let mounted = true;
    void inboxAction({ op: "thumbnail", uploadId: file.uploadId, relativePath: file.relativePath })
      .then(({ image }) => {
        if (mounted && image) setSrc(image);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [file.local, file.uploadId, file.relativePath, kind]);
  return (
    <span className="ns-thumb">
      {file.folder ? <Folder fill="currentColor" /> : src ? <img alt="" src={src} /> : <Icon />}
    </span>
  );
}
const initial = {
  sort: "Date" as Sort,
  desc: true,
  view: "Details" as View,
  groups: true,
  widths: [280, 103, 108, 148, 150],
};
function readPrefs() {
  try {
    return {
      ...initial,
      ...JSON.parse(localStorage.getItem("ns-inbox-prefs") || "{}"),
    } as typeof initial;
  } catch {
    return initial;
  }
}
export function FileInbox({
  uploads: records,
  refresh,
  onSend,
}: {
  uploads?: HostUpload[];
  refresh?: () => Promise<void>;
  onSend?: () => void;
}) {
  const { host } = useTransportContext();
  const current = useNearShare((s) => s.uploads);
  const self = useNearShare((s) => s.selfId);
  const hostName = useNearShare((s) => s.hostName);
  const uploads = records ?? current;
  const [local, setLocal] = useState<Row[]>([]);
  const [loading, setLoading] = useState(true);
  const [prefs, set] = useState(initial);
  const [configured, configure] = useState(false);
  useEffect(() => {
    if (!configured) return;
    const save = window.setTimeout(
      () =>
        void window.nearShareDesktop
          ?.preferences({ "ns-inbox-prefs": JSON.stringify(prefs) })
          .catch(() => {}),
      200,
    );
    return () => clearTimeout(save);
  }, [configured, prefs]);
  const [mobile, setMobile] = useState(false);
  const [query, search] = useState("");
  const [sender, filter] = useState("");
  const [kind, choose] = useState("");
  const [paths, visit] = useState([""]);
  const [index, go] = useState(0);
  const path = paths[index] ?? "";
  const [keys, select] = useState(new Set<string>());
  const anchor = useRef("");
  const [menu, open] = useState<{ x: number; y: number }>();
  const [action, ask] = useState<"Move" | "Rename" | "Delete" | "Sort & filter">("Sort & filter");
  const [destination, change] = useState("");
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [size, resize] = useState({ width: 860, height: 420 });
  const [top, scroll] = useState(0);
  const touch = useRef({ x: 0, y: 0, long: false, timer: 0 });
  const id = useId();
  const native = nativeInbox();
  const adjust = (next: Partial<typeof prefs>) => {
    const value = { ...prefs, ...next };
    set(value);
    try {
      localStorage.setItem("ns-inbox-prefs", JSON.stringify(value));
    } catch {}
  };
  useEffect(() => {
    const media = matchMedia("(max-width: 767px)");
    const update = () => setMobile(media.matches);
    update();
    media.addEventListener("change", update);
    set(readPrefs());
    configure(true);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    if (!list.current) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width)
        resize({ width: entry.contentRect.width, height: entry.contentRect.height });
    });
    observer.observe(list.current);
    return () => observer.disconnect();
  }, [loading, Boolean(local.length || uploads.length), kind, sender, query, path]);
  async function reload() {
    try {
      if (native && !host) {
        const { files } = await inboxAction({ op: "list" });
        setLocal(
          (files ?? []).map((file) => ({
            ...file,
            key: rowKey(file.uploadId, file.relativePath),
            name: file.relativePath.split("/").at(-1)!,
            sender: "On this device",
            date: +new Date(file.receivedAt),
            local: true,
          })),
        );
      }
    } catch {
      toast.error("Could not read the local inbox.");
    } finally {
      setLoading(false);
    }
  }
  useEffect(() => {
    void reload();
    const update = () => void reload();
    window.addEventListener("nearshare:inbox", update);
    return () => window.removeEventListener("nearshare:inbox", update);
  }, [native, Boolean(host)]);
  const all = useMemo(() => {
    const rows = new Map<string, Row>();
    const senders = new Map<string, string>();
    for (const item of uploads) {
      if (!host && item.senderId === self) continue;
      const source = item.senderRole === "host" && !host ? hostName : item.senderName;
      senders.set(item.uploadId, source);
      for (const file of item.files) {
        const key = rowKey(item.uploadId, file.relativePath);
        rows.set(key, {
          key,
          uploadId: item.uploadId,
          relativePath: file.relativePath,
          name: file.relativePath.split("/").at(-1)!,
          sender: source,
          bytes: file.bytes,
          date: Date.parse(item.receivedAt),
          local: Boolean(host && native),
          remote: file,
        });
      }
    }
    for (const file of local) {
      const previous = rows.get(file.key);
      rows.set(file.key, {
        ...file,
        remote: previous?.remote,
        sender: senders.get(file.uploadId) ?? file.sender,
      });
    }
    return [...rows.values()];
  }, [uploads, local, self, hostName, Boolean(host), native]);
  const senders = useMemo(() => [...new Set(all.map((r) => r.sender))], [all]);
  const rows = useMemo(() => {
    const folders = new Map<string, Row>();
    const files: Row[] = [];
    for (const file of all) {
      if (
        !file.relativePath.startsWith(path) ||
        (sender && file.sender !== sender) ||
        (kind && category(file.name)[0] !== kind) ||
        !file.relativePath.toLowerCase().includes(query.toLowerCase().trim())
      )
        continue;
      const relative = file.relativePath.slice(path.length);
      if (!kind && !query && relative.includes("/")) {
        const name = relative.split("/")[0]!;
        const key = path + name + "/";
        const old = folders.get(key);
        folders.set(key, {
          ...file,
          key,
          folder: true,
          relativePath: key,
          name,
          bytes: (old?.bytes ?? 0) + file.bytes,
          sender: old && old.sender !== file.sender ? "Multiple" : file.sender,
          date: Math.max(old?.date ?? 0, file.date),
        });
      } else files.push(file);
    }
    const value = (r: Row) =>
      prefs.sort === "Date"
        ? r.date
        : prefs.sort === "Size"
          ? r.bytes
          : prefs.sort === "Sender"
            ? r.sender
            : prefs.sort === "Type"
              ? category(r.name)[0]
              : r.name;
    const compare = (a: Row, b: Row) => {
      const x = value(a),
        y = value(b);
      return (
        (prefs.desc ? -1 : 1) *
        (typeof x === "number"
          ? x - Number(y)
          : x.localeCompare(String(y), undefined, { numeric: true }))
      );
    };
    return [...[...folders.values()].sort(compare), ...files.sort(compare)];
  }, [all, path, query, kind, sender, prefs.sort, prefs.desc]);
  const view = mobile && prefs.view === "Details" ? "List" : prefs.view;
  const cols = view === "Grid" ? Math.max(1, Math.floor(size.width / (mobile ? 135 : 175))) : 1;
  const layout = useMemo(() => {
    const groups = new Map<string, Row[]>();
    for (const row of rows) {
      const group = row.folder
        ? "Folders"
        : prefs.groups && prefs.sort === "Date"
          ? dateGroup(row.date)
          : "Files";
      if (!groups.has(group)) groups.set(group, []);
      groups.get(group)!.push(row);
    }
    const items: { item: Item; y: number; h: number }[] = [];
    let y = 0;
    function add(item: Item, h: number) {
      items.push({ item, y, h });
      y += h;
    }
    for (const [header, files] of groups) {
      add({ header }, 36);
      for (let i = 0; i < files.length; i += cols)
        add(
          { rows: files.slice(i, i + cols) },
          view === "Grid" ? 148 : view === "Details" ? 52 : 70,
        );
    }
    return { items, height: y };
  }, [rows, prefs.groups, prefs.sort, view, cols]);
  const selected = rows.filter((row) => !row.folder && keys.has(row.key));
  const navigate = (next: string) => {
    if (next === path) {
      search("");
      choose("");
      filter("");
      return;
    }
    visit([...paths.slice(0, index + 1), next]);
    go(index + 1);
    search("");
    choose("");
  };
  useEffect(() => {
    select(new Set());
    open(undefined);
    list.current?.scrollTo(0, 0);
  }, [path, query, kind, sender, view]);
  useEffect(() => {
    const back = (event: Event) => {
      if (event.defaultPrevented) return;
      if (menu) open(undefined);
      else if (keys.size) select(new Set());
      else if (index) go(index - 1);
      else return;
      event.preventDefault();
    };
    window.addEventListener("nearshare:back", back, true);
    return () => window.removeEventListener("nearshare:back", back, true);
  }, [index, keys, menu]);
  function pick(row: Row, add = false, range = false) {
    if (row.folder) {
      navigate(row.relativePath);
      return;
    }
    const start = rows.findIndex((r) => r.key === anchor.current);
    const end = rows.indexOf(row);
    if (range && start >= 0)
      select(
        new Set(
          rows
            .slice(Math.min(start, end), Math.max(start, end) + 1)
            .filter((r) => !r.folder)
            .map((r) => r.key),
        ),
      );
    else {
      const next = add ? new Set(keys) : new Set<string>();
      if (next.has(row.key)) next.delete(row.key);
      else next.add(row.key);
      select(next);
      anchor.current = row.key;
    }
  }
  function context(row: Row, x: number, y: number) {
    if (row.folder) return navigate(row.relativePath);
    if (!keys.has(row.key)) pick(row);
    open({ x: Math.min(innerWidth - 222, x), y: Math.max(50, Math.min(innerHeight - 366, y)) });
  }
  async function useFile(row: Row, op = "open") {
    if (row.folder) {
      navigate(row.relativePath);
      return;
    }
    open(undefined);
    try {
      if (op === "download" || !row.local) {
        if (row.remote) await saveTransferFile(row.uploadId, row.remote, host?.token);
      } else await inboxAction({ op, uploadId: row.uploadId, relativePath: row.relativePath });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to open file.");
    }
  }
  function promptFor(op: typeof action) {
    open(undefined);
    ask(op);
    change(op === "Rename" ? (selected[0]?.name ?? "") : path);
    dialog.current?.showModal();
  }
  async function apply() {
    setBusy(true);
    try {
      for (const row of selected) {
        if (action === "Rename" && /[\\/]/.test(destination))
          throw Error("Enter a file name without separators.");
        const next =
          action === "Rename"
            ? row.relativePath.slice(0, -row.name.length) + destination
            : (destination.trim() ? destination.trim().replace(/\/+$/, "") + "/" : "") + row.name;
        const input = {
          op: action === "Delete" ? "trash" : "move",
          uploadId: row.uploadId,
          relativePath: row.relativePath,
          next,
        };
        if (host) {
          const result = await hostFetch(host.token, "/api/admin/inbox", {
            method: "POST",
            redirect: "error",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(input),
          });
          if (!result.ok) throw Error((await result.json()).error);
        } else await inboxAction(input);
      }
      dialog.current?.close();
      select(new Set());
      toast.success("Inbox updated");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Unable to change the selection.");
    } finally {
      await reload();
      await refresh?.().catch(() => {});
      setBusy(false);
    }
  }
  function dragColumn(event: ReactPointer, i: number) {
    const start = event.clientX;
    const initial = prefs.widths[i]!;
    function move(e: PointerEvent) {
      adjust({
        widths: prefs.widths.map((v, n) =>
          i === n ? Math.max(82, initial + e.clientX - start) : v,
        ),
      });
    }
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", () => window.removeEventListener("pointermove", move), {
      once: true,
    });
  }
  const template = prefs.widths.map((w, i) => (i ? w + "px" : "minmax(" + w + "px,1fr)")).join(" ");
  const recent = useMemo(
    () =>
      mobile && !query && !path && !kind && !sender
        ? [...all].sort((a, b) => b.date - a.date).slice(0, 6)
        : [],
    [all, mobile, query, path, kind, sender],
  );
  return (
    <section className="surface-panel ns-explorer" aria-label="Inbox">
      <header>
        <h2>
          <Inbox size={23} /> Inbox
        </h2>
        <span className="ns-count">{all.length} files</span>
        <button
          className="ns-sort"
          onClick={() => promptFor("Sort & filter")}
          aria-label="Sort and filter"
        >
          <ArrowDownUp size={17} />
          {prefs.sort}
          {prefs.desc ? " ↓" : " ↑"}
        </button>
        <div className="ns-views">
          {views.map(([label, Icon]) =>
            mobile && label === "Details" ? null : (
              <button
                key={label}
                className="ns-segment"
                aria-label={label + " view"}
                title={label}
                aria-pressed={view === label}
                onClick={() => adjust({ view: label })}
              >
                {view === label && <Pill id={id + "view"} />}
                <Icon size={17} />
              </button>
            ),
          )}
        </div>
      </header>
      <div className="ns-tools">
        <div>
          <button aria-label="Back" disabled={!index} onClick={() => go(index - 1)}>
            <ArrowLeft size={17} />
          </button>
          <button
            aria-label="Forward"
            disabled={index >= paths.length - 1}
            onClick={() => go(index + 1)}
          >
            <ArrowRight size={17} />
          </button>
        </div>
        <nav aria-label="Breadcrumb">
          <button onClick={() => navigate("")}>Inbox</button>
          {path
            .split("/")
            .filter(Boolean)
            .map((part, i, arr) => (
              <button key={i} onClick={() => navigate(arr.slice(0, i + 1).join("/") + "/")}>
                <ChevronRight size={14} />
                {part}
              </button>
            ))}
        </nav>
        <label>
          <Search size={17} />
          <input
            type="search"
            aria-label="Search inbox"
            placeholder="Search this folder"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </label>
      </div>
      <div className="ns-categories" role="group" aria-label="Categories">
        {[["All", FolderOpen], ...categories].map(([title, Icon]) => {
          const name = String(title),
            active = kind === (name === "All" ? "" : name),
            Symbol = Icon as LucideIcon;
          return (
            <button
              key={name}
              className="ns-segment"
              aria-pressed={active}
              onClick={() => choose(name === "All" ? "" : name)}
            >
              {active && <Pill id={id + "category"} />}
              <Symbol size={17} />
              {name}
            </button>
          );
        })}
      </div>
      {recent.length > 0 && (
        <>
          <h3>Recent files</h3>
          <div className="ns-recent">
            {recent.map((r) => (
              <button key={r.key} onClick={() => void useFile(r)}>
                <Thumb file={r} />
                <span>{r.name}</span>
              </button>
            ))}
          </div>
        </>
      )}
      {(selected.length > 0 || sender) && (
        <div className="ns-selection">
          {sender && (
            <button onClick={() => filter("")}>
              {sender} <X size={15} />
            </button>
          )}
          {selected.length > 0 && (
            <>
              <button onClick={() => select(new Set())}>
                <X size={15} />
                {selected.length} selected
              </button>
              <button
                onClick={() => select(new Set(rows.filter((r) => !r.folder).map((r) => r.key)))}
              >
                Select all
              </button>
              <button onClick={(e) => context(selected[0]!, e.clientX, e.clientY)}>
                Actions <MoreHorizontal size={16} />
              </button>
            </>
          )}
        </div>
      )}
      {loading ? (
        <Skeleton />
      ) : !rows.length ? (
        <div className="ns-empty">
          <FolderOpen size={36} />
          <strong>{all.length ? "No matching files" : "Your inbox is empty"}</strong>
          <p>
            {all.length
              ? "Try another filter or folder."
              : "Files shared with you will appear here."}
          </p>
        </div>
      ) : (
        <div
          ref={list}
          className="ns-scroll"
          tabIndex={0}
          aria-label="Inbox files"
          onScroll={(e) => scroll(e.currentTarget.scrollTop)}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && e.key === "a") {
              e.preventDefault();
              select(new Set(rows.filter((r) => !r.folder).map((r) => r.key)));
            }
            if (e.key === "Escape") {
              open(undefined);
              select(new Set());
            }
            if (e.key === "F2" && selected.length === 1 && selected[0]!.local) promptFor("Rename");
            if (e.key === "Delete" && selected.length && selected.every((r) => r.local))
              promptFor("Delete");
            if (["ArrowUp", "ArrowDown"].includes(e.key)) {
              e.preventDefault();
              const pos = rows.findIndex((r) => r.key === anchor.current);
              const n = Math.max(
                0,
                Math.min(rows.length - 1, pos + (e.key === "ArrowUp" ? -cols : cols)),
              );
              const row = rows[n]!;
              if (!row.folder) pick(row, e.ctrlKey, e.shiftKey);
              else {
                select(new Set([row.key]));
                anchor.current = row.key;
              }
              const block = layout.items.find((b) => "rows" in b.item && b.item.rows.includes(row));
              if (block) list.current?.scrollTo({ top: Math.max(0, block.y - 100) });
            }
            if (e.key === "Enter" && e.target === list.current) {
              const row = rows.find((r) => keys.has(r.key));
              if (row) void useFile(row);
            }
          }}
        >
          <div style={{ minWidth: view === "Details" ? prefs.widths.reduce((a, b) => a + b) : 0 }}>
            {view === "Details" && (
              <div className="ns-columns" style={{ gridTemplateColumns: template }}>
                {columns.map((name, i) => (
                  <div key={name}>
                    <button
                      onClick={() =>
                        adjust({ sort: name, desc: prefs.sort === name ? !prefs.desc : false })
                      }
                    >
                      {name}
                      {prefs.sort === name ? (prefs.desc ? " ↓" : " ↑") : ""}
                    </button>
                    <span onPointerDown={(e) => dragColumn(e, i)} />
                  </div>
                ))}
              </div>
            )}
            <div style={{ height: layout.height, position: "relative" }}>
              {layout.items
                .filter((b) => b.y + b.h >= top - 240 && b.y < top + size.height + 240)
                .map(({ item, y, h }) => (
                  <div
                    className="ns-line"
                    style={{
                      top: y,
                      height: h,
                      gridTemplateColumns: "repeat(" + cols + ",minmax(0,1fr))",
                    }}
                    key={"header" in item ? item.header : item.rows[0]!.key}
                  >
                    {"header" in item ? (
                      <h3>{item.header}</h3>
                    ) : (
                      item.rows.map((row) => (
                        <div
                          key={row.key}
                          className={"ns-file ns-" + view}
                          data-picked={keys.has(row.key)}
                          style={{ gridTemplateColumns: view === "Details" ? template : undefined }}
                          onContextMenu={(e) => {
                            e.preventDefault();
                            if (!touch.current.long) context(row, e.clientX, e.clientY);
                          }}
                          onTouchStart={(e) => {
                            const p = e.touches[0]!;
                            touch.current = {
                              x: p.clientX,
                              y: p.clientY,
                              long: false,
                              timer: window.setTimeout(() => {
                                if (!row.folder) {
                                  touch.current.long = true;
                                  pick(row, true);
                                }
                              }, 480),
                            };
                          }}
                          onTouchMove={(e) => {
                            const p = e.touches[0]!;
                            if (
                              Math.abs(p.clientX - touch.current.x) +
                                Math.abs(p.clientY - touch.current.y) >
                              10
                            )
                              clearTimeout(touch.current.timer);
                          }}
                          onTouchCancel={() => clearTimeout(touch.current.timer)}
                          onTouchEnd={(e) => {
                            clearTimeout(touch.current.timer);
                            const p = e.changedTouches[0]!;
                            if (
                              mobile &&
                              Math.abs(p.clientY - touch.current.y) < 30 &&
                              Math.abs(p.clientX - touch.current.x) > 88
                            )
                              go(
                                Math.max(
                                  0,
                                  Math.min(
                                    paths.length - 1,
                                    index + (p.clientX > touch.current.x ? -1 : 1),
                                  ),
                                ),
                              );
                          }}
                          onDoubleClick={() => {
                            if (!mobile && !row.folder) void useFile(row);
                          }}
                          onClick={(e) => {
                            if (touch.current.long) {
                              touch.current.long = false;
                              return;
                            }
                            if (row.folder || (mobile && !keys.size) || e.detail === 0)
                              void useFile(row);
                            else pick(row, mobile || e.ctrlKey || e.metaKey, e.shiftKey);
                          }}
                        >
                          <button
                            className="ns-name"
                            title={row.relativePath}
                            aria-pressed={keys.has(row.key)}
                          >
                            {keys.has(row.key) ? (
                              <span className="ns-thumb">
                                <Check size={19} />
                              </span>
                            ) : (
                              <Thumb file={row} />
                            )}
                            <span>
                              {row.name}
                              {view !== "Details" && (
                                <small>
                                  {formatBytes(row.bytes)} · {row.sender}
                                </small>
                              )}
                            </span>
                          </button>
                          {view === "Details" && (
                            <>
                              <span>{formatBytes(row.bytes)}</span>
                              <span>{row.folder ? "Folder" : category(row.name)[0]}</span>
                              <span>{row.sender}</span>
                              <span>{new Date(row.date).toLocaleDateString()}</span>
                            </>
                          )}
                          {!row.folder && (
                            <button
                              aria-label={"Actions for " + row.name}
                              className="ns-more"
                              onClick={(e) => {
                                e.stopPropagation();
                                context(row, e.clientX, e.clientY);
                              }}
                            >
                              <MoreHorizontal size={17} />
                            </button>
                          )}
                        </div>
                      ))
                    )}
                  </div>
                ))}
            </div>
          </div>
        </div>
      )}
      {mobile && onSend && (
        <button aria-label="Send files" className="ns-fab" onClick={onSend}>
          <Send size={21} />
        </button>
      )}
      {menu && selected[0] && (
        <div
          className="ns-shade"
          onClick={() => open(undefined)}
          onKeyDown={(e) => {
            if (e.key === "Escape") open(undefined);
          }}
        >
          <div className="ns-pop ns-menu" style={{ left: menu.x, top: menu.y }}>
            <button autoFocus>
              Close <X size={16} />
            </button>
            {selected.length === 1 && (
              <>
                {selected[0].local && (
                  <button onClick={() => void useFile(selected[0]!)}>
                    {window.nearShareDesktop ? "Open file" : "Open with…"}
                  </button>
                )}
                {selected[0].remote && (
                  <button onClick={() => void useFile(selected[0]!, "download")}>
                    Save a copy
                  </button>
                )}
                {window.nearShareDesktop && selected[0].local && (
                  <button onClick={() => void useFile(selected[0]!, "reveal")}>
                    Show in Explorer
                  </button>
                )}
                {selected[0].local && <button onClick={() => promptFor("Rename")}>Rename</button>}
                {useNearShare.getState().liveTransfers.some((row) => row.state !== "cancelled" && row.state !== "abandoned") &&
                  <button onClick={() => {
                    const summary = document.getElementById("live-transfer-summary");
                    summary?.focus({ preventScroll: true });
                    summary?.scrollIntoView({ block: "start" });
                  }}>View live transfer</button>}
              </>
            )}
            {selected.every((r) => r.local) && (
              <>
                <button onClick={() => promptFor("Move")}>Move to folder</button>
                <button className="text-destructive" onClick={() => promptFor("Delete")}>
                  Delete
                </button>
              </>
            )}
            {selected.length > 1 && selected.every((r) => r.remote) && (
              <button
                onClick={async () => {
                  for (const r of selected) await useFile(r, "download");
                }}
              >
                Save copies
              </button>
            )}
          </div>
        </div>
      )}
      <dialog ref={dialog} className="appearance-dialog ns-dialog" aria-label={action}>
        <header>
          <h2>{action}</h2>
          <button aria-label="Close" onClick={() => dialog.current?.close()}>
            <X size={18} />
          </button>
        </header>
        {action === "Sort & filter" ? (
          <>
            <label>
              Sort by
              <select value={prefs.sort} onChange={(e) => adjust({ sort: e.target.value as Sort })}>
                {columns.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label>
              Sender
              <select value={sender} onChange={(e) => filter(e.target.value)}>
                <option value="">All devices</option>
                {senders.map((name) => (
                  <option key={name}>{name}</option>
                ))}
              </select>
            </label>
            <label>
              Descending
              <input
                type="checkbox"
                checked={prefs.desc}
                onChange={(e) => adjust({ desc: e.target.checked })}
              />
            </label>
            <label>
              Group by date
              <input
                type="checkbox"
                checked={prefs.groups}
                onChange={(e) =>
                  adjust({
                    groups: e.target.checked,
                    ...(e.target.checked ? { sort: "Date" as Sort } : {}),
                  })
                }
              />
            </label>
            <button className="ns-confirm" onClick={() => dialog.current?.close()}>
              Done
            </button>
          </>
        ) : (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void apply();
            }}
          >
            <p>{selected.length === 1 ? selected[0]!.relativePath : selected.length + " files"}</p>
            {action === "Delete" ? (
              <p>
                {host
                  ? "Move to the host’s .nearshare-trash folder?"
                  : window.nearShareDesktop
                    ? "Move local copies to the Recycle Bin?"
                    : "Permanently delete the selected local copies?"}
              </p>
            ) : (
              <label>
                {action === "Move" ? "Folder in each transfer (blank for root)" : "New file name"}
                <input
                  required={action === "Rename"}
                  value={destination}
                  onChange={(e) => change(e.target.value)}
                />
              </label>
            )}
            <button className="ns-confirm" disabled={busy || !selected.length}>
              {busy ? "Working…" : action}
            </button>
          </form>
        )}
      </dialog>
    </section>
  );
}
