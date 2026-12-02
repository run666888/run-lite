import { useCallback, useEffect, useRef, useState } from "react";
import { createDir, listDirs, saveConfig } from "./api";
import { EXIT_MS } from "./presence";
import type { Config, DirListing } from "./types";

const KEY = "arca-workspaces";

export function recentWorkspaces() {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? "[]") as unknown;
    if (!Array.isArray(raw)) return [];
    return raw.filter((item): item is string => typeof item === "string").slice(0, 8);
  } catch {
    return [];
  }
}

export function rememberWorkspace(target: string) {
  const next = [target, ...recentWorkspaces().filter((item) => item !== target)].slice(0, 8);
  localStorage.setItem(KEY, JSON.stringify(next));
  return next;
}

export function shortPath(full: string) {
  const parts = full.split(/[\\/]+/).filter(Boolean);
  return parts[parts.length - 1] ?? full;
}

function crumbs(full: string) {
  const sep = full.includes("\\") ? "\\" : "/";
  const parts = full.split(/[\\/]+/).filter(Boolean);
  const out: { label: string; target: string }[] = [];
  let acc = sep === "\\" ? "" : "/";
  parts.forEach((part, index) => {
    acc = index === 0 ? part : `${acc}${acc.endsWith(sep) ? "" : sep}${part}`;
    out.push({ label: part, target: acc });
  });
  return out;
}

export function WorkspacePicker({
  config,
  mode = "switch",
  startAt,
  onMove,
  onClose,
  onChanged,
}: {
  config: Config;
  mode?: "switch" | "add" | "move" | "default";
  startAt?: string;
  onMove?: (destination: string) => Promise<void>;
  onClose: () => void;
  onChanged: (config: Config) => void;
}) {
  const initial = startAt || config.workspace;
  const [target, setTarget] = useState(initial);
  const [typed, setTyped] = useState(initial);
  const [listing, setListing] = useState<DirListing | null>(null);
  const [recent, setRecent] = useState<string[]>(recentWorkspaces);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [creating, setCreating] = useState(false);
  const [folderName, setFolderName] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [closing, setClosing] = useState(false);
  const closingRef = useRef(false);
  const exitTimer = useRef<number | null>(null);
  // 退场：先让 apple-pop-out 播完 EXIT_MS（和 motion.css 的 --dur-exit 对齐），
  // 再通知外层卸载；等待期间 pointer-events 已由 .is-closing 关掉，点不到。
  const requestClose = useCallback(() => {
    if (closingRef.current) return;
    closingRef.current = true;
    setClosing(true);
    exitTimer.current = window.setTimeout(onClose, EXIT_MS);
  }, [onClose]);
  useEffect(
    () => () => {
      if (exitTimer.current) window.clearTimeout(exitTimer.current);
    },
    [],
  );

  useEffect(() => {
    setTyped(initial);
    setTarget(initial);
  }, [initial]);

  // 「最近用过」里可能留着早就删掉的文件夹（面板上会一直显示，看着像没清干净）：
  // 打开时逐个探一遍，只留下还真实存在的，顺手把 localStorage 也改成干净的。
  useEffect(() => {
    let cancel = false;
    void (async () => {
      const kept: string[] = [];
      for (const item of recentWorkspaces()) {
        try {
          await listDirs(item);
          kept.push(item);
        } catch {
          // 不在了，丢掉
        }
      }
      if (cancel) return;
      setRecent(kept);
      localStorage.setItem(KEY, JSON.stringify(kept));
    })();
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    let cancel = false;
    setError("");
    void listDirs(target)
      .then((next) => {
        if (!cancel) setListing(next);
      })
      .catch((error: unknown) => {
        if (!cancel) {
          setListing(null);
          setError(error instanceof Error ? error.message : "打不开这个文件夹");
        }
      });
    return () => {
      cancel = true;
    };
  }, [target]);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") requestClose();
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [requestClose]);

  const added = config.workspaces?.length ? config.workspaces : [config.workspace];
  const same = (left: string, right: string) =>
    left.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase() ===
    right.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

  async function choose(destination: string) {
    if (busy) return;
    if (mode === "default") {
      setBusy(true);
      setError("");
      try {
        const next = await saveConfig({ workspace: destination });
        setRecent(rememberWorkspace(next.workspace));
        onChanged(next);
        requestClose();
      } catch (error) {
        setError(error instanceof Error ? error.message : "换不过去");
      } finally {
        setBusy(false);
      }
      return;
    }
    if (mode === "move") {
      setBusy(true);
      setError("");
      try {
        await onMove?.(destination);
        requestClose();
      } catch (error) {
        setError(error instanceof Error ? error.message : "没有移到这个文件夹");
      } finally {
        setBusy(false);
      }
      return;
    }
    // 已经挂上了：当成成功处理（记住它 + 让外层刷新并关掉弹窗）。
    // 只留一句红字的话，侧栏并不会因为“已经在列表里”多出任何东西，看着就像点了没反应。
    if (mode === "add" && added.some((item) => same(item, destination))) {
      setError("");
      setRecent(rememberWorkspace(destination));
      onChanged(config);
      return;
    }
    setBusy(true);
    setError("");
    try {
      const next =
        mode === "add"
          ? await saveConfig({ workspaces: [...added, destination] })
          : await saveConfig({ workspace: destination });
      setRecent(rememberWorkspace(next.workspace));
      onChanged(next);
    } catch (error) {
      setError(error instanceof Error ? error.message : "换不过去");
    } finally {
      setBusy(false);
    }
  }

  async function createFolder() {
    const name = folderName.trim();
    if (createBusy) return;
    if (!name) {
      setError("先给新文件夹起个名字。");
      return;
    }
    setCreateBusy(true);
    setError("");
    try {
      const made = await createDir(listing?.path ?? target, name);
      setFolderName("");
      setCreating(false);
      setTarget(made.path);
      setTyped(made.path);
      await choose(made.path);
    } catch (error) {
      setError(error instanceof Error ? error.message : "建不了这个文件夹");
    } finally {
      setCreateBusy(false);
    }
  }

  const trail = crumbs(listing?.path ?? target);

  return (
    <div className={`ws-backdrop${closing ? " is-closing" : ""}`} role="presentation" onClick={requestClose}>
      <div className={`ws-pop${closing ? " is-closing" : ""}`} role="dialog" aria-modal="true" aria-label="选择工作区" onClick={(event) => event.stopPropagation()}>
        <header>
          <strong>{mode === "add" ? "再挂一个文件夹" : mode === "move" ? "这个对话的文件放在哪" : mode === "default" ? "新对话默认放在哪个文件夹" : "工作区"}</strong>
          <div className="ws-head-acts">
            <button className="text-button" type="button" onClick={() => setCreating((value) => !value)}>
              新建文件夹
            </button>
            <button className="icon-button" type="button" aria-label="关闭" onClick={requestClose}>
              <CloseIcon />
            </button>
          </div>
        </header>

        {(() => {
          // 最近用过的 + 已经挂上的文件夹，合成一排快捷入口；当前落点高亮。
          const quick = [...new Set([...recent, ...added])].filter(Boolean).slice(0, 10);
          if (!quick.length) return null;
          const qqRoot = (config.qq?.workspace ?? "").replace(/[\\/]+$/, "");
          const strip = (item: string) => item.replace(/[\\/]+$/, "");
          const labelOf = (item: string) =>
            qqRoot && (strip(item) === qqRoot || strip(item).toLowerCase().startsWith(`${qqRoot.toLowerCase()}\\`))
              ? `QQ · ${shortPath(item)}`
              : shortPath(item);
          // 只从这一排里去掉，不动已挂载的文件夹（那个在侧栏里右键移除）。
          function forget(item: string) {
            if (added.some((entry) => same(entry, item))) {
              setError("这个文件夹已经挂上了，要去掉请用侧栏里的「拿掉这个文件夹」。");
              return;
            }
            const next = recent.filter((entry) => !same(entry, item));
            setRecent(next);
            localStorage.setItem(KEY, JSON.stringify(next));
            setError("");
          }
          return (
            <div className="ws-recent">
              {quick.map((item) => (
                <span key={item} className="ws-chip" data-current={same(item, target) ? "true" : "false"}>
                  <button
                    type="button"
                    className="ws-chip-label"
                    title={item}
                    onClick={() => {
                      setTarget(item);
                      setTyped(item);
                    }}
                  >
                    {labelOf(item)}
                  </button>
                  <button
                    type="button"
                    className="ws-chip-x"
                    title="从这一排里去掉"
                    aria-label={`从最近使用里去掉 ${shortPath(item)}`}
                    onClick={() => forget(item)}
                  >
                    ×
                  </button>
                </span>
              ))}
            </div>
          );
        })()}

        <div className="ws-path">
          <button className="icon-button" type="button" aria-label="上一级" disabled={!listing?.parent} onClick={() => listing?.parent && setTarget(listing.parent)}>
            <UpIcon />
          </button>
          <input
            value={typed}
            spellCheck={false}
            aria-label="工作区路径"
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault();
                if (typed.trim()) setTarget(typed.trim());
              }
            }}
          />
        </div>

        {creating && (
          <div className="ws-create">
            <input
              autoFocus
              value={folderName}
              spellCheck={false}
              placeholder="新文件夹名字，建在当前目录"
              aria-label="新文件夹名字"
              onChange={(event) => setFolderName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  void createFolder();
                }
                if (event.key === "Escape") setCreating(false);
              }}
            />
            <button className="primary" type="button" disabled={createBusy} onClick={() => void createFolder()}>
              {createBusy ? "正在建" : "创建并进入"}
            </button>
            <button className="ghost" type="button" onClick={() => setCreating(false)}>
              取消
            </button>
          </div>
        )}

        <div className="ws-crumbs">
          {trail.map((part, index) => (
            <button key={`${part.target}-${index}`} type="button" onClick={() => setTarget(part.target)}>
              {part.label}
            </button>
          ))}
        </div>

        {listing && listing.roots.length > 1 && (
          <div className="ws-roots">
            {listing.roots.map((root) => (
              <button key={root} type="button" onClick={() => setTarget(root)}>
                {root.replace(/\\$/, "")}
              </button>
            ))}
            <button type="button" onClick={() => setTarget(listing.home)}>
              主目录
            </button>
          </div>
        )}

        <div className="ws-list">
          {error && <p className="banner">{error}</p>}
          {listing?.entries.map((name) => (
            <button
              key={name}
              type="button"
              className="ws-row"
              onClick={() => setTarget(`${listing.path}${listing.path.endsWith("\\") || listing.path.endsWith("/") ? "" : listing.path.includes("\\") ? "\\" : "/"}${name}`)}
              onDoubleClick={() => void choose(`${listing.path}${listing.path.endsWith("\\") || listing.path.endsWith("/") ? "" : listing.path.includes("\\") ? "\\" : "/"}${name}`)}
            >
              <FolderIcon />
              <span>{name}</span>
            </button>
          ))}
          {listing && listing.entries.length === 0 && !error && <p className="dock-empty">这里没有子文件夹。</p>}
        </div>

        <footer>
          <span className="ws-target" title={target}>
            {target}
          </span>
          <button className="ghost" type="button" onClick={requestClose}>
            取消
          </button>
          <button
            className="primary"
            type="button"
            disabled={busy || (mode === "switch" && target === config.workspace)}
            onClick={() => void choose(target)}
          >
            {busy
              ? mode === "add"
                ? "正在添加"
                : mode === "default"
                  ? "正在保存"
                  : mode === "move"
                  ? "正在移动"
                  : "切换中"
              : mode === "add"
                ? "把这个文件夹挂上"
                : mode === "default"
                  ? "设为默认文件夹"
                  : mode === "move"
                    ? "把这个对话移到这里"
                  : target === config.workspace
                    ? "当前工作区"
                    : "用这个文件夹"}
          </button>
        </footer>
      </div>
    </div>
  );
}

function FolderIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M3.5 7.5h6l1.6 1.8H20.5v8.2a1.5 1.5 0 0 1-1.5 1.5h-14A1.5 1.5 0 0 1 3.5 17.5Z" />
    </svg>
  );
}

function UpIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M12 19V6M6.5 11.5 12 6l5.5 5.5" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden>
      <path d="M6 6l12 12M18 6 6 18" />
    </svg>
  );
}
