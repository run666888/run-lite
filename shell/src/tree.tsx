import { useEffect, useState } from "react";
import { listFiles } from "./api";
import type { FileListing } from "./types";

export function WorkspaceTree({
  root,
  refreshKey,
  onOpen,
  onPick,
  onSwitch,
  onRefresh,
  dotColor,
}: {
  root: string;
  refreshKey: number;
  onOpen: (rel: string) => void;
  onPick: (rel: string) => void;
  onSwitch: () => void;
  onRefresh: () => void;
  dotColor?: string;
}) {
  const [listing, setListing] = useState<FileListing | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancel = false;
    setLoading(true);
    void listFiles("")
      .then((next) => {
        if (!cancel) {
          setListing(next);
          setError("");
        }
      })
      .catch((error: unknown) => {
        if (!cancel) setError(error instanceof Error ? error.message : "打不开工作区");
      })
      .finally(() => {
        if (!cancel) setLoading(false);
      });
    return () => {
      cancel = true;
    };
  }, [refreshKey, root]);

  const dirs = listing?.entries.filter((entry) => entry.kind === "dir") ?? [];
  const files = listing?.entries.filter((entry) => entry.kind === "file") ?? [];

  return (
    <div className="tree">
      <div className="tree-head">
        <button className="tree-title" type="button" title={root} onClick={onSwitch}>
          {dotColor ? <i className="ws-dot" title={root} style={{ background: dotColor }} /> : <FolderIcon />}
          <span>{shortName(root)}</span>
          <em>切换</em>
        </button>
        <button className="icon-button" type="button" aria-label="刷新目录" onClick={onRefresh}>
          <RefreshIcon />
        </button>
      </div>
      <div className="tree-body">
        {error && <p className="banner">{error}</p>}
        {loading && !listing && <p className="dock-empty">正在列出</p>}
        {dirs.map((entry) => (
          <TreeDir key={entry.name} rel={entry.name} name={entry.name} depth={0} onOpen={onOpen} onPick={onPick} />
        ))}
        {files.map((entry) => (
          <TreeFile key={entry.name} rel={entry.name} name={entry.name} size={entry.size} depth={0} onOpen={onOpen} onPick={onPick} />
        ))}
        {listing && listing.entries.length === 0 && <p className="dock-empty">这个文件夹是空的。</p>}
        {listing?.truncated && <p className="file-hint">只列出前 200 项，更大的目录请用右侧文件区。</p>}
      </div>
    </div>
  );
}

function TreeDir({
  rel,
  name,
  depth,
  onOpen,
  onPick,
}: {
  rel: string;
  name: string;
  depth: number;
  onOpen: (rel: string) => void;
  onPick: (rel: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [listing, setListing] = useState<FileListing | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!open || listing) return;
    let cancel = false;
    void listFiles(rel)
      .then((next) => {
        if (!cancel) setListing(next);
      })
      .catch((error: unknown) => {
        if (!cancel) setError(error instanceof Error ? error.message : "打不开");
      });
    return () => {
      cancel = true;
    };
  }, [open, listing, rel]);

  const dirs = listing?.entries.filter((entry) => entry.kind === "dir") ?? [];
  const files = listing?.entries.filter((entry) => entry.kind === "file") ?? [];

  return (
    <>
      <button className="tree-row" type="button" data-open={open ? "true" : "false"} style={{ paddingLeft: 8 + depth * 14 }} onClick={() => setOpen((value) => !value)}>
        <ChevronIcon open={open} />
        <FolderIcon />
        <span>{name}</span>
      </button>
      {open && (
        <>
          {error && <p className="banner" style={{ paddingLeft: 8 + (depth + 1) * 14 }}>{error}</p>}
          {!listing && !error && <p className="dock-empty" style={{ paddingLeft: 22 + depth * 14 }}>正在列出</p>}
          {dirs.map((entry) => (
            <TreeDir key={entry.name} rel={`${rel}/${entry.name}`} name={entry.name} depth={depth + 1} onOpen={onOpen} onPick={onPick} />
          ))}
          {files.map((entry) => (
            <TreeFile key={entry.name} rel={`${rel}/${entry.name}`} name={entry.name} size={entry.size} depth={depth + 1} onOpen={onOpen} onPick={onPick} />
          ))}
          {listing && listing.entries.length === 0 && <p className="dock-empty" style={{ paddingLeft: 22 + depth * 14 }}>空的</p>}
        </>
      )}
    </>
  );
}

function TreeFile({
  rel,
  name,
  size,
  depth,
  onOpen,
  onPick,
}: {
  rel: string;
  name: string;
  size: number;
  depth: number;
  onOpen: (rel: string) => void;
  onPick: (rel: string) => void;
}) {
  return (
    <button
      className="tree-row file"
      type="button"
      style={{ paddingLeft: 8 + depth * 14 }}
      title={`${rel} · 单击打开，双击放进输入框`}
      onClick={() => onOpen(rel)}
      onDoubleClick={() => onPick(rel)}
    >
      <FileIcon />
      <span>{name}</span>
      <small>{formatSize(size)}</small>
    </button>
  );
}

export function formatSize(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${Math.max(1, Math.round(size / 1024))} KB`;
  return `${(size / 1024 / 1024).toFixed(1)} MB`;
}

export function shortName(full: string) {
  const parts = full.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? full;
}

function ChevronIcon({ open }: { open: boolean }) {
  return (
    <svg viewBox="0 0 24 24" aria-hidden data-open={open ? "true" : "false"} className="chevron">
      <path d="M9.5 7l5 5-5 5" />
    </svg>
  );
}

function FolderIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M3.5 7.5h6l1.6 1.8H20.5v8.2a1.5 1.5 0 0 1-1.5 1.5h-14A1.5 1.5 0 0 1 3.5 17.5Z" />
    </svg>
  );
}

function FileIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M7 3.5h7l4 4V20.5H7Z" />
      <path d="M14 3.5v4h4" />
    </svg>
  );
}

function RefreshIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M19 12a7 7 0 1 1-2.3-5.2M19 5v4h-4" />
    </svg>
  );
}
