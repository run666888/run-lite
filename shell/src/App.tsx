import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type CSSProperties, type PointerEvent as ReactPointerEvent, type RefObject } from "react";
import {
  answerQuestion,
  createSession,
  decide,
  deleteSession,
  updateSession,
  getConfig,
  getUsage,
  handoffSession,
  listSessions,
  openExternal,
  patchGoal,
  rawUrl,
  readFile,
  renameSession,
  restoreContext,
  saveConfig,
  sessionStream,
  streamMessage,
  uploadFile,
  writeFile,
} from "./api";
import { ArrowIcon, PanelIcon, StopIcon } from "./icons";
import { TitleBar } from "./titlebar";
import {
  appendText,
  appendThink,
  begin,
  clearLive,
  getLive,
  getSnapshot,
  subscribeStruct,
  subscribeText,
  subscribeThink,
  upsertTool,
} from "./live";
import { Markdown } from "./markdown";
import {
  ContextPane,
  AgentsPane,
  GoalPane,
  ModelPane,
  Mosaic,
  PlanPane,
  ProcessGroup,
  QuestionCard,
  SkillsPane,
  Think,
} from "./panels";
import { Settings } from "./settings";
import { estimateTokens, formatSpeed, formatTokens, summarize } from "./tokens";
import { shortName, WorkspaceTree } from "./tree";
import { Viewer, kindOf, type OpenFile } from "./code";
import { rememberWorkspace, WorkspacePicker } from "./workspace";
import type {
  Attachment,
  ChatMessage,
  Config,
  ContextView,
  Dock,
  Drive,
  Goal,
  Mode,
  ModePreset,
  Page,
  PendingQuestion,
  PlanStep,
  Effort,
  Session,
  SessionStatus,
  SessionWarning,
  SettingsSection,
  SubagentRun,
  Todo,
  ToolCard,
  TurnUsage,
  UsageSummary,
} from "./types";

const effortLabels: Record<string, string> = { none: "None", low: "Low", medium: "Medium", high: "High", xhigh: "XHigh", max: "Max" };
const modes = [
  ["ask", "询问"],
  ["approve", "批准"],
  ["auto", "自动"],
] as const;
// 工作模式：决定一轮说完之后要不要自己接着做。
const drives = [
  ["once", "一次", "说完就停，等我下一句"],
  ["task", "任务推进", "目标没做完就自己接着做，最多四段"],
  ["create", "创造模式", "自己定目标、自己迭代，最多八段"],
  ["plan", "只出方案", "只读文件、只给方案，不动手改"],
] as const;
const dockTabs: [Dock, string][] = [
  ["goal", "目标"],
  ["plan", "计划"],
  ["files", "文件夹"],
  ["code", "查看"],
  ["context", "上下文"],
  ["agents", "智能体"],
];
const settingsIds: SettingsSection[] = [
  "general",
  "model",
  "generation",
  "presets",
  "skills",
  "plugins",
  "usage",
  "workspace",
  "about",
];

function greeting() {
  const hour = new Date().getHours();
  if (hour < 11) return "早上好";
  if (hour < 18) return "下午好";
  return "晚上好";
}

function stamp(time: number) {
  return new Date(time).toLocaleString("zh-CN", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
}

function relative(time: number) {
  const diff = Date.now() - time;
  if (diff < 60_000) return "刚刚";
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)} 分钟前`;
  if (diff < 86_400_000) return `${Math.floor(diff / 3_600_000)} 小时前`;
  return stamp(time).split(" ")[0];
}

function folderName(path: string) {
  const clean = path.replace(/[\\/]+$/, "");
  const parts = clean.split(/[\\/]/);
  return parts[parts.length - 1] || clean || "未关联";
}

const WS_DOTS = ["#ff9f0a", "#30d158", "#0a84ff", "#bf5af2", "#ff375f", "#64d2ff", "#ffd60a", "#ff453a"];

function workspaceColor(path: string) {
  let hash = 0;
  for (let index = 0; index < path.length; index += 1) hash = (hash * 33 + path.charCodeAt(index)) | 0;
  return WS_DOTS[Math.abs(hash) % WS_DOTS.length];
}

function readWidth(key: string, fallback: number) {
  const value = Number(localStorage.getItem(key));
  return Number.isFinite(value) && value >= 180 ? value : fallback;
}

// QQ 通道的工作区都挂在同一个根下面（<根>\<号>），侧栏靠这个认出来挂企鹅标。
function isQqWorkspace(target: string, root: string) {
  if (!target || !root) return false;
  const normal = (value: string) => value.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();
  const here = normal(target);
  const base = normal(root);
  return here === base || here.startsWith(`${base}/`);
}

// Windows 路径大小写、斜杠方向都不敏感：分组/比较时先归一，展示仍用原样。
function pathKey(value: string) {
  return String(value ?? "").trim().replace(/[\\/]+$/, "").replace(/\//g, "\\").toLowerCase();
}

function samePath(a: string, b: string) {
  const one = pathKey(a);
  return one !== "" && one === pathKey(b);
}

function groupSessions(list: Session[], qqRoot = "") {
  // 按「通道」分栏：QQ 会话不管落在哪个工作区（owner 直接用主目录），都单独归到 QQ-Lite 一栏。
  // 普通会话按归一化后的路径做桶键：D:\curfirst 与 d:/curfirst 是同一个文件夹，不能被拆成两栏。
  const buckets = new Map<
    string,
    { workspace: string; qq: boolean; missing: boolean; name: string; items: Session[] }
  >();
  for (const session of list) {
    const workspace = (session.workspace || "").trim();
    // 只有 QQ 通道的会话才进 QQ-Lite；本地会话即使被放进 QQ 目录也不改归栏。
    const qq = session.channel === "qq" || (!session.channel && isQqWorkspace(workspace, qqRoot));
    const key = qq ? `qq:${session.qqUser || ""}` : pathKey(workspace) || "未关联";
    const bucket = buckets.get(key);
    if (bucket) {
      bucket.items.push(session);
      if (!session.workspaceMissing) bucket.missing = false;
      continue;
    }
    buckets.set(key, {
      workspace,
      qq,
      missing: Boolean(session.workspaceMissing),
      name: qq ? session.qqUser || "QQ" : workspace ? folderName(workspace) : "未关联",
      items: [session],
    });
  }
  const groups = [...buckets.entries()]
    .map(([key, bucket]) => ({
      key,
      workspace: bucket.workspace,
      qq: bucket.qq,
      missing: bucket.missing,
      label: bucket.name,
      items: bucket.items.slice().sort((a, b) => b.updatedAt - a.updatedAt),
      latest: Math.max(...bucket.items.map((session) => session.updatedAt)),
    }))
    .sort((a, b) => b.latest - a.latest);
  // QQ 通道统一叫 QQ-Lite；一个号一栏，多了才在后面缀上号免得两行同名。
  const qqCount = groups.filter((group) => group.qq).length;
  return groups.map((group) =>
    group.qq ? { ...group, label: qqCount > 1 ? `QQ-Lite · ${group.label}` : "QQ-Lite" } : group,
  );
}

function mergeAgent(list: SubagentRun[], agent: SubagentRun) {
  const index = list.findIndex((item) => item.id === agent.id);
  if (index === -1) return [...list, agent];
  const next = list.slice();
  next[index] = { ...next[index], ...agent };
  return next;
}

export function App() {
  useSyncExternalStore(subscribeStruct, getSnapshot);
  const [page, setPage] = useState<Page>("chat");
  const [theme, setTheme] = useState<"light" | "runlite">(() =>
    document.documentElement.dataset.theme === "light" ? "light" : "runlite",
  );
  const [uiScale, setUiScale] = useState<number>(() => {
    const saved = Number(localStorage.getItem("arca-ui-scale"));
    return saved >= 0.85 && saved <= 1.25 ? saved : 1;
  });
  const [sessions, setSessions] = useState<Session[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  // 正在自己发消息的会话：POST 流已经在处理事件，长连接别重复应用。
  const driving = useRef<Set<string>>(new Set());
  const activeBySurface = useRef<{ agent: string | null; editor: string | null }>({ agent: null, editor: null });
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; session: Session } | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [usage, setUsage] = useState<UsageSummary | null>(null);
  const [question, setQuestion] = useState<PendingQuestion | null>(null);
  const [dismissedWarning, setDismissedWarning] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [mode, setMode] = useState<Mode>(() => {
    const saved = localStorage.getItem("arca-mode");
    return saved === "ask" || saved === "auto" || saved === "approve" ? saved : "approve";
  });
  const [drive, setDrive] = useState<Drive>(() => {
    const saved = localStorage.getItem("arca-drive");
    return saved === "task" || saved === "create" || saved === "plan" ? saved : "once";
  });
  const savedModeOnBoot = useRef(localStorage.getItem("arca-mode"));
  const savedDriveOnBoot = useRef(localStorage.getItem("arca-drive"));
  const [layout, setLayout] = useState<"chat" | "editor">(() =>
    localStorage.getItem("run-lite-layout") === "editor" ? "editor" : "chat",
  );
  const [dock, setDock] = useState<Dock | null>(null);
  const [viewFocus, setViewFocus] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("general");
  const [modelOpen, setModelOpen] = useState(false);
  const modelWrapRef = useRef<HTMLDivElement>(null);
  const [depthOpen, setDepthOpen] = useState(false);
  const depthWrapRef = useRef<HTMLDivElement>(null);
  const [modeOpen, setModeOpen] = useState(false);
  const modeWrapRef = useRef<HTMLDivElement>(null);
  const [driveOpen, setDriveOpen] = useState(false);
  const driveWrapRef = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState("");
  const draftStore = useRef<Record<string, string>>((() => {
    try {
      const raw = JSON.parse(localStorage.getItem("run-lite-drafts") || "{}");
      return raw && typeof raw === "object" ? raw : {};
    } catch {
      return {};
    }
  })());
  const draftRef = useRef(draft);
  const draftOwner = useRef<string | null>(null);
  const lastDraftId = useRef<string | null>(null);
  const filesRestored = useRef(false);
  const [query, setQuery] = useState("");
  const [sideOpen, setSideOpen] = useState(() => localStorage.getItem("arca-side") !== "closed");
  const [maximized, setMaximized] = useState(false);
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState("");
  const [sendError, setSendError] = useState("");
  const [uploads, setUploads] = useState<Attachment[]>([]);
  const [attachBusy, setAttachBusy] = useState(false);
  const [dragging, setDragging] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [deciding, setDeciding] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [armedDelete, setArmedDelete] = useState<string | null>(null);
  const [editingTitle, setEditingTitle] = useState(false);
  const [titleDraft, setTitleDraft] = useState("");
  const [renaming, setRenaming] = useState<string | null>(null);
  const [files, setFiles] = useState<OpenFile[]>([]);
  const [activeFile, setActiveFile] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  const [folded, setFolded] = useState<Set<string>>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("run-lite-folded-ws") || "[]");
      return new Set(Array.isArray(raw) ? raw.filter((item) => typeof item === "string") : []);
    } catch {
      return new Set<string>();
    }
  });
  const [sideW, setSideW] = useState(() => Math.max(320, readWidth("run-lite-side-w", 320)));
  const [dockW, setDockW] = useState(() => readWidth("run-lite-dock-w", 316));
  const [treeW, setTreeW] = useState(() => readWidth("run-lite-tree-w2", 280));
  const [agentW, setAgentW] = useState(() => readWidth("run-lite-agent-w2", 520));
  const [wordmarkLeft, setWordmarkLeft] = useState<number | null>(null);
  const [treeKey, setTreeKey] = useState(0);
  const [picker, setPicker] = useState(false);
  const [pickerAdd, setPickerAdd] = useState(false);
  const [pickerMove, setPickerMove] = useState<Session | null>(null);
  const [pickerDefault, setPickerDefault] = useState(false);
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const columnRef = useRef<HTMLDivElement>(null);
  const stickRef = useRef(true);
  // 每个会话自己的滚动位置：贴底就记 stick，翻上去就记 top。
  const scrollStore = useRef<Record<string, { top: number; stick: boolean }>>({});
  const activeIdRef = useRef<string | null>(null);
  const quietRef = useRef(false);
  const switchedRef = useRef<string | null>(null);
  const paintRef = useRef<() => void>(() => {});
  const controllers = useRef<Map<string, AbortController>>(new Map());
  const skipTitle = useRef(false);
  const wasHome = useRef(false);
  const turns = useRef<Record<string, { startedAt: number; endedAt: number }>>({});
  // 生成速度只统计真正在出字的时间：相邻两段文字到达的间隔累加（单段最多记 1.2s），
  // 工具执行、等待批准、两轮模型之间的空档不算，所以比「整轮墙钟」更接近模型的 tok/s。
  const gen = useRef<
    Record<
      string,
      { last: number; active: number; ms: number; prompt: number; completion: number; cacheHit: number; cacheWrite: number }
    >
  >({});
  const markGen = (sessionId: string) => {
    const now = Date.now();
    const track =
      gen.current[sessionId] ??
      (gen.current[sessionId] = { last: 0, active: 0, ms: 0, prompt: 0, completion: 0, cacheHit: 0, cacheWrite: 0 });
    if (track.last > 0) track.active += Math.min(1200, Math.max(0, now - track.last));
    else track.active += 120;
    track.last = now;
  };

  draftRef.current = draft;
  activeIdRef.current = activeId;
  // 换会话那一帧先别记位置，等落位走完再恢复记录。
  if (switchedRef.current !== activeId) {
    switchedRef.current = activeId;
    quietRef.current = true;
  }
  const active = sessions.find((session) => session.id === activeId) ?? null;
  const agentSessions = sessions.filter((session) => (session.surface ?? "agent") !== "editor");
  const editorSessions = sessions.filter((session) => session.surface === "editor");
  const live = activeId ? getLive(activeId) : undefined;
  const busy = Boolean(live) || active?.status === "running" || active?.status === "attention";
  const warning = active?.lastWarning && active.lastWarning.id !== dismissedWarning ? active.lastWarning : null;
  const turn = activeId ? turns.current[activeId] : undefined;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    localStorage.setItem("arca-theme", theme);
  }, [theme]);

  // 字标要对准左栏彩虹带的中轴：量一次真实位置，布局或栏宽变化时重算。
  // 左栏太窄时，宁可稍微右移也不能压住窗口按钮。
  useEffect(() => {
    const measure = () => {
      const rainbow = Array.from(document.querySelectorAll<HTMLElement>(".sess-rainbow")).find((el) => el.getClientRects().length > 0);
      if (!rainbow) return;
      const rect = rainbow.getBoundingClientRect();
      const mark = document.querySelector<HTMLElement>(".titlebar .wordmark");
      const traffic = document.querySelector<HTMLElement>(".tb-traffic");
      const half = mark ? mark.getBoundingClientRect().width / 2 : 64;
      const clear = traffic ? traffic.getBoundingClientRect().right + 10 + half : 0;
      setWordmarkLeft(Math.round(Math.max(rect.x + rect.width / 2, clear) * 10) / 10);
    };
    measure();
    const frame = requestAnimationFrame(measure);
    const rainbow = Array.from(document.querySelectorAll<HTMLElement>(".sess-rainbow")).find((el) => el.getClientRects().length > 0);
    const observer = rainbow ? new ResizeObserver(measure) : null;
    observer?.observe(rainbow as HTMLElement);
    window.addEventListener("resize", measure);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [layout, page, sideW, treeW, sideOpen, dockW]);

  useEffect(() => {
    const bridge = (globalThis as { desktop?: { onWindowState?: (callback: (state: { maximized?: boolean }) => void) => void } }).desktop;
    bridge?.onWindowState?.((state) => setMaximized(Boolean(state?.maximized)));
  }, []);

  useEffect(() => {
    localStorage.setItem("arca-ui-scale", String(uiScale));
    // 窗口整体缩放之外，正文再跟着字号走一小步：只靠 zoom，正文和侧栏一起缩，
    // 长文偏偏还是显得小；这里给正文单独一个系数，特大时再抬一点。
    document.documentElement.style.setProperty("--reader-scale", String(1 + (uiScale - 1) * 0.6));
    const bridge = (globalThis as { desktop?: { setZoom?: (factor: number) => void } }).desktop;
    bridge?.setZoom?.(1.4 * uiScale);
  }, [uiScale]);

  useEffect(() => {
    const bridge = (globalThis as { desktop?: { setBusy?: (value: boolean) => void } }).desktop;
    bridge?.setBusy?.(Boolean(busy));
  }, [busy]);

  useEffect(() => {
    const bridge = (globalThis as {
      desktop?: { onNotice?: (callback: (notice: { message?: string }) => void) => void };
    }).desktop;
    if (!bridge?.onNotice) return;
    let timer = 0;
    bridge.onNotice((payload) => {
      setNotice(payload?.message || "应用已更新，正在重载。");
      window.clearTimeout(timer);
      timer = window.setTimeout(() => setNotice(null), 5000);
    });
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    localStorage.setItem("arca-mode", mode);
  }, [mode]);

  useEffect(() => {
    localStorage.setItem("arca-drive", drive);
  }, [drive]);

  useEffect(() => {
    localStorage.setItem("arca-side", sideOpen ? "open" : "closed");
  }, [sideOpen]);

  // 右侧查看器占满窗口：只改布局，不进入系统全屏。
  useEffect(() => {
    setViewFocus(false);
  }, [layout, dock, page, activeId]);

  useEffect(() => {
    if (!viewFocus) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") setViewFocus(false);
    };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [viewFocus]);

  useEffect(() => {
    localStorage.setItem("run-lite-layout", layout);
  }, [layout]);

  useEffect(() => {
    if (!modelOpen) return;
    const close = (event: PointerEvent) => {
      if (modelWrapRef.current && !modelWrapRef.current.contains(event.target as Node)) setModelOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setModelOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [modelOpen]);

  useEffect(() => {
    if (!depthOpen) return;
    const close = (event: PointerEvent) => {
      if (depthWrapRef.current && !depthWrapRef.current.contains(event.target as Node)) setDepthOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDepthOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [depthOpen]);

  useEffect(() => {
    if (!modeOpen) return;
    const close = (event: PointerEvent) => {
      if (modeWrapRef.current && !modeWrapRef.current.contains(event.target as Node)) setModeOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setModeOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [modeOpen]);

  useEffect(() => {
    if (!driveOpen) return;
    const close = (event: PointerEvent) => {
      if (driveWrapRef.current && !driveWrapRef.current.contains(event.target as Node)) setDriveOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setDriveOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", escape);
    };
  }, [driveOpen]);

  // 每个会话各留各的未发送草稿：切换对话、崩溃重启都能接上。
  useEffect(() => {
    const previous = lastDraftId.current;
    if (previous && previous !== activeId) draftStore.current[previous] = draftRef.current;
    lastDraftId.current = activeId;
    draftOwner.current = activeId;
    setDraft(activeId ? draftStore.current[activeId] ?? "" : "");
  }, [activeId]);

  useEffect(() => {
    const owner = draftOwner.current;
    if (!owner) return;
    draftStore.current[owner] = draft;
    const timer = window.setTimeout(() => {
      try {
        localStorage.setItem("run-lite-drafts", JSON.stringify(draftStore.current));
      } catch {
        // 存不下就算了
      }
    }, 200);
    return () => window.clearTimeout(timer);
  }, [draft]);

  // 打开过的文件也记在本机，重启后把标签页接回来。
  useEffect(() => {
    try {
      const keep = files
        .filter((file) => file.kind !== "web" || file.url)
        .slice(0, 12)
        .map((file) => ({ path: file.path, kind: file.kind, url: file.url }));
      localStorage.setItem("run-lite-files", JSON.stringify({ files: keep, active: activeFile }));
    } catch {
      // 忽略
    }
  }, [files, activeFile]);

  useEffect(() => {
    if (!config || filesRestored.current) return;
    filesRestored.current = true;
    try {
      const raw = JSON.parse(localStorage.getItem("run-lite-files") || "null") as
        | { files?: Array<{ path?: string; kind?: string; url?: string }>; active?: string }
        | null;
      if (!raw || !Array.isArray(raw.files) || raw.files.length === 0) return;
      const savedFiles = raw.files;
      void (async () => {
        const restored: OpenFile[] = [];
        for (const item of savedFiles.slice(0, 12)) {
          if (!item || typeof item.path !== "string") continue;
          const kind = item.kind ?? kindOf(item.path);
          if (kind === "web") {
            restored.push({ path: item.path, kind: "web", url: item.url ?? item.path });
          } else if (kind === "text") {
            try {
              const file = await readFile(item.path);
              restored.push({ path: item.path, kind: "text", text: file.text, saved: file.text });
            } catch {
              restored.push({ path: item.path, kind: "binary", url: rawUrl(item.path) });
            }
          } else {
            restored.push({ path: item.path, kind: kind as OpenFile["kind"], url: rawUrl(item.path) });
          }
        }
        if (restored.length) {
          setFiles(restored);
          if (typeof raw.active === "string") setActiveFile(raw.active);
        }
      })();
    } catch {
      // 忽略
    }
  }, [config]);

  useEffect(() => {
    let cancel = false;
    void (async () => {
      try {
        const [listed, nextConfig, nextUsage] = await Promise.all([listSessions(), getConfig(), getUsage().catch(() => null)]);
        if (cancel) return;
        setConfig(nextConfig);
        if (!savedModeOnBoot.current) {
          const preset = nextConfig.modePresets.find((item) => item.id === nextConfig.defaultPreset);
          if (preset) setMode(preset.mode);
        }
        if (!savedDriveOnBoot.current) {
          const preset = nextConfig.modePresets.find((item) => item.id === nextConfig.defaultPreset);
          setDrive(preset?.drive ?? nextConfig.drive ?? "once");
        }
        if (nextUsage) setUsage(nextUsage);
        const withSurface = listed.map((item) => ({ ...item, surface: item.surface === "editor" ? "editor" as const : "agent" as const }));
        let agent = withSurface.find((item) => item.surface === "agent");
        let editor = withSurface.find((item) => item.surface === "editor");
        const created: Session[] = [];
        if (!agent) {
          agent = await createSession("agent");
          created.push(agent);
        }
        if (layout === "editor" && !editor) {
          editor = await createSession("editor");
          created.push(editor);
        }
        if (cancel) return;
        const next = [...created, ...withSurface];
        setSessions(next);
        activeBySurface.current = { agent: agent.id, editor: editor?.id ?? null };
        setActiveId(layout === "editor" ? editor?.id ?? agent.id : agent.id);
      } catch (error) {
        if (!cancel) setBootError(error instanceof Error ? error.message : "打不开运行时");
      } finally {
        if (!cancel) setBooting(false);
      }
    })();
    return () => {
      cancel = true;
    };
  }, []);

  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const key = event.key.toLowerCase();
      if ((event.ctrlKey || event.metaKey) && key === "b") {
        event.preventDefault();
        setSideOpen((open) => !open);
      }
      if ((event.ctrlKey || event.metaKey) && key === "n") {
        event.preventDefault();
        void create();
      }
      if (event.key === "Escape") {
        const tag = (event.target as HTMLElement | null)?.tagName;
        if (tag === "INPUT" || tag === "TEXTAREA") return;
        setDock(null);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // 切会话：贴过底的落到底，翻上去过的落回原来的位置。
  useEffect(() => {
    const saved = activeId ? scrollStore.current[activeId] : undefined;
    const stick = saved ? saved.stick : true;
    stickRef.current = stick;
    const apply = () => {
      const el = scrollerRef.current;
      if (!el) return;
      el.scrollTop = stick ? el.scrollHeight : saved ? saved.top : 0;
    };
    apply();
    requestAnimationFrame(() => {
      apply();
      requestAnimationFrame(() => {
        apply();
        quietRef.current = false;
      });
    });
    setEditingTitle(false);
  }, [activeId]);

  // 内容后长高（Markdown、代码块、图片）时再贴一次底，别停在半截。
  useEffect(() => {
    const node = columnRef.current;
    if (!node || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      if (stickRef.current) stickToBottom();
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [page, layout, activeId]);

  // 深链：?view=settings | ?dock=plan|files|context|skills|model | ?ws=1 | ?home=1
  // 只用于手测和截图，正常从界面进来时这些参数都不存在。
  useEffect(() => {
    if (booting) return;
    const params = new URLSearchParams(location.search);
    const view = params.get("view");
    const tab = params.get("dock");
    const target = params.get("section");
    if (view === "settings") {
      setPage("settings");
      if (target && settingsIds.includes(target as SettingsSection)) setSettingsSection(target as SettingsSection);
    }
    if (tab === "plan" || tab === "files" || tab === "context" || tab === "skills" || tab === "model" || tab === "goal" || tab === "agents") setDock(tab);
    if (params.get("ws") === "1") setPicker(true);
    if (params.get("home") === "1") {
      const empty = sessions.find((session) => session.messages.length === 0);
      if (empty) setActiveId(empty.id);
    }
  }, [booting]);

  useEffect(() => {
    setTreeKey((value) => value + 1);
  }, [config?.workspace]);

  useEffect(() => {
    if (armedDelete === null) return;
    const timer = window.setTimeout(() => setArmedDelete(null), 2500);
    return () => window.clearTimeout(timer);
  }, [armedDelete]);

  useEffect(() => {
    if (page !== "settings" || settingsSection !== "usage") return;
    void refreshUsage();
    // 停在用量页时回合还在跑，隔几秒补拉一次，否则数字会一直停在进来那一刻。
    const timer = window.setInterval(() => void refreshUsage(), 5000);
    return () => window.clearInterval(timer);
  }, [page, settingsSection]);

  function stickToBottom() {
    const el = scrollerRef.current;
    if (!el || !stickRef.current) return;
    el.scrollTop = el.scrollHeight;
  }

  // 挂载时按上次记录落位：从设置页回来、从欢迎页回来都走这里。
  const attachScroller = useCallback((node: HTMLDivElement | null) => {
    scrollerRef.current = node;
    if (!node) return;
    const id = activeIdRef.current;
    const saved = id ? scrollStore.current[id] : undefined;
    const stick = saved ? saved.stick : true;
    stickRef.current = stick;
    const apply = () => {
      node.scrollTop = stick ? node.scrollHeight : saved ? saved.top : 0;
    };
    quietRef.current = true;
    apply();
    requestAnimationFrame(() => {
      apply();
      requestAnimationFrame(() => {
        apply();
        quietRef.current = false;
      });
    });
  }, []);

  paintRef.current = stickToBottom;

  function replaceSession(session: Session) {
    // 会话可能是 QQ 那边新开的，列表里还没有：就地插到最前面。
    setSessions((list) => {
      const at = list.findIndex((item) => item.id === session.id);
      if (at < 0) return [session, ...list];
      const next = list.slice();
      next[at] = session;
      return next;
    });
  }

  async function refreshUsage() {
    try {
      setUsage(await getUsage());
    } catch {
      // 账本读不到时不影响对话。
    }
  }

  function applyPreset(preset: ModePreset) {
    setMode(preset.mode);
    setDrive(preset.drive ?? "once");
    const patch: {
      thinking?: boolean;
      temperature?: number | null;
      maxTokens?: number | null;
      effort?: Effort | null;
      model?: string;
    } = {};
    if (preset.thinking !== null) patch.thinking = preset.thinking;
    if (preset.temperature !== null) patch.temperature = preset.temperature;
    if (preset.maxTokens !== null) patch.maxTokens = preset.maxTokens;
    if (preset.effort !== null) patch.effort = preset.effort;
    if (preset.model) patch.model = preset.model;
    if (!Object.keys(patch).length) return;
    void saveConfig(patch)
      .then(setConfig)
      .catch((error) => setSendError(error instanceof Error ? error.message : "预设没有保存上"));
  }

  async function savePresets(list: ModePreset[], defaultId: string) {
    setConfig(await saveConfig({ modePresets: list, defaultPreset: defaultId }));
  }

  async function chooseModel(id: string, providerId?: string) {
    if (!config) return;
    const target = providerId ? config.providers?.[providerId] : undefined;
    try {
      const next = await saveConfig({
        ...(providerId && providerId !== config.activeProvider ? { activeProvider: providerId } : {}),
        model: id,
        modelChoices: Array.from(
          new Set([id, ...(target?.choices?.length ? target.choices : (config.modelChoices ?? []))]),
        ).slice(0, 40),
      });
      setConfig(next);
      setModelOpen(false);
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "模型没有切换");
    }
  }

  async function chooseDepth(depth: "auto" | "off" | Effort) {
    const patch =
      depth === "auto"
        ? { thinking: null, effort: null }
        : depth === "off"
          ? { thinking: false, effort: null }
          : { thinking: true, effort: depth };
    try {
      setConfig(await saveConfig(patch));
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "思考深度没有更新");
    }
  }

  async function chooseTemperature(value: number | null) {
    try {
      setConfig(await saveConfig({ temperature: value }));
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "温度没有更新");
    }
  }

  async function reloadConfig() {
    try {
      setConfig(await getConfig());
    } catch {
      // 插件刷新后读不到配置也不影响对话。
    }
  }

  async function updateGoal(patch: { objective?: string; status?: Goal["status"]; manual?: boolean }) {
    if (!activeId) return;
    try {
      replaceSession(await patchGoal(activeId, patch));
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "目标没有保存");
    }
  }

  async function restoreBlock(blockId: string) {
    if (!activeId) return;
    try {
      replaceSession(await restoreContext(activeId, blockId));
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "没有放回原文");
    }
  }

  // 对话交接：把当前会话导出成一份 Markdown，直接开一个新会话接住。
  async function handoffToNewSession(full: boolean) {
    if (!activeId) return;
    const created = await handoffSession(activeId, full);
    setSessions((list) => [created, ...list]);
    const surface = created.surface === "editor" ? "editor" : "agent";
    activeBySurface.current[surface] = created.id;
    if (surface === "editor") setLayout("editor");
    setActiveId(created.id);
    setPage("chat");
    setSendError("");
  }

  async function answerCurrent(answer: string) {
    if (!question?.id || !activeId) return;
    const id = question.id;
    setQuestion(null);
    try {
      await answerQuestion(activeId, id, answer);
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "回答没有送到");
    }
  }



  async function create(surface: "agent" | "editor" = layout === "editor" ? "editor" : "agent") {
    const session = await createSession(surface, config?.workspace);
    setSessions((list) => [session, ...list]);
    activeBySurface.current[surface] = session.id;
    if ((layout === "editor" ? "editor" : "agent") === surface) setActiveId(session.id);
    setPage("chat");
    setSendError("");
  }

  function select(session: Session) {
    activeBySurface.current[session.surface === "editor" ? "editor" : "agent"] = session.id;
    if ((session.surface === "editor" ? "editor" : "agent") === (layout === "editor" ? "editor" : "agent")) setActiveId(session.id);
    setPage("chat");
    setSendError("");
    if (session.workspace && config && session.workspace !== config.workspace) void switchWorkspace(session.workspace);
  }

  function switchLayout(next: "chat" | "editor") {
    if (next === layout) return;
    activeBySurface.current[layout === "editor" ? "editor" : "agent"] = activeId;
    setLayout(next);
    setPage("chat");
    if (next === "editor") setSideOpen(true);
    const surface = next === "editor" ? "editor" : "agent";
    const target = activeBySurface.current[surface];
    if (target) {
      setActiveId(target);
      return;
    }
    setActiveId(null);
    void createSession(surface).then((session) => {
      setSessions((list) => [session, ...list]);
      activeBySurface.current[surface] = session.id;
      setActiveId(session.id);
    });
  }

  async function moveSession(session: Session, workspace: string) {
    setCtxMenu(null);
    try {
      const moved = await updateSession(session.id, { workspace });
      setSessions((list) => list.map((item) => (item.id === moved.id ? moved : item)));
      setTreeKey((value) => value + 1);
      setSendError("");
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "没有移到这个文件夹");
    }
  }

  async function transferToEditor(session: Session) {
    setCtxMenu(null);
    try {
      const moved = await updateSession(session.id, { surface: "editor" });
      setSessions((list) => list.map((item) => (item.id === moved.id ? moved : item)));
      const agentRest = sessions.filter((item) => item.id !== moved.id && (item.surface ?? "agent") !== "editor");
      activeBySurface.current.editor = moved.id;
      activeBySurface.current.agent = agentRest[0]?.id ?? null;
      setActiveId(moved.id);
      setLayout("editor");
      setPage("chat");
      setSideOpen(true);
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "没有迁移过去");
    }
  }

  async function switchWorkspace(path: string) {
    if (!path || path === config?.workspace) return;
    const previous = config;
    setConfig((current) => (current ? { ...current, workspace: path } : current));
    try {
      const next = await saveConfig({ workspace: path });
      setConfig(next);
      rememberWorkspace(path);
      setTreeKey((value) => value + 1);
    } catch (error) {
      if (previous) setConfig(previous);
      setSendError(error instanceof Error ? error.message : "工作区没有切换");
    }
  }

  async function openWorkspace(
    path: string,
    options: { saved?: boolean; fresh?: boolean } = {},
  ) {
    if (!path) return;
    if (!options.saved && config?.workspace !== path) {
      const previous = config;
      setConfig((current) => (current ? { ...current, workspace: path } : current));
      try {
        const next = await saveConfig({ workspace: path });
        setConfig(next);
        rememberWorkspace(path);
        setTreeKey((value) => value + 1);
      } catch (error) {
        if (previous) setConfig(previous);
        setSendError(error instanceof Error ? error.message : "工作区没有切换");
        return;
      }
    }
    const surface = layout === "editor" ? "editor" : "agent";
    const inWorkspace = sessions
      .filter((item) => (item.surface ?? "agent") === surface && samePath(item.workspace || "", path))
      .sort((a, b) => b.updatedAt - a.updatedAt);
    if (!options.fresh && inWorkspace.length > 0) {
      const target = inWorkspace[0];
      activeBySurface.current[surface] = target.id;
      setActiveId(target.id);
      setPage("chat");
      return;
    }
    try {
      const created = await createSession(surface, path);
      setSessions((list) => [created, ...list]);
      activeBySurface.current[surface] = created.id;
      setActiveId(created.id);
      setPage("chat");
      setSendError("");
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "新会话没有建起来");
    }
  }

  async function remove(session: Session) {
    if (session.status === "running" || session.status === "attention") return;
    if (armedDelete !== session.id) {
      setArmedDelete(session.id);
      return;
    }
    setArmedDelete(null);
    try {
      await deleteSession(session.id);
      delete draftStore.current[session.id];
      try {
        localStorage.setItem("run-lite-drafts", JSON.stringify(draftStore.current));
      } catch {
        // 忽略
      }
      const rest = sessions.filter((item) => item.id !== session.id);
      if (rest.length === 0) {
        const created = await createSession(layout === "editor" ? "editor" : "agent", config?.workspace);
        setSessions([created]);
        setActiveId(created.id);
      } else {
        setSessions(rest);
        if (activeId === session.id) setActiveId(rest[0].id);
      }
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "删不掉这个会话");
    }
  }

  async function commitTitle() {
    if (skipTitle.current) {
      skipTitle.current = false;
      setEditingTitle(false);
      return;
    }
    const title = titleDraft.trim().slice(0, 40);
    const id = activeId;
    const previous = active?.title;
    setEditingTitle(false);
    if (!id || !title || title === previous) return;
    try {
      replaceSession(await renameSession(id, title));
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "标题没有保存");
    }
  }

  function toggleFold(workspace: string) {
    // 点别的工作区：切过去并展开；点当前这条：只收放。
    if (workspace && workspace !== config?.workspace) {
      void switchWorkspace(workspace);
      setFolded((current) => {
        if (!current.has(workspace)) return current;
        const next = new Set(current);
        next.delete(workspace);
        localStorage.setItem("run-lite-folded-ws", JSON.stringify([...next]));
        return next;
      });
      return;
    }
    setFolded((current) => {
      const next = new Set(current);
      if (next.has(workspace)) next.delete(workspace);
      else next.add(workspace);
      localStorage.setItem("run-lite-folded-ws", JSON.stringify([...next]));
      return next;
    });
  }

  function dragGrip(event: ReactPointerEvent, which: "left" | "right") {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = which === "left" ? sideW : dockW;
    let latest = startWidth;
    const move = (moveEvent: PointerEvent) => {
      const delta = which === "left" ? moveEvent.clientX - startX : startX - moveEvent.clientX;
      const min = which === "left" ? 320 : 260;
      const max = which === "left" ? 440 : 560;
      latest = Math.round(Math.min(max, Math.max(min, startWidth + delta)));
      if (which === "left") setSideW(latest);
      else setDockW(latest);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      localStorage.setItem(which === "left" ? "run-lite-side-w" : "run-lite-dock-w", String(latest));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
  }

  function dragEditorGrip(event: ReactPointerEvent, which: "tree" | "agent") {
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = which === "tree" ? treeW : agentW;
    const total = (document.querySelector(".work") as HTMLElement | null)?.clientWidth ?? window.innerWidth;
    const other = which === "tree" ? agentW : treeW;
    const min = which === "tree" ? 160 : 460;
    const max = Math.max(min, Math.min(which === "tree" ? 620 : 1000, total - other - 360));
    let latest = startWidth;
    const move = (moveEvent: PointerEvent) => {
      const delta = which === "tree" ? moveEvent.clientX - startX : startX - moveEvent.clientX;
      latest = Math.round(Math.min(max, Math.max(min, startWidth + delta)));
      if (which === "tree") setTreeW(latest);
      else setAgentW(latest);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      localStorage.setItem(which === "tree" ? "run-lite-tree-w" : "run-lite-agent-w", String(latest));
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up, { once: true });
  }

  function startRename(session: Session) {
    setArmedDelete(null);
    setRenaming(session.id);
    setRenameDraft(session.title);
  }

  async function commitRename() {
    const id = renaming;
    const title = renameDraft.trim().slice(0, 40);
    const previous = sessions.find((item) => item.id === id)?.title;
    setRenaming(null);
    if (!id || !title || title === previous) return;
    try {
      replaceSession(await renameSession(id, title));
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "标题没有保存");
    }
  }

  function grow(el: HTMLTextAreaElement) {
    el.style.height = "auto";
    el.style.height = `${Math.min(Math.max(el.scrollHeight, 46), 160)}px`;
  }

  function foldLive(sessionId: string, status: SessionStatus) {
    const liveNow = getLive(sessionId);
    setSessions((list) =>
      list.map((session) => {
        if (session.id !== sessionId) return session;
        if (!liveNow) {
          const stuck = session.status === "running" || session.status === "attention";
          return stuck ? { ...session, status } : session;
        }
        const tools = liveNow.tools.map((tool) =>
          tool.state === "need_approval" || tool.state === "running"
            ? { ...tool, state: "denied" as const, summary: status === "idle" ? "已停止" : tool.summary }
            : tool,
        );
        const messages = session.messages.some((message) => message.id === liveNow.assistantId)
          ? session.messages.map((message) =>
              message.id === liveNow.assistantId
                ? { ...message, content: liveNow.text, thinking: liveNow.thinking, tools }
                : message,
            )
          : [
              ...session.messages,
              { id: liveNow.assistantId, role: "assistant" as const, content: liveNow.text, thinking: liveNow.thinking, tools },
            ];
        return { ...session, status, messages };
      }),
    );
    if (turns.current[sessionId]) turns.current[sessionId].endedAt = Date.now();
    clearLive(sessionId);
  }

  function removeUpload(id: string) {
    setUploads((list) => list.filter((item) => item.id !== id));
  }

  async function addFiles(list: FileList | File[] | null) {
    const picked = Array.from(list ?? []).filter(Boolean);
    if (!picked.length) return;
    setAttachBusy(true);
    setSendError("");
    try {
      const added: Attachment[] = [];
      for (const file of picked) {
        if (!file.size) continue;
        if (file.size > 40 * 1024 * 1024) {
          setSendError(`${file.name} 超过 40 MB，没有加上。`);
          continue;
        }
        try {
          added.push(await uploadFile(file));
        } catch (error) {
          setSendError(error instanceof Error ? error.message : `${file.name} 没有加上`);
        }
      }
      if (added.length) setUploads((current) => [...current, ...added].slice(0, 12));
    } finally {
      setAttachBusy(false);
    }
  }

  // 一条会话事件：自己发的流和后台长连接共用，正文/思考/工具卡片只维护一份。
  function applyEvent(sessionId: string, event: string, data: Record<string, unknown>) {
    if (event === "started") {
      turns.current[sessionId] = { startedAt: Date.now(), endedAt: 0 };
      gen.current[sessionId] = { last: 0, active: 0, ms: 0, prompt: 0, completion: 0, cacheHit: 0, cacheWrite: 0 };
      begin(sessionId, String(data.assistantId));
      replaceSession(data.session as Session);
    } else if (event === "token") {
      markGen(sessionId);
      appendText(sessionId, String(data.text ?? ""));
    } else if (event === "think") {
      markGen(sessionId);
      appendThink(sessionId, String(data.text ?? ""));
    } else if (event === "tool") {
      upsertTool(sessionId, data as unknown as ToolCard);
    } else if (event === "subagent") {
      const payload = data as unknown as SubagentRun & { toolId?: string; text?: string };
      if (payload.id && payload.task) {
        setSessions((list) =>
          list.map((session) =>
            session.id === sessionId ? { ...session, subagents: mergeAgent(session.subagents ?? [], payload) } : session,
          ),
        );
      }
      const liveNow = getLive(sessionId);
      const tool = liveNow?.tools.find((item) => item.id === payload.toolId);
      if (tool) upsertTool(sessionId, { ...tool, detail: String(payload.text ?? payload.detail ?? "") });
    } else if (event === "goal") {
      const goal = data as unknown as Goal;
      setSessions((list) => list.map((session) => (session.id === sessionId ? { ...session, goal } : session)));
    } else if (event === "context") {
      const view = data as unknown as ContextView;
      setSessions((list) => list.map((session) => (session.id === sessionId ? { ...session, context: view } : session)));
    } else if (event === "plan") {
      const steps = data.steps as PlanStep[];
      setSessions((list) => list.map((session) => (session.id === sessionId ? { ...session, plan: steps } : session)));
    } else if (event === "todos") {
      const todos = data.todos as Todo[];
      setSessions((list) => list.map((session) => (session.id === sessionId ? { ...session, todos } : session)));
    } else if (event === "question") {
      if (sessionId !== activeIdRef.current) return;
      const pending = data as unknown as PendingQuestion;
      setQuestion(pending.done ? null : pending);
    } else if (event === "usage") {
      const lastUsage = data as unknown as TurnUsage;
      const track = gen.current[sessionId];
      if (track) {
        track.ms += Math.max(0, Number(lastUsage.ms ?? 0));
        track.prompt += Math.max(0, Number(lastUsage.prompt ?? 0));
        track.completion += Math.max(0, Number(lastUsage.completion ?? 0));
        track.cacheHit += Math.max(0, Number(lastUsage.cacheHit ?? 0));
        track.cacheWrite += Math.max(0, Number(lastUsage.cacheWrite ?? 0));
      }
      setSessions((list) =>
        list.map((session) => (session.id === sessionId ? { ...session, lastUsage } : session)),
      );
    } else if (event === "status") {
      const status = data.status as SessionStatus;
      setSessions((list) => list.map((session) => (session.id === sessionId ? { ...session, status } : session)));
    } else if (event === "warning") {
      const warning = data as unknown as SessionWarning;
      setSessions((list) =>
        list.map((session) =>
          session.id === sessionId
            ? {
                ...session,
                lastWarning: warning,
                warnings: [...(session.warnings ?? []), warning].slice(-20),
              }
            : session,
        ),
      );
      setSendError("");
    } else if (event === "error") {
      if (sessionId !== activeIdRef.current) return;
      setSendError(String(data.message ?? "运行失败"));
    } else if (event === "done") {
      if (turns.current[sessionId]) turns.current[sessionId].endedAt = Date.now();
      clearLive(sessionId);
      replaceSession(data.session as Session);
      void refreshUsage();
    }
  }

  async function send(text = draft) {
    const content = text.trim();
    const outgoing = uploads;
    if (!activeId || (!content && outgoing.length === 0) || busy) return;
    const sessionId = activeId;
    draftStore.current[sessionId] = "";
    const optimistic: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content,
      tools: [],
      ...(outgoing.length ? { attachments: outgoing } : {}),
    };
    const controller = new AbortController();
    // 每个会话各自一条流；切换会话不会动到别人的控制器。
    controllers.current.set(sessionId, controller);
    setDraft("");
    setUploads([]);
    setSendError("");
    setQuestion(null);
    if (boxRef.current) boxRef.current.style.height = "auto";
    setSessions((list) =>
      list.map((session) =>
        session.id === sessionId ? { ...session, messages: [...session.messages, optimistic], status: "running" } : session,
      ),
    );
    stickRef.current = true;
    let started = false;
    driving.current.add(sessionId);
    try {
      await streamMessage(
        sessionId,
        content,
        mode,
        (event, data) => {
          if (event === "started") started = true;
          applyEvent(sessionId, event, data);
        },
        controller.signal,
        outgoing.map((file) => file.id),
        drive,
      );
    } catch (error) {
      const aborted = error instanceof DOMException && error.name === "AbortError";
      if (!started) {
        setSessions((list) =>
          list.map((session) =>
            session.id === sessionId
              ? { ...session, status: "idle", messages: session.messages.filter((message) => message.id !== optimistic.id) }
              : session,
          ),
        );
        setDraft(content);
        if (outgoing.length) setUploads((list) => [...outgoing, ...list]);
      } else {
        foldLive(sessionId, aborted ? "idle" : "error");
      }
      if (aborted) {
        // 服务端要先处理 SSE 关闭再写中断原因，稍等再拉会话，避免读到旧的 running。
        window.setTimeout(() => {
          void listSessions()
            .then((list) => {
              const next = list.find((item) => item.id === sessionId);
              if (next) replaceSession(next);
            })
            .catch(() => {});
        }, 700);
      }
      if (!aborted) setSendError(error instanceof Error ? error.message : "发送失败");
    } finally {
      driving.current.delete(sessionId);
      if (controllers.current.get(sessionId) === controller) controllers.current.delete(sessionId);
    }
  }

  function stop() {
    if (activeId) controllers.current.get(activeId)?.abort();
  }

  async function onDecide(approved: boolean, remember = false) {
    const tool = live?.tools.find((item) => item.state === "need_approval");
    if (!activeId || !tool || deciding) return;
    setDeciding(true);
    try {
      await decide(activeId, tool.id, approved, remember);
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "无法提交批准");
    } finally {
      setDeciding(false);
    }
  }

  async function copyText(id: string, text: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((current) => (current === id ? null : current)), 1200);
    } catch {
      setSendError("复制没有成功");
    }
  }

  function openPicker(add: boolean) {
    setPickerAdd(add);
    setPicker(true);
  }

  async function removeWorkspaceRoot(target: string) {
    const current = config?.workspaces?.length ? config.workspaces : config ? [config.workspace] : [];
    const next = current.filter((item) => item !== target);
    if (next.length === current.length || !next.length) return;
    try {
      const saved = await saveConfig({ workspaces: next });
      setConfig(saved);
      setTreeKey((value) => value + 1);
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "拿不掉这个文件夹");
    }
  }

  async function openFile(rel: string) {
    setPage("chat");
    setDock("code");
    if (files.some((file) => file.path === rel)) {
      setActiveFile(rel);
      return;
    }
    const kind = kindOf(rel);
    if (kind !== "text") {
      // 图片、视频、PDF、Office 都不往编辑器里塞，直接把原始地址交给预览。
      setFiles((current) => [...current, { path: rel, kind, url: rawUrl(rel) }]);
      setActiveFile(rel);
      return;
    }
    try {
      const file = await readFile(rel);
      setFiles((current) =>
        current.some((item) => item.path === rel)
          ? current
          : [...current, { path: rel, kind: "text", text: file.text, saved: file.text }],
      );
      setActiveFile(rel);
    } catch (error) {
      // 看着像文本其实是二进制时，退回到「用系统程序打开」，并留下真正的原因。
      const note = error instanceof Error ? error.message : "读不了这个文件。";
      setFiles((current) => [...current, { path: rel, kind: "binary", url: rawUrl(rel), note }]);
      setActiveFile(rel);
      if (error instanceof Error && !/二进制|不是纯文本/.test(error.message)) setSendError(error.message);
    }
  }

  function openSearch() {
    setPage("chat");
    if (layout !== "editor") {
      setLayout("editor");
      setSideOpen(true);
    }
    window.setTimeout(
      () => window.dispatchEvent(new CustomEvent("runlite:quick-open")),
      layout === "editor" ? 40 : 140,
    );
  }

  async function openWithSystem(file: OpenFile) {
    try {
      if (file.kind === "web") await openExternal({ href: file.url });
      else await openExternal({ path: file.path });
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "没有打开成功");
    }
  }

  async function openPathWithSystem(rel: string) {
    try {
      await openExternal({ path: rel });
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "没有打开成功");
    }
  }

  function editFile(path: string, text: string) {
    setFiles((current) => current.map((file) => (file.path === path ? { ...file, text } : file)));
  }

  async function saveFile(path: string) {
    const target = files.find((file) => file.path === path);
    if (!target || target.kind !== "text") return;
    const text = target.text ?? "";
    try {
      await writeFile(path, text);
      setFiles((current) => current.map((file) => (file.path === path ? { ...file, saved: text } : file)));
      setTreeKey((value) => value + 1);
    } catch (error) {
      setSendError(error instanceof Error ? error.message : "保存没有成功");
    }
  }

  function closeFile(path: string) {
    setFiles((current) => current.filter((file) => file.path !== path));
    setActiveFile((current) => {
      if (current !== path) return current;
      const rest = files.filter((file) => file.path !== path);
      return rest[0]?.path ?? null;
    });
  }

  function insertRead(rel: string) {
    setDraft(`读取 \`${rel}\``);
    setPage("chat");
    requestAnimationFrame(() => {
      if (boxRef.current) {
        grow(boxRef.current);
        boxRef.current.focus();
      }
    });
  }

  const hiddenId = live?.running ? live.assistantId : "";
  const visible = (active?.messages ?? []).filter((message) => message.id !== hiddenId);
  const filtered = agentSessions.filter((session) => session.title.toLowerCase().includes(query.trim().toLowerCase()));
  const workspaceRoots = useMemo(
    () =>
      (config?.workspaces?.length ? config.workspaces : config ? [config.workspace] : []).map((path) => ({
        path,
        name: shortName(path),
      })),
    [config?.workspaces, config?.workspace],
  );
  const home = !booting && !bootError && visible.length === 0 && !live?.running;

  useEffect(() => {
    if (wasHome.current && !home) boxRef.current?.focus();
    wasHome.current = home;
  }, [home]);

  activeIdRef.current = activeId;

  // 当前会话 + 正在跑/等批准的会话各挂一条长连接：QQ 那边的回合、别的窗口的回合都能即时看到。
  const hubRef = useRef<Map<string, () => void>>(new Map());
  const applyRef = useRef(applyEvent);
  applyRef.current = applyEvent;
  useEffect(() => {
    const wanted = new Set<string>();
    if (activeId) wanted.add(activeId);
    for (const item of sessions) {
      if (item.status === "running" || item.status === "attention") wanted.add(item.id);
    }
    for (const [id, close] of hubRef.current) {
      if (!wanted.has(id)) {
        close();
        hubRef.current.delete(id);
      }
    }
    for (const id of wanted) {
      if (hubRef.current.has(id)) continue;
      hubRef.current.set(
        id,
        sessionStream(id, (event, data) => {
          if (event === "hello") {
            const incoming = data.session as Session | undefined;
            if (!incoming) return;
            replaceSession(incoming);
            // 中途订阅：这轮已经在跑了，把活动区接上，别等下一句才显示。
            if (incoming.status === "running" && !getLive(incoming.id)) {
              const last = [...incoming.messages].reverse().find((message) => message.role === "assistant");
              if (last) begin(incoming.id, last.id);
            }
            return;
          }
          // 自己发的 POST 流正在处理这条会话，别重复应用。
          if (driving.current.has(id)) return;
          applyRef.current(id, event, data);
        }),
      );
    }
  }, [activeId, sessions]);

  useEffect(
    () => () => {
      for (const close of hubRef.current.values()) close();
      hubRef.current.clear();
    },
    [],
  );

  // 侧栏兜底轮询：QQ 新开的会话、错过的收尾都能自己冒出来。
  useEffect(() => {
    const timer = window.setInterval(async () => {
      if (document.hidden) return;
      try {
        const listed = await listSessions();
        setSessions((current) => {
          const known = new Set(current.map((item) => item.id));
          const fresh = listed.filter((item) => !known.has(item.id));
          const merged = current.map((item) => {
            const next = listed.find((entry) => entry.id === item.id);
            if (!next) return item;
            if (driving.current.has(item.id) || getLive(item.id)) {
              // 本地正在跑：正文等 done 事件，这里只纠正状态和标题。
              return item.status === next.status && item.title === next.title && item.updatedAt === next.updatedAt
                ? item
                : { ...item, status: next.status, title: next.title, updatedAt: next.updatedAt };
            }
            return next;
          });
          return [...fresh, ...merged];
        });
      } catch {
        // 轮询失败不打扰用户，下一轮再试。
      }
    }, 4000);
    return () => window.clearInterval(timer);
  }, []);

  const composer = (
    <form
      className="composer"
      data-dragging={dragging ? "true" : "false"}
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
      onDragOver={(event) => {
        event.preventDefault();
        setDragging(true);
      }}
      onDragLeave={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDragging(false);
      }}
      onDrop={(event) => {
        event.preventDefault();
        setDragging(false);
        void addFiles(event.dataTransfer.files);
      }}
    >
      {uploads.length > 0 && (
        <div className="attachments">
          {uploads.map((file) => (
            <span className="attachment-chip" key={file.id}>
              {file.kind === "image" ? (
                <img src={file.url} alt={file.name} />
              ) : (
                <i className="attachment-dot" data-kind={file.kind} aria-hidden />
              )}
              <b title={file.name}>{file.name}</b>
              <small>{sizeText(file.size)}</small>
              <button type="button" aria-label={`移除 ${file.name}`} onClick={() => removeUpload(file.id)}>
                ×
              </button>
            </span>
          ))}
        </div>
      )}
      <textarea
        ref={boxRef}
        rows={2}
        value={draft}
        placeholder="今天想做点什么"
        disabled={booting || busy}
        onChange={(event) => {
          setDraft(event.target.value);
          grow(event.target);
        }}
        onPaste={(event) => {
          const dropped = Array.from(event.clipboardData?.files ?? []);
          if (dropped.length) {
            event.preventDefault();
            void addFiles(dropped);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter" && !event.shiftKey) {
            event.preventDefault();
            void send();
          }
        }}
      />
      <div className="composer-bar">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          onChange={(event) => {
            void addFiles(event.target.files);
            event.target.value = "";
          }}
        />
        <button
          className="hint attach"
          type="button"
          disabled={attachBusy}
          title="添加文件或图片（也可以拖进来，或直接粘贴）"
          aria-label="添加文件或图片"
          onClick={() => fileInputRef.current?.click()}
        >
          {attachBusy ? "…" : "＋"}
        </button>
        <div className="mode-wrap" ref={modeWrapRef}>
          <button
            className="hint mode-trigger"
            type="button"
            aria-expanded={modeOpen}
            aria-label={`运行模式：${modes.find(([value]) => value === mode)?.[1] ?? mode}`}
            title="运行模式"
            onClick={() => {
              setModelOpen(false);
              setDepthOpen(false);
              setDriveOpen(false);
              setModeOpen((value) => !value);
            }}
          >
            {modes.find(([value]) => value === mode)?.[1] ?? mode}
          </button>
          {modeOpen && (
            <div className="mode-pop" role="dialog" aria-label="运行模式">
              {(
                [
                  ["ask", "询问"],
                  ["approve", "批准"],
                  ["auto", "自动"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={mode === value}
                  onClick={() => {
                    setMode(value);
                    setModeOpen(false);
                  }}
                >
                  <strong>{label}</strong>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="drive-wrap" ref={driveWrapRef}>
          <button
            className="hint drive-trigger"
            type="button"
            data-drive={drive}
            aria-expanded={driveOpen}
            aria-label={`工作模式：${drives.find(([value]) => value === drive)?.[1] ?? drive}`}
            title="工作模式：决定这一轮说完之后要不要自己接着做"
            onClick={() => {
              setModelOpen(false);
              setDepthOpen(false);
              setModeOpen(false);
              setDriveOpen((value) => !value);
            }}
          >
            {drives.find(([value]) => value === drive)?.[1] ?? drive}
          </button>
          {driveOpen && (
            <div className="mode-pop drive-pop" role="dialog" aria-label="工作模式">
              {drives.map(([value, label, tip]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={drive === value}
                  onClick={() => {
                    setDrive(value);
                    setDriveOpen(false);
                  }}
                >
                  <strong>{label}</strong>
                  <small>{tip}</small>
                </button>
              ))}
            </div>
          )}
        </div>
        <div className="model-wrap" ref={modelWrapRef}>
          <button
            className="hint model"
            type="button"
            title={config ? `${config.providerLabel} · 窗口约 ${config.contextLimit}` : undefined}
            aria-expanded={modelOpen}
            onClick={() => {
              if (!config) return;
              setDepthOpen(false);
              setDriveOpen(false);
              setModelOpen((value) => !value);
            }}
          >
            {config?.hasKey ? config.wireModel : "未接模型"}
          </button>
          {modelOpen && config && (
            <div className="model-pop" role="dialog" aria-label="模型与思考深度">
              <div className="mp-head">
                <strong>模型</strong>
                <button
                  type="button"
                  className="mp-manage"
                  onClick={() => {
                    setModelOpen(false);
                    setSettingsSection("model");
                    setPage("settings");
                  }}
                >
                  管理
                </button>
              </div>
              <div className="mp-list">
                {Object.values(config.providers ?? {}).map((provider) => {
                  const active = provider.id === config.activeProvider;
                  const list = provider.choices.length ? provider.choices : provider.model ? [provider.model] : [];
                  return (
                    <div className="mp-group" key={provider.id}>
                      <div className="mp-group-head">
                        <span>{provider.name}</span>
                        {active && <i>当前</i>}
                      </div>
                      {list.length === 0 && <span className="mp-empty">还没有模型</span>}
                      {list.map((id) => (
                        <button
                          key={`${provider.id}:${id}`}
                          type="button"
                          className="mp-model"
                          data-active={active && id === config.model ? "true" : "false"}
                          onClick={() => void chooseModel(id, provider.id)}
                        >
                          <span>{id}</span>
                          {active && id === config.model && <i>使用中</i>}
                        </button>
                      ))}
                    </div>
                  );
                })}
                {Object.keys(config.providers ?? {}).length === 0 &&
                  (config.modelChoices.length ? config.modelChoices : [config.model]).map((id) => (
                    <button
                      key={id}
                      type="button"
                      className="mp-model"
                      data-active={id === config.model ? "true" : "false"}
                      onClick={() => void chooseModel(id)}
                    >
                      <span>{id}</span>
                      {id === config.model && <i>使用中</i>}
                    </button>
                  ))}
              </div>
            </div>
          )}
        </div>
        <div className="depth-wrap" ref={depthWrapRef}>
          <button
            className="hint depth"
            type="button"
            aria-expanded={depthOpen}
            title="选择思考深度"
            onClick={() => {
              setModelOpen(false);
              setDepthOpen((value) => !value);
            }}
          >
            {config?.thinkingAuto
              ? "Auto"
              : config?.thinking === false
                ? "Off"
                : (effortLabels[config?.effort ?? ""] ?? "Medium")}
          </button>
          {depthOpen && (() => {
            const options = [
              { value: "auto", label: "Auto", short: "Auto", note: "Follow model" },
              { value: "off", label: "Off", short: "Off", note: "No thinking" },
              { value: "none", label: "None", short: "None", note: "Fastest" },
              { value: "low", label: "Low", short: "Low", note: "Light" },
              { value: "medium", label: "Medium", short: "Med", note: "Balanced" },
              { value: "high", label: "High", short: "High", note: "Strong" },
              { value: "xhigh", label: "XHigh", short: "XH", note: "Very deep" },
              { value: "max", label: "Max", short: "Max", note: "Maximum reasoning" },
            ] as const;
            const last = options.length - 1;
            const current = config ? (config.thinkingAuto ? "auto" : config.thinking === false ? "off" : config.effort ?? "medium") : "auto";
            const index = Math.max(0, options.findIndex((item) => item.value === current));
            return (
              <div className={`depth-pop${index === last ? " is-max" : ""}`} role="dialog" aria-label="思考深度">
                <div className="depth-current">
                  <strong>{options[index].label}</strong>
                  <small>{options[index].note}</small>
                </div>
                <div className={`depth-slider${index === last ? " is-max" : ""}`}>
                  <span className="depth-track" aria-hidden="true">
                    <i className="depth-fill" style={{ width: `${(index / last) * 100}%` }} />
                  </span>
                  <span className="depth-knob" style={{ left: `${(index / last) * 100}%` }} aria-hidden="true" />
                  <input
                    className="depth-range"
                    type="range"
                    min={0}
                    max={last}
                    step={1}
                    value={index}
                    aria-label="思考深度"
                    onChange={(event) => void chooseDepth(options[Number(event.target.value)].value)}
                  />
                </div>
                <div className="depth-ticks">
                  {options.map((item, at) => (
                    <span key={item.value} data-on={at === index ? "true" : "false"}>
                      {item.short}
                    </span>
                  ))}
                </div>
                {config?.provider === "openai" && !/^(o[1-9]|gpt-5)/i.test(config.wireModel ?? "") && (
                  <small className="depth-note">这个模型不接受推理档位，调了也不会改变请求；换 o 系列或 gpt-5 才生效。</small>
                )}
                <TemperatureControl value={config?.temperature ?? null} onCommit={chooseTemperature} />
              </div>
            );
          })()}
        </div>
        {active && (
          <StatsMeter
            session={active}
            startedAt={turn?.startedAt}
            endedAt={turn?.endedAt}
            genMs={gen.current[active.id]?.active}
            turnUsage={gen.current[active.id]}
            onOpenUsage={() => {
              setSettingsSection("usage");
              setPage("settings");
            }}
          />
        )}
        {config && (
          <div className="bar-right">
            {active ? (
              <button
                className="chip workspace"
                type="button"
                data-qq={active.channel === "qq" ? "true" : "false"}
                title={
                  active.channel === "qq"
                    ? `QQ-Lite · ${active.qqUser ? `号 ${active.qqUser}` : "QQ"}\n这个对话的文件放在 ${active.workspace || config.workspace}\n点一下，给这个对话单独换个文件夹`
                    : `${active.workspace || config.workspace}\n这个对话的文件放在这里\n点一下，给这个对话单独换个文件夹`
                }
                onClick={() => setPickerMove(active)}
              >
                <span className="chip-dot" aria-hidden />
                {active.channel === "qq" ? "QQ-Lite" : shortName(active.workspace || config.workspace)}
              </button>
            ) : (
              <button
                className="chip workspace"
                type="button"
                title={`新对话默认放在 ${config.workspace}\n点一下换默认文件夹`}
                onClick={() => setPickerDefault(true)}
              >
                <span className="chip-dot" aria-hidden />
                {shortName(config.workspace)}
              </button>
            )}
          </div>
        )}
        <button
          className="send"
          type={busy ? "button" : "submit"}
          aria-label={busy ? "停止" : "发送"}
          disabled={!busy && (booting || !draft.trim())}
          onClick={busy ? stop : undefined}
        >
          {busy ? <StopIcon /> : <ArrowIcon />}
        </button>
      </div>
    </form>
  );

  return (
    <div
      className="app"
      data-side={sideOpen ? "open" : "closed"}
      data-dock={page === "chat" && !home && dock ? "open" : "closed"}
      data-page={page}
      data-layout={layout}
      data-maximized={maximized ? "true" : "false"}
      data-view-focus={viewFocus ? "true" : "false"}
      style={
        {
          "--side-w": `${sideW}px`,
          "--dock-w": `${dockW}px`,
          "--tree-w": `${treeW}px`,
          "--agent-w": `${agentW}px`,
          "--wm-left": wordmarkLeft === null ? undefined : `${wordmarkLeft}px`,
        } as CSSProperties
      }
    >
      <TitleBar
        onToggleSide={() => setSideOpen((open) => !open)}
        onToggleLayout={() => switchLayout(layout === "chat" ? "editor" : "chat")}
        layout={layout}
        sideOpen={sideOpen}
      />
      {warning && active ? (
        <div className="warn-bar" data-kind={warning.kind} role="alert">
          <i className="warn-ic" aria-hidden>!</i>
          <div className="warn-copy">
            <strong>{warningTitle(warning.kind)}</strong>
            <span>{warning.message}</span>
          </div>
          <div className="warn-actions">
            {warning.kind === "auth" ? (
              <button
                type="button"
                className="primary"
                onClick={() => {
                  setDismissedWarning(warning.id);
                  setSettingsSection("model");
                  setPage("settings");
                }}
              >
                去设置
              </button>
            ) : null}
            {warning.kind === "aborted" || warning.kind === "runtime" ? (
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  setDismissedWarning(warning.id);
                  void send("继续上次中断的任务，从断点接着做。");
                }}
              >
                继续
              </button>
            ) : null}
            {warning.kind !== "auth" && warning.kind !== "aborted" ? (
              <button
                type="button"
                className="ghost"
                onClick={() => {
                  const last = [...active.messages].reverse().find((message) => message.role === "user");
                  if (!last) return;
                  setDismissedWarning(warning.id);
                  void send(last.content);
                }}
              >
                重试
              </button>
            ) : null}
            <button type="button" className="warn-close" aria-label="关闭提醒" onClick={() => setDismissedWarning(warning.id)}>
              ×
            </button>
          </div>
        </div>
      ) : null}
      {notice ? (
        <div className="notice-bar" role="status">
          <i aria-hidden>⟳</i>
          <span>{notice}</span>
        </div>
      ) : null}
      <div className="work">
        {!sideOpen && (
          <button
            className="side-reopen-btn"
            type="button"
            title="展开侧栏"
            aria-label="展开侧栏"
            onClick={() => setSideOpen(true)}
          >
            <PanelIcon />
          </button>
        )}
        <div className="grip" data-grip="left" role="separator" aria-label="调整侧栏宽度" onPointerDown={(event) => dragGrip(event, "left")} />
        <div className="grip" data-grip="right" role="separator" aria-label="调整工作台宽度" onPointerDown={(event) => dragGrip(event, "right")} />
        {layout === "editor" && (
          <>
            <div className="grip" data-grip="tree" role="separator" aria-label="调整文件夹宽度" onPointerDown={(event) => dragEditorGrip(event, "tree")} />
            <div className="grip" data-grip="agent" role="separator" aria-label="调整 Agent 宽度" onPointerDown={(event) => dragEditorGrip(event, "agent")} />
          </>
        )}
        <aside className="sidebar" inert={sideOpen ? undefined : true} aria-label="侧栏">
          <div className="side-brand">
            <div className="sess-rainbow" aria-hidden="true">
              {Array.from({ length: 26 }, (_, index) => (
                <i key={index} style={{ "--i": index } as CSSProperties} />
              ))}
            </div>
          </div>
          {layout === "editor" ? (
            <div className="editor-tree">
              <div className="sessions-head">
                <span className="section-label">文件夹</span>
                <button
                  className="side-panel-btn"
                  type="button"
                  title="收起侧栏"
                  aria-label="收起侧栏"
                  onClick={() => setSideOpen(false)}
                >
                  <PanelIcon />
                </button>
              </div>
              <div className="editor-convo">
                <select
                  value={activeId ?? ""}
                  aria-label="编辑器对话"
                  onChange={(event) => {
                    const id = event.target.value;
                    if (id === "__new") {
                      void create("editor");
                      return;
                    }
                    const target = sessions.find((item) => item.id === id);
                    if (target) select(target);
                  }}
                >
                  {editorSessions.length === 0 && <option value="">还没有对话</option>}
                  {editorSessions.map((session) => (
                    <option key={session.id} value={session.id}>
                      {session.title}
                    </option>
                  ))}
                  <option value="__new">＋ 新对话</option>
                </select>
              </div>
              {config ? (
                <div className="editor-tree-body">
                  <WorkspaceTree
                    roots={workspaceRoots}
                    refreshKey={treeKey}
                    onOpen={(abs) => void openFile(abs)}
                    onPick={insertRead}
                    onAdd={() => openPicker(true)}
                    onRemove={(target) => void removeWorkspaceRoot(target)}
                    onRefresh={() => setTreeKey((value) => value + 1)}
                    dotColorOf={(target) => workspaceColor(target)}
                  />
                </div>
              ) : (
                <p className="dock-empty">正在打开工作区</p>
              )}
            </div>
          ) : (
          <div className="sessions-block">
              <div className="sessions-head">
                <span className="section-label">会话</span>
                <div className="sessions-acts">
                  <button className="sess-new" type="button" onClick={() => void create()}>
                    <i aria-hidden>＋</i>
                    <span>新对话</span>
                  </button>
                  <button
                    className="sess-ws"
                    type="button"
                    title="挂载一个文件夹"
                    aria-label="挂载一个文件夹"
                    onClick={() => {
                      setPickerAdd(true);
                      setPicker(true);
                    }}
                  >
                    <svg viewBox="0 0 24 24" aria-hidden="true">
                      <path
                        d="M4.5 4.9h4.3l1.8 2h6.8a2 2 0 0 1 2 2v3.4H2.5V6.9a2 2 0 0 1 2-2Z"
                        fill="currentColor"
                        opacity="0.42"
                      />
                      <path d="M2.5 9.6h.1l1.8 2h8.4l1.9-2h4.9a2 2 0 0 1 2 2v6.3a2 2 0 0 1-2 2H4.5a2 2 0 0 1-2-2Z" fill="currentColor" />
                    </svg>
                  </button>
                </div>
                <button
                  className="side-panel-btn"
                  type="button"
                  title="收起侧栏"
                  aria-label="收起侧栏"
                  onClick={() => setSideOpen(false)}
                >
                  <PanelIcon />
                </button>
              </div>
            <label className="sess-search">
              <svg className="sess-search-icon" viewBox="0 0 16 16" aria-hidden="true">
                <circle cx="7" cy="7" r="4.3" fill="none" stroke="currentColor" strokeWidth="1.5" />
                <path d="M10.3 10.3 13.3 13.3" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
              </svg>
              <input
                value={query}
                placeholder="搜索会话"
                aria-label="搜索会话"
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
            <div className="session-scroll mini">
              {groupSessions(filtered, config?.qq?.workspace ?? "").map((group) => (
                <section className="ws-group" key={group.key}>
                  <div className="ws-head-row">
                  <button
                    type="button"
                    className="ws-head"
                    data-current={!group.qq && samePath(group.workspace, config?.workspace ?? "") ? "true" : "false"}
                    data-open={folded.has(group.key) ? "false" : "true"}
                    aria-expanded={!folded.has(group.key)}
                    title={`${group.workspace || "未关联工作区"}${group.missing ? "（这个文件夹已经不在了）" : ""}`}
                    onClick={() => toggleFold(group.key)}
                  >
                    {group.qq ? (
                      <QqMark />
                    ) : (
                      <i className="ws-dot" style={{ background: workspaceColor(group.workspace) }} aria-hidden />
                    )}
                    <span className="ws-name">{group.label}</span>
                    <svg className="chev" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                      <path d="M3 1.5L6.5 5L3 8.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                  {!group.qq && (
                    <button
                      className="ws-add"
                      type="button"
                      title={`在 ${group.label} 新建会话`}
                      aria-label={`在 ${group.label} 新建会话`}
                      onClick={(event) => {
                        event.stopPropagation();
                        void openWorkspace(group.workspace, { fresh: true, saved: true });
                      }}
                    >
                      ＋
                    </button>
                  )}
                  </div>
                  {!folded.has(group.key) && group.items.map((session) => (
                    <div
                      key={session.id}
                      className="session"
                      data-status={session.status}
                      data-active={session.id === activeId ? "true" : "false"}
                      data-surface={session.surface ?? "agent"}
                      title={stamp(session.updatedAt)}
                      onContextMenu={(event) => {
                        event.preventDefault();
                        setCtxMenu({ x: event.clientX, y: event.clientY, session });
                      }}
                    >
                      {renaming === session.id ? (
                        <input
                          className="session-rename"
                          autoFocus
                          value={renameDraft}
                          aria-label="重命名会话"
                          onChange={(event) => setRenameDraft(event.target.value)}
                          onBlur={() => void commitRename()}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              void commitRename();
                            }
                            if (event.key === "Escape") {
                              event.preventDefault();
                              setRenaming(null);
                            }
                          }}
                        />
                      ) : (
                        <button
                          type="button"
                          className="session-main"
                          aria-current={session.id === activeId ? "page" : undefined}
                          onClick={() => select(session)}
                          onDoubleClick={() => startRename(session)}
                        >
                          <StatusLamp status={session.status} />
                          <span className="session-copy">
                            <span>{session.title}</span>
                            {session.channel === "qq" && <em className="session-qq">QQ</em>}
                          </span>
                          <small className="session-time">{relative(session.updatedAt)}</small>
                        </button>
                      )}
                      {renaming !== session.id && (
                        <span className="session-acts">
                          <button type="button" aria-label="重命名会话" title="重命名" onClick={() => startRename(session)}>
                            <svg viewBox="0 0 16 16" aria-hidden="true">
                              <path d="M11.2 2.4 13.6 4.8 5.3 13.1 2.3 13.7l.6-3z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" />
                              <path d="M9.8 3.8 12.2 6.2" fill="none" stroke="currentColor" strokeWidth="1.4" />
                            </svg>
                          </button>
                          <button
                            type="button"
                            className="quiet"
                            data-armed={armedDelete === session.id ? "true" : "false"}
                            disabled={session.status === "running" || session.status === "attention"}
                            aria-label={armedDelete === session.id ? "确认删除" : "删除会话"}
                            onClick={() => void remove(session)}
                          >
                            {armedDelete === session.id ? (
                              "删除"
                            ) : (
                              <svg viewBox="0 0 16 16" aria-hidden="true">
                                <path d="M4.2 4.2 11.8 11.8M11.8 4.2 4.2 11.8" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" />
                              </svg>
                            )}
                          </button>
                        </span>
                      )}
                    </div>
                  ))}
                </section>
              ))}
              {filtered.length === 0 && <p className="side-empty">没有匹配的会话</p>}
            </div>
          </div>
          )}

          <div className="side-foot">
            <button type="button" aria-pressed={page === "settings"} onClick={() => setPage(page === "settings" ? "chat" : "settings")}>
              设置
            </button>
          </div>
        </aside>

        {page === "chat" ? (
          <>
            <section className="stage" data-home={home ? "true" : "false"}>
              {(!home || !sideOpen) && (
                <header className="topbar">
                  <div className="topbar-title">
                    {!sideOpen && (
                      <button className="icon-button" type="button" aria-label="工作区与会话" onClick={() => setSideOpen(true)}>
                        <PanelIcon />
                      </button>
                    )}
                    {!home &&
                      (editingTitle ? (
                        <input
                          className="title-input"
                          value={titleDraft}
                          aria-label="会话标题"
                          autoFocus
                          onChange={(event) => setTitleDraft(event.target.value)}
                          onBlur={() => void commitTitle()}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") event.currentTarget.blur();
                            if (event.key === "Escape") {
                              skipTitle.current = true;
                              setEditingTitle(false);
                            }
                          }}
                        />
                      ) : (
                        <div>
                          <strong
                            title="点一下改标题"
                            onClick={() => {
                              setTitleDraft(active?.title ?? "");
                              setEditingTitle(true);
                            }}
                          >
                            {active?.title ?? "RUN-LITE"}
                          </strong>
                          <span className="status-line">
                            <StatusLamp status={active?.status} />
                            {statusText(active?.status)}
                          </span>
                        </div>
                      ))}
                  </div>
                  {!home && (
                    <div className="topbar-actions">
                      <button
                        className={`icon-button bench ${dock ? "on" : ""}`}
                        type="button"
                        aria-pressed={Boolean(dock)}
                        title={dock ? "收起工作台" : "展开工作台"}
                        aria-label={dock ? "收起工作台" : "展开工作台"}
                        onClick={() => setDock(dock ? null : "plan")}
                      >
                        <PanelIcon />
                      </button>
                    </div>
                  )}
                </header>
              )}

              <div
                className="thread"
                ref={attachScroller}
                onScroll={(event) => {
                  const el = event.currentTarget;
                  const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 72;
                  stickRef.current = atBottom;
                  if (!quietRef.current && activeIdRef.current) {
                    scrollStore.current[activeIdRef.current] = { top: el.scrollTop, stick: atBottom };
                  }
                }}
              >
                <div className="column" ref={columnRef}>
                  {bootError && <p className="banner">{bootError}</p>}
                  {booting && <p className="boot-line">正在打开</p>}
                  {home && (
                    <div className="home">
                      <h1>{greeting()}</h1>
                      {sendError && <p className="banner">{sendError}</p>}
                      {composer}
                    </div>
                  )}
                  {visible.map((message) => (
                    <article key={message.id} className={`message settled ${message.role}${message.shadowed ? " shadowed" : ""}`}>
                      {message.thinking ? <Think text={message.thinking} /> : null}
                      {message.shadowed ? (
                        <details className="folded">
                          <summary>
                            序号 {message.seq} 已收进 {message.blockId}，原文还在
                          </summary>
                          {message.role === "user" ? <p className="prose">{message.content}</p> : <Markdown text={message.content} />}
                        </details>
                      ) : (
                        <>
                          {message.role === "assistant" && message.content ? <Markdown text={message.content} /> : null}
                          {message.role === "user" && message.content ? <p className="prose">{message.content}</p> : null}
                          {message.role === "user" && message.attachments?.length ? (
                            <MessageFiles files={message.attachments} />
                          ) : null}
                        </>
                      )}
                      {message.role === "assistant" && <ProcessGroup tools={message.tools} onOpenFile={(path) => void openFile(path)} />}
                      {message.role === "assistant" && !message.shadowed && touchedFiles(message.tools).length > 0 && (
                        <TouchedFiles
                          paths={touchedFiles(message.tools)}
                          mode={config?.fileOpen ?? "builtin"}
                          onOpen={(path) => void openFile(path)}
                          onSystem={(path) => void openPathWithSystem(path)}
                        />
                      )}
                      {message.role === "assistant" && message.content && !message.shadowed && (
                        <button className="copy" type="button" onClick={() => void copyText(message.id, message.content)}>
                          {copiedId === message.id ? "已复制" : "复制"}
                        </button>
                      )}
                    </article>
                  ))}
                  {live?.running && activeId && (
                    <article className="message assistant">
                      <LiveThink sessionId={activeId} paintRef={paintRef} />
                      <LiveText sessionId={activeId} paintRef={paintRef} />
                      <ProcessGroup
                        tools={live.tools}
                        running
                        deciding={deciding}
                        onDecide={(approved, remember) => void onDecide(approved, remember)}
                        onOpenFile={(path) => void openFile(path)}
                      />
                    </article>
                  )}
                </div>
              </div>

              {!home && (
                <div className="composer-wrap">
                  <div className="column">
                    {question && !question.done && (
                      <QuestionCard question={question} onAnswer={(answer) => void answerCurrent(answer)} />
                    )}
                    {sendError && <p className="banner">{sendError}</p>}
                    {composer}
                  </div>
                </div>
              )}
            </section>

            {(!home || layout === "editor") && (
              <aside
                className="sidebar-right"
                inert={layout === "chat" && !dock ? true : undefined}
                aria-hidden={layout === "chat" && !dock ? true : undefined}
                aria-label={layout === "editor" ? "编辑器" : "工作台"}
              >
                {layout === "editor" ? (
                  <div className="editor-panel">
                    <div className="editor-searchbar">
                      <button className="tb-search area-search" type="button" onClick={openSearch} title="搜索文件（Ctrl+P）" aria-label="搜索文件">
                        <svg viewBox="0 0 24 24" aria-hidden="true">
                          <circle cx="11" cy="11" r="6.5" />
                          <path d="m16 16 4.5 4.5" />
                        </svg>
                        <span>搜索文件</span>
                        <kbd>Ctrl P</kbd>
                      </button>
                    </div>
                    <Viewer
                      files={files}
                      active={activeFile}
                      onSelect={setActiveFile}
                      onClose={closeFile}
                      onChange={editFile}
                      onSave={(path) => void saveFile(path)}
                      onOpenExternal={(file) => void openWithSystem(file)}
                      onOpen={(path) => void openFile(path)}
                      tree
                      focus={viewFocus}
                      onToggleFocus={() => setViewFocus((value) => !value)}
                    />
                  </div>
                ) : (
                <>
                <div className="brand-row">
                  <span className="section-label">工作台</span>
                  <button className="icon-button" type="button" aria-label="收起工作台" onClick={() => setDock(null)}>
                    <PanelIcon />
                  </button>
                </div>
                <div className="dock-tabs" data-tab={dock ?? "plan"}>
                  <span className="tab-glider" aria-hidden />
                  {dockTabs.map(([id, label]) => (
                    <button key={id} type="button" aria-pressed={dock === id} onClick={() => setDock(id)}>
                      {label}
                    </button>
                  ))}
                </div>
                <div className="rail-body">
                  {dock === "goal" ? (
                    <GoalPane goal={active?.goal} onPatch={(patch) => void updateGoal(patch)} />
                  ) : dock === "agents" ? (
                    <AgentsPane agents={active?.subagents ?? []} />
                  ) : dock === "code" ? (
                    <Viewer
                      files={files}
                      active={activeFile}
                      onSelect={setActiveFile}
                      onClose={closeFile}
                      onChange={editFile}
                      onSave={(path) => void saveFile(path)}
                      onOpenExternal={(file) => void openWithSystem(file)}
                      onOpen={(path) => void openFile(path)}
                      tree
                      focus={viewFocus}
                      onToggleFocus={() => setViewFocus((value) => !value)}
                    />
                  ) : dock === "files" ? (
                    config ? (
                      <div className="dock-tree">
                        <WorkspaceTree
                          roots={workspaceRoots}
                          refreshKey={treeKey}
                          onOpen={(abs) => void openFile(abs)}
                          onPick={insertRead}
                          onAdd={() => openPicker(true)}
                          onRemove={(target) => void removeWorkspaceRoot(target)}
                          onRefresh={() => setTreeKey((value) => value + 1)}
                        />
                      </div>
                    ) : (
                      <p className="dock-empty">正在打开工作区</p>
                    )
                  ) : dock === "context" ? (
                    <ContextPane
                      view={active?.context}
                      messages={active?.messages ?? []}
                      sessionId={active?.id ?? ""}
                      engineOn={config?.engine === "bili"}
                      onRestore={(id) => void restoreBlock(id)}
                      onHandoff={(full) => handoffToNewSession(full)}
                    />
                  ) : dock === "skills" ? (
                    config ? (
                      <SkillsPane config={config} onChange={setConfig} />
                    ) : (
                      <p className="dock-empty">正在打开</p>
                    )
                  ) : dock === "model" ? (
                    config ? (
                      <ModelPane config={config} onOpenSettings={() => setPage("settings")} />
                    ) : (
                      <p className="dock-empty">正在打开</p>
                    )
                  ) : (
                    <PlanPane steps={active?.plan ?? []} todos={active?.todos ?? []} />
                  )}
                </div>
                </>
                )}
              </aside>
            )}
          </>
        ) : page === "settings" && config ? (
          <Settings
            config={config}
            onChange={setConfig}
            onPickWorkspace={() => setPickerDefault(true)}
            onClose={() => setPage("chat")}
            section={settingsSection}
            onSection={setSettingsSection}
            theme={theme}
            onTheme={setTheme}
            uiScale={uiScale}
            onUiScale={setUiScale}
            usage={usage}
            onRefreshUsage={() => void refreshUsage()}
            onApplyPreset={applyPreset}
            onSavePresets={savePresets}
            onPluginsChanged={() => void reloadConfig()}
          />
        ) : (
          <section className="stage">
            <p className="boot-line">{bootError || "正在打开"}</p>
          </section>
        )}
      </div>

      {ctxMenu && (
        <>
          <div className="ctx-mask" onClick={() => setCtxMenu(null)} />
          <div
            className="session-menu"
            style={{ left: ctxMenu.x, top: ctxMenu.y }}
            onPointerDown={(event) => event.stopPropagation()}
          >
            <span>{ctxMenu.session.title}</span>
            <button type="button" onClick={() => void transferToEditor(ctxMenu.session)}>
              转到编辑器
            </button>
            {config && (config.workspaces ?? []).filter((root) => !samePath(root, ctxMenu.session.workspace)).length > 0 && (
              <div className="session-menu-folder">
                <em>移动到文件夹</em>
                {(config.workspaces ?? [])
                  .filter((root) => !samePath(root, ctxMenu.session.workspace))
                  .map((root) => (
                    <button
                      key={root}
                      type="button"
                      title={root}
                      onClick={() => void moveSession(ctxMenu.session, root)}
                    >
                      {folderName(root)}
                    </button>
                  ))}
              </div>
            )}
          </div>
        </>
      )}

      {picker && config && (
        <WorkspacePicker
          config={config}
          mode={pickerAdd ? "add" : "switch"}
          onClose={() => {
            setPicker(false);
            setPickerAdd(false);
          }}
          onChanged={(next) => {
            setConfig(next);
            setTreeKey((value) => value + 1);
            setPicker(false);
            if (!pickerAdd) void openWorkspace(next.workspace, { saved: true });
          }}
        />
      )}

      {pickerDefault && config && (
        <WorkspacePicker
          config={config}
          mode="default"
          onClose={() => setPickerDefault(false)}
          onChanged={setConfig}
        />
      )}

      {pickerMove && config && (
        <WorkspacePicker
          config={config}
          mode="move"
          startAt={pickerMove.workspace}
          onMove={async (destination) => {
            const moved = await updateSession(pickerMove.id, { workspace: destination });
            setSessions((list) => list.map((item) => (item.id === moved.id ? moved : item)));
            setTreeKey((value) => value + 1);
          }}
          onClose={() => setPickerMove(null)}
          onChanged={() => undefined}
        />
      )}

    </div>
  );
}

function TemperatureControl({
  value,
  onCommit,
}: {
  value: number | null;
  onCommit: (value: number | null) => void;
}) {
  const [draft, setDraft] = useState(value ?? 1);
  useEffect(() => {
    setDraft(value ?? 1);
  }, [value]);
  const commit = () => onCommit(Number(draft.toFixed(1)));
  return (
    <div className="temp-control">
      <div className="temp-head">
        <span>温度</span>
        <b>{value == null ? "默认" : value.toFixed(1)}</b>
        {value != null && (
          <button className="temp-reset" type="button" onClick={() => onCommit(null)}>
            恢复默认
          </button>
        )}
      </div>
      <input
        className="temp-range"
        type="range"
        min={0}
        max={2}
        step={0.1}
        value={draft}
        aria-label="温度"
        onChange={(event) => setDraft(Number(event.target.value))}
        onPointerUp={commit}
        onKeyUp={commit}
      />
      <div className="temp-ticks">
        <span>精确 0</span>
        <span>平衡 1</span>
        <span>发散 2</span>
      </div>
    </div>
  );
}

function StatsMeter({
  session,
  startedAt,
  endedAt,
  genMs = 0,
  turnUsage,
  onOpenUsage,
}: {
  session: Session;
  startedAt?: number;
  endedAt?: number;
  genMs?: number;
  turnUsage?: { prompt: number; completion: number; cacheHit: number; cacheWrite: number; ms?: number };
  onOpenUsage: () => void;
}) {
  const running = session.status === "running";
  const [, force] = useState(0);
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => force((value) => value + 1), 240);
    return () => window.clearInterval(timer);
  }, [running]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: PointerEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const live = running ? getLive(session.id) : undefined;
  // 一轮里可能有多次工具往返；「本轮」要把这轮所有助手消息加起来，不能只看最后一条。
  const lastUserIndex = session.messages.reduce((found, message, index) => (message.role === "user" ? index : found), -1);
  // 把这条用户消息本身也算进「本轮」，否则重载后的历史轮次输入会显示成 0。
  const turnMessages = lastUserIndex >= 0 ? session.messages.slice(lastUserIndex) : session.messages;
  let out = 0;
  let think = 0;
  for (const message of turnMessages) {
    if (message.role !== "assistant") continue;
    out += estimateTokens(message.content);
    think += estimateTokens(message.thinking);
  }
  if (running) {
    out += estimateTokens(live?.text);
    think += estimateTokens(live?.thinking);
  }
  const totals = useMemo(() => summarize(session.messages), [session.messages]);
  const started = startedAt ?? 0;
  const stopped = endedAt && endedAt > 0 ? endedAt : running ? Date.now() : started;
  const seconds = started ? Math.max(0, (stopped - started) / 1000) : 0;
  // 服务端测得出字毫秒时优先用它；老版本服务端没有 ms 才退回按事件间隔累加。
  const active = ((turnUsage?.ms ?? 0) > 200 ? turnUsage?.ms ?? 0 : genMs) / 1000;
  // 优先用接口回来的真实 output token（含思考），没有（老会话/本地模式）才退回估算。
  const completion = turnUsage?.completion ?? 0;
  const tokens = completion > 0 ? completion : out + think;
  const speed = active > 0.3 && tokens > 0 ? tokens / active : 0;
  const units = session.context ?? null;
  const usage = session.lastUsage;
  const inputEstimate = turnMessages.reduce(
    (sum, message) => sum + (message.role === "user" ? estimateTokens(message.content) : 0),
    0,
  );
  const pressure = Math.round((units?.pressure ?? 0) * 100);
  const used = units?.visibleTokens ?? 0;
  const limit = units?.limit ?? 0;

  return (
    <div className="stats-wrap" ref={wrapRef}>
      <button
        type="button"
        className="stats"
        title="点开看用量明细"
        aria-expanded={open}
        aria-haspopup="dialog"
        aria-label="用量明细"
        onClick={() => setOpen((value) => !value)}
      >
        <span className="stat gauge" data-hot={pressure >= 80 ? "true" : "false"} title={`上下文占用 ${pressure}%`}>
          <svg className="gauge-ring" viewBox="0 0 16 16" aria-hidden="true">
            <circle cx="8" cy="8" r="5.5" />
            <circle
              className="on"
              cx="8"
              cy="8"
              r="5.5"
              style={{ strokeDasharray: 34.56, strokeDashoffset: 34.56 * (1 - Math.min(pressure, 100) / 100) }}
            />
          </svg>
          <b>{pressure}%</b>
        </span>
      </button>
      {open && (
        <div className="stats-pop" role="dialog" aria-label="用量明细">
          <div className="sp-head">
            <b>本轮用量</b>
            <span>
              {running ? "进行中" : started ? "已完成" : "未计时"}
              {started ? ` · ${seconds.toFixed(1)}s` : ""}
            </span>
          </div>
          <dl className="sp-list">
            <div className="sp-row">
              <dt>速度</dt>
              <dd>{formatSpeed(speed)} tok/s</dd>
            </div>
            <div className="sp-row">
              <dt>接口 / 整轮</dt>
              <dd>{active > 0.3 ? `${active.toFixed(1)}s` : "—"} / {started ? `${seconds.toFixed(1)}s` : "—"}</dd>
            </div>
            <div className="sp-row">
              <dt>输入</dt>
              <dd>{turnUsage?.prompt ? formatTokens(turnUsage.prompt) : inputEstimate ? `≈${formatTokens(inputEstimate)}` : "—"}</dd>
            </div>
            {turnUsage && turnUsage.prompt > 0 && (
              <div className="sp-row sp-sub">
                <dt>缓存读 / 写</dt>
                <dd>{formatTokens(turnUsage.cacheHit)} / {formatTokens(turnUsage.cacheWrite)}</dd>
              </div>
            )}
            <div className="sp-row">
              <dt>输出</dt>
              <dd>{formatTokens(tokens)}</dd>
            </div>
            {(!turnUsage?.completion || (think > 0 && think <= tokens)) && think > 0 && (
              <div className="sp-row sp-sub">
                <dt title="接口只返回输出总数；没有接口数据时按正文估算">其中思考</dt>
                <dd>≈{formatTokens(think)}</dd>
              </div>
            )}
            <div className="sp-group">会话累计</div>
            <div className="sp-row">
              <dt title="按消息正文估算，不含系统提示与工具定义">输入 / 输出</dt>
              <dd>{formatTokens(totals.input)} / {formatTokens(totals.output)}</dd>
            </div>
            <div className="sp-row">
              <dt title="按消息正文估算，不含系统提示与工具定义">思考（估）</dt>
              <dd>{formatTokens(totals.thinking)}</dd>
            </div>
            <div className="sp-group">上下文</div>
            <div className="sp-row">
              <dt>已用</dt>
              <dd>{formatTokens(used)} / {formatTokens(limit)} · {pressure}%</dd>
            </div>
            {usage && (
              <div className="sp-row sp-sub">
                <dt title="多次工具往返时是最后一轮的接口数据">末轮接口</dt>
                <dd>↑{formatTokens(usage.prompt)} · ↓{formatTokens(usage.completion)}</dd>
              </div>
            )}
          </dl>
          <div className="sp-bar">
            <i style={{ width: `${Math.min(100, pressure)}%` }} />
          </div>
          <div className="sp-foot">
            <span>{usage ? "含接口 usage" : "本地估算"}</span>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onOpenUsage();
              }}
            >
              用量热力图
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

function LiveText({ sessionId, paintRef }: { sessionId: string; paintRef: RefObject<() => void> }) {
  const ref = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    const paint = (text: string) => {
      if (ref.current) ref.current.textContent = text;
      paintRef.current();
    };
    if (ref.current) ref.current.textContent = getLive(sessionId)?.text ?? "";
    return subscribeText(sessionId, paint);
  }, [sessionId, paintRef]);
  return <p ref={ref} className="prose live" />;
}

function LiveThink({ sessionId, paintRef }: { sessionId: string; paintRef: RefObject<() => void> }) {
  const line = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const paint = (text: string) => {
      const clean = text.replace(/\s+/g, " ").trim();
      if (line.current) line.current.textContent = clean.slice(-110) || "正在准备下一步";
      paintRef.current();
    };
    paint(getLive(sessionId)?.thinking ?? "");
    return subscribeThink(sessionId, paint);
  }, [sessionId, paintRef]);
  return (
    <div className="live-status">
      <Mosaic size={8} cell={2} label="正在思考" />
      <span className="live-label">正在深度思考</span>
      <span className="live-sep" aria-hidden="true">·</span>
      <span className="live-line" ref={line} />
    </div>
  );
}

function touchedFiles(tools: ChatMessage["tools"]) {
  return [
    ...new Set(
      tools
        .filter((tool) => (tool.name.includes("写入") || tool.name.includes("替换")) && tool.file)
        .map((tool) => tool.file as string),
    ),
  ];
}

// 文件徽标：和系统里一致的类型色，第一眼就能分出 Word / 表格 / 代码 / 图片。
const BADGES: Array<{ test: RegExp; text: string; bg: string; fg: string }> = [
  { test: /\.(docx?|rtf)$/i, text: "W", bg: "#2b579a", fg: "#ffffff" },
  { test: /\.(xlsx?|csv)$/i, text: "X", bg: "#217346", fg: "#ffffff" },
  { test: /\.(pptx?)$/i, text: "P", bg: "#d24726", fg: "#ffffff" },
  { test: /\.pdf$/i, text: "PDF", bg: "#c0392b", fg: "#ffffff" },
  { test: /\.(md|markdown|mdx)$/i, text: "MD", bg: "#3b4048", fg: "#ffffff" },
  { test: /\.(ts|tsx)$/i, text: "TS", bg: "#3178c6", fg: "#ffffff" },
  { test: /\.(js|jsx|mjs|cjs)$/i, text: "JS", bg: "#f0db4f", fg: "#3a3300" },
  { test: /\.json$/i, text: "{}", bg: "#8a6d3b", fg: "#ffffff" },
  { test: /\.html?$/i, text: "H", bg: "#e34f26", fg: "#ffffff" },
  { test: /\.(css|scss|less)$/i, text: "#", bg: "#2965f1", fg: "#ffffff" },
  { test: /\.py$/i, text: "PY", bg: "#3572a5", fg: "#ffffff" },
  { test: /\.(sh|bash|ps1|bat|cmd)$/i, text: ">_", bg: "#4b5563", fg: "#ffffff" },
  { test: /\.(png|jpe?g|webp|gif|svg|ico|bmp)$/i, text: "IMG", bg: "#7c5cbf", fg: "#ffffff" },
  { test: /\.(zip|rar|7z|tar|gz)$/i, text: "ZIP", bg: "#6b7280", fg: "#ffffff" },
  { test: /\.(txt|log|ya?ml|toml|ini|env)$/i, text: "TXT", bg: "#57606a", fg: "#ffffff" },
];

function fileBadge(name: string) {
  const hit = BADGES.find((badge) => badge.test.test(name));
  if (hit) return hit;
  const ext = name.includes(".") ? (name.split(".").pop() ?? "").toUpperCase() : "";
  return { text: ext.slice(0, 3) || "FILE", bg: "#6b7280", fg: "#ffffff" };
}

// 一轮里被写到的文件：整行卡片，和上面的「过程」条一样铺满，名字下面给出所在目录。
const INTERMEDIATE_PATH = /(^|\/)(tools|scripts|script|tmp|temp|\.tmp|\.cache|notes?|scratch|node_modules|dist|build|vendor)\//i;
const INTERMEDIATE_EXT = /\.(ps1|psm1|sh|bash|bat|cmd|tmp|bak|log|lock)$/i;

function splitTouched(files: string[]) {
  const core = files.filter((path) => !INTERMEDIATE_PATH.test(path) && !INTERMEDIATE_EXT.test(path));
  const rest = files.filter((path) => !core.includes(path));
  return { core, rest };
}

function TouchedFiles({
  paths,
  mode,
  onOpen,
  onSystem,
}: {
  paths: string[];
  mode: "builtin" | "system" | "ask";
  onOpen: (path: string) => void;
  onSystem: (path: string) => void;
}) {
  const [showAll, setShowAll] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [menuUp, setMenuUp] = useState(false);
  const [copied, setCopied] = useState("");
  const { core, rest } = splitTouched(paths);
  const shown = showAll ? [...core, ...rest] : core.slice(0, 5);
  const hiddenCore = core.length - shown.length;

  useEffect(() => {
    if (!menuFor) return;
    const close = () => setMenuFor(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuFor(null);
    };
    window.addEventListener("pointerdown", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuFor]);

  async function copyPath(path: string) {
    try {
      await navigator.clipboard.writeText(path);
      setCopied(path);
      window.setTimeout(() => setCopied((value) => (value === path ? "" : value)), 1200);
    } catch {
      setCopied("");
    }
  }

  // 菜单固定向下开时，贴在滚动容器底部的卡片会把菜单裁掉一半：
  // 先量出夹住卡片的容器底边，下方塞不下就朝上开。
  function openMenu(path: string, anchor: HTMLElement) {
    if (menuFor === path) {
      setMenuFor(null);
      return;
    }
    const MENU_HEIGHT = 132;
    const rect = anchor.getBoundingClientRect();
    let floor = window.innerHeight;
    let ceiling = 0;
    for (let node = anchor.parentElement; node; node = node.parentElement) {
      const style = window.getComputedStyle(node);
      if (/(auto|scroll|hidden|clip)/.test(style.overflowY + style.overflowX)) {
        const box = node.getBoundingClientRect();
        floor = Math.min(floor, box.bottom);
        ceiling = Math.max(ceiling, box.top);
      }
    }
    const below = floor - rect.bottom;
    const above = rect.top - ceiling;
    setMenuUp(below < MENU_HEIGHT && above > below);
    setMenuFor(path);
  }

  const render = (path: string) => {
    const name = path.split("/").pop() ?? path;
    const dir = path.slice(0, Math.max(0, path.length - name.length - 1));
    const badge = fileBadge(name);
    const intermediate = INTERMEDIATE_PATH.test(path) || INTERMEDIATE_EXT.test(path);
    const primary = (event: React.MouseEvent<HTMLButtonElement>) => {
      if (mode === "system") onSystem(path);
      else if (mode === "ask") openMenu(path, event.currentTarget);
      else onOpen(path);
    };
    const hint = mode === "system" ? "用系统默认程序打开" : mode === "ask" ? "选择打开方式" : "在编辑器打开";
    return (
      <div className="file-card-row" key={path}>
        <button
          type="button"
          className="file-card"
          data-intermediate={intermediate ? "true" : "false"}
          title={`${hint} ${path}`}
          onClick={primary}
        >
          <b className="file-badge" style={{ background: badge.bg, color: badge.fg }} aria-hidden="true">
            {badge.text}
          </b>
          <span className="file-card-body">
            <b title={name}>{name}</b>
            <small title={dir || "工作区根目录"}>{dir || "工作区根目录"}</small>
          </span>
        </button>
        <button
          type="button"
          className="file-card-more"
          aria-label={`选择 ${name} 的打开方式`}
          aria-expanded={menuFor === path}
          data-up={menuFor === path && menuUp ? "true" : "false"}
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => {
            event.stopPropagation();
            openMenu(path, event.currentTarget);
          }}
        >
          <span className="file-card-open" aria-hidden="true">
            <svg viewBox="0 0 16 16">
              <path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
            </svg>
          </span>
        </button>
        {menuFor === path && (
          <div className="file-card-menu" role="menu" data-up={menuUp ? "true" : "false"} onPointerDown={(event) => event.stopPropagation()}>
            <button type="button" role="menuitem" onClick={() => { setMenuFor(null); onOpen(path); }}>
              在编辑器中打开
            </button>
            <button type="button" role="menuitem" onClick={() => { setMenuFor(null); onSystem(path); }}>
              用系统默认程序打开
            </button>
            <button type="button" role="menuitem" onClick={() => void copyPath(path)}>
              {copied === path ? "已复制路径" : "复制相对路径"}
            </button>
          </div>
        )}
      </div>
    );
  };
  return (
    <div className="touched">
      <div className="touched-head">
        <span>核心文件</span>
        <i>{core.length}</i>
        {rest.length > 0 && <em>中间产物 {rest.length} 个收在「过程」里</em>}
      </div>
      <div className="touched-list">
        {shown.map(render)}
        {(hiddenCore > 0 || (rest.length > 0 && !showAll)) && (
          <button type="button" className="touched-more" onClick={() => setShowAll((value) => !value)}>
            {showAll ? "收起来" : `展开全部 ${paths.length} 个`}
          </button>
        )}
      </div>
    </div>
  );
}

function warningTitle(kind: SessionWarning["kind"]) {
  if (kind === "auth") return "密钥或权限有问题";
  if (kind === "rate") return "被限流了";
  if (kind === "network") return "网络连接失败";
  if (kind === "timeout") return "等待超时";
  if (kind === "aborted") return "任务已停止";
  if (kind === "runtime") return "上次任务被中断";
  if (kind === "tool") return "工具执行失败";
  return "模型调用失败";
}

function statusText(status?: SessionStatus) {
  if (status === "running") return "进行中";
  if (status === "attention") return "等待批准";
  if (status === "error") return "出错了";
  if (status === "interrupted") return "已中断";
  return "空闲";
}

// QQ 企鹅：侧栏里 QQ 通道的工作区用这个换掉色点（图在 shell/public/brand/qq.png）。
function QqMark() {
  return <img className="ws-qq" src="/brand/qq.png" alt="QQ 通道" draggable={false} />;
}

function StatusLamp({ status }: { status?: SessionStatus }) {
  return <i className="lamp" data-status={status ?? "idle"} aria-hidden />;
}

function sizeText(size: number) {
  if (size >= 1024 * 1024) return `${(size / 1024 / 1024).toFixed(1)} MB`;
  if (size >= 1024) return `${Math.round(size / 1024)} KB`;
  return `${size} B`;
}

function MessageFiles({ files }: { files: Attachment[] }) {
  const images = files.filter((file) => file.kind === "image");
  const others = files.filter((file) => file.kind !== "image");
  return (
    <div className="message-files">
      {images.length > 0 && (
        <div className="message-images">
          {images.map((file) => (
            <a key={file.id} href={file.url} target="_blank" rel="noreferrer" title={file.name}>
              <img src={file.url} alt={file.name} />
            </a>
          ))}
        </div>
      )}
      {others.map((file) => (
        <a key={file.id} className="message-file" href={`${file.url}?download=1`} target="_blank" rel="noreferrer">
          <i className="attachment-dot" data-kind={file.kind} aria-hidden />
          <b title={file.name}>{file.name}</b>
          <small>{sizeText(file.size)}</small>
        </a>
      ))}
    </div>
  );
}
