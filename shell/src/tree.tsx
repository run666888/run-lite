import { useEffect, useState } from "react";
import { listFiles } from "./api";
import type { FileListing } from "./types";

export type TreeRoot = { path: string; name: string };

function slashify(value: string) {
  return value.replace(/\\/g, "/").replace(/\/+$/, "");
}

const FOLD_KEY = "run-lite-tree-fold";

function readFold(key: string, legacy: string): string[] {
  try {
    const own = localStorage.getItem(key);
    const raw = JSON.parse(own ?? localStorage.getItem(legacy) ?? "[]") as unknown;
    return Array.isArray(raw) ? raw.filter((item): item is string => typeof item === "string") : [];
  } catch {
    return [];
  }
}

export function WorkspaceTree({
  roots,
  refreshKey,
  onOpen,
  onPick,
  onAdd,
  onRemove,
  onRefresh,
  dotColorOf,
  storageKey = FOLD_KEY,
}: {
  roots: TreeRoot[];
  refreshKey: number;
  onOpen: (abs: string) => void;
  onPick: (abs: string) => void;
  onAdd: () => void;
  onRemove: (path: string) => void;
  onRefresh: () => void;
  dotColorOf?: (path: string) => string | undefined;
  /** 编辑器和对话各记一份折叠，互不覆盖。 */
  storageKey?: string;
}) {
  // 每个根文件夹都能整体折叠（记在本地，重开还在）；顶部的按钮一次性收起/展开。
  const [folded, setFolded] = useState<string[]>(() => readFold(storageKey, FOLD_KEY));
  // 换这个数就把所有更深一层的目录也关掉（子目录的展开状态在 TreeDir 自己身上）。
  const [nestedKey, setNestedKey] = useState(0);

  useEffect(() => {
    localStorage.setItem(storageKey, JSON.stringify(folded));
  }, [folded, storageKey]);

  // 根被拿掉之后，折叠记录里的旧路径就没用了。
  useEffect(() => {
    const alive = new Set(roots.map((root) => root.path));
    setFolded((current) => (current.some((item) => !alive.has(item)) ? current.filter((item) => alive.has(item)) : current));
  }, [roots]);

  const allFolded = roots.length > 0 && roots.every((root) => folded.includes(root.path));

  function toggleRoot(path: string) {
    setFolded((current) => (current.includes(path) ? current.filter((item) => item !== path) : [...current, path]));
  }

  function toggleAll() {
    if (allFolded) {
      setFolded([]);
      return;
    }
    setFolded(roots.map((root) => root.path));
    setNestedKey((value) => value + 1);
  }

  return (
    <div className="tree">
      {roots.length > 0 && (
        <div className="tree-bar">
          <button className="tree-foldall" type="button" onClick={toggleAll} title={allFolded ? "把每个根文件夹都展开" : "把每个根文件夹都收起来，连同里面展开的子目录"}>
            {allFolded ? "全部展开" : "全部收起"}
          </button>
        </div>
      )}
      {roots.map((root, index) => (
        <RootSection
          key={root.path}
          root={root}
          index={index}
          removable={roots.length > 1}
          refreshKey={refreshKey}
          folded={folded.includes(root.path)}
          nestedKey={nestedKey}
          onFold={() => toggleRoot(root.path)}
          onOpen={onOpen}
          onPick={onPick}
          onRemove={onRemove}
          onRefresh={onRefresh}
          dotColor={dotColorOf?.(root.path)}
        />
      ))}
      <button className="tree-row tree-add" type="button" onClick={onAdd} title="再挂一个文件夹（同时看多个）">
        <span>＋ 添加文件夹</span>
      </button>
    </div>
  );
}

function RootSection({
  root,
  index,
  removable,
  refreshKey,
  folded,
  nestedKey,
  onFold,
  onOpen,
  onPick,
  onRemove,
  onRefresh,
  dotColor,
}: {
  root: TreeRoot;
  index: number;
  removable: boolean;
  refreshKey: number;
  folded: boolean;
  nestedKey: number;
  onFold: () => void;
  onOpen: (abs: string) => void;
  onPick: (abs: string) => void;
  onRemove: (path: string) => void;
  onRefresh: () => void;
  dotColor?: string;
}) {
  const [listing, setListing] = useState<FileListing | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancel = false;
    setLoading(true);
    void listFiles("", index)
      .then((next) => {
        if (!cancel) {
          setListing(next);
          setError("");
        }
      })
      .catch((error: unknown) => {
        if (!cancel) setError(error instanceof Error ? error.message : "打不开这个文件夹");
      })
      .finally(() => {
        if (!cancel) setLoading(false);
      });
    return () => {
      cancel = true;
    };
  }, [refreshKey, index, root.path]);

  const dirs = listing?.entries.filter((entry) => entry.kind === "dir") ?? [];
  const files = listing?.entries.filter((entry) => entry.kind === "file") ?? [];
  const base = slashify(root.path);

  return (
    <div className="tree-root" data-folded={folded ? "true" : "false"}>
      <div className="tree-head">
        <button
          className="tree-fold"
          type="button"
          aria-expanded={!folded}
          aria-label={folded ? `展开 ${shortName(root.path)}` : `收起 ${shortName(root.path)}`}
          title={folded ? "展开这个文件夹" : "收起这个文件夹"}
          onClick={onFold}
        >
          <ChevronIcon open={!folded} />
        </button>
        {/* 只当标题用：文件区只负责“看”，点它不会再换文件夹、更不会把对话带走。 */}
        <div className="tree-title" title={root.path}>
          {dotColor ? <i className="ws-dot" style={{ background: dotColor }} /> : <FolderIcon />}
          <span>{shortName(root.path)}</span>
        </div>
        <button className="icon-button" type="button" aria-label="刷新目录" onClick={onRefresh}>
          <RefreshIcon />
        </button>
        {removable && (
          <button className="icon-button tree-x" type="button" aria-label="从列表里拿掉" title="从列表里拿掉（不删文件）" onClick={() => onRemove(root.path)}>
            ×
          </button>
        )}
      </div>
      {!folded && (
      <div className="tree-body">
        {error && <p className="banner">{error}</p>}
        {loading && !listing && <p className="dock-empty">正在列出</p>}
        {dirs.map((entry) => (
          <TreeDir key={entry.name} base={base} ws={index} rel={entry.name} name={entry.name} depth={0} resetKey={nestedKey} onOpen={onOpen} onPick={onPick} />
        ))}
        {files.map((entry) => (
          <TreeFile key={entry.name} abs={`${base}/${entry.name}`} name={entry.name} size={entry.size} depth={0} onOpen={onOpen} onPick={onPick} />
        ))}
        {listing && listing.entries.length === 0 && <p className="dock-empty">这个文件夹是空的。</p>}
        {listing?.truncated && <p className="file-hint">只列出前 200 项，更大的目录请用右侧文件区。</p>}
      </div>
      )}
    </div>
  );
}

function TreeDir({
  base,
  ws,
  rel,
  name,
  depth,
  resetKey,
  onOpen,
  onPick,
}: {
  base: string;
  ws: number;
  rel: string;
  name: string;
  depth: number;
  resetKey: number;
  onOpen: (abs: string) => void;
  onPick: (abs: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [listing, setListing] = useState<FileListing | null>(null);
  const [error, setError] = useState("");

  // 「全部收起」时把子目录也关掉；这个数字是 WorkspaceTree 那边换的。
  useEffect(() => {
    if (resetKey > 0) setOpen(false);
  }, [resetKey]);

  useEffect(() => {
    if (!open || listing) return;
    let cancel = false;
    void listFiles(rel, ws)
      .then((next) => {
        if (!cancel) setListing(next);
      })
      .catch((error: unknown) => {
        if (!cancel) setError(error instanceof Error ? error.message : "打不开");
      });
    return () => {
      cancel = true;
    };
  }, [open, listing, rel, ws]);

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
            <TreeDir key={entry.name} base={base} ws={ws} rel={`${rel}/${entry.name}`} name={entry.name} depth={depth + 1} resetKey={resetKey} onOpen={onOpen} onPick={onPick} />
          ))}
          {files.map((entry) => (
            <TreeFile key={entry.name} abs={`${base}/${rel}/${entry.name}`} name={entry.name} size={entry.size} depth={depth + 1} onOpen={onOpen} onPick={onPick} />
          ))}
          {listing && listing.entries.length === 0 && <p className="dock-empty" style={{ paddingLeft: 22 + depth * 14 }}>空的</p>}
        </>
      )}
    </>
  );
}

function TreeFile({
  abs,
  name,
  size,
  depth,
  onOpen,
  onPick,
}: {
  abs: string;
  name: string;
  size: number;
  depth: number;
  onOpen: (abs: string) => void;
  onPick: (abs: string) => void;
}) {
  return (
    <button
      className="tree-row file"
      type="button"
      style={{ paddingLeft: 8 + depth * 14 }}
      title={`${abs} · 单击打开，双击放进输入框`}
      onClick={() => onOpen(abs)}
      onDoubleClick={() => onPick(abs)}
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
