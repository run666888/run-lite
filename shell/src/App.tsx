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
  streamMessage,
  uploadFile,
  writeFile,
} from "./api";
import { ArrowIcon, FolderIcon, PanelIcon, StopIcon } from "./icons";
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

const prompts = ["看看这个工作区里有什么", "搜索 RUN-LITE", "读取 `run.bat`"];
const effortLabels: Record<string, string> = { none: "None", low: "Low", medium: "Medium", high: "High", xhigh: "XHigh", max: "Max" };
const modes = [
  ["ask", "询问"],
  ["approve", "批准"],
  ["auto", "自动"],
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

function groupSessions(list: Session[]) {
  const buckets = new Map<string, Session[]>();
  for (const session of list) {
    const key = (session.workspace || "").trim();
    const bucket = buckets.get(key);
    if (bucket) bucket.push(session);
    else buckets.set(key, [session]);
  }
  return [...buckets.entries()]
    .map(([workspace, items]) => ({
      workspace,
      label: workspace ? folderName(workspace) : "未关联",
      items: items.slice().sort((a, b) => b.updatedAt - a.updatedAt),
      latest: Math.max(...items.map((session) => session.updatedAt)),
    }))
    .sort((a, b) => b.latest - a.latest);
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
  const savedModeOnBoot = useRef(localStorage.getItem("arca-mode"));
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
  const [sideW, setSideW] = useState(() => readWidth("run-lite-side-w", 276));
  const [dockW, setDockW] = useState(() => readWidth("run-lite-dock-w", 316));
  const [treeW, setTreeW] = useState(() => readWidth("run-lite-tree-w2", 280));
  const [agentW, setAgentW] = useState(() => readWidth("run-lite-agent-w2", 520));
  const [treeKey, setTreeKey] = useState(0);
  const [picker, setPicker] = useState(false);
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

  useEffect(() => {
    const bridge = (globalThis as { desktop?: { onWindowState?: (callback: (state: { maximized?: boolean }) => void) => void } }).desktop;
    bridge?.onWindowState?.((state) => setMaximized(Boolean(state?.maximized)));
  }, []);

  useEffect(() => {
    localStorage.setItem("arca-ui-scale", String(uiScale));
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
    if (page === "settings" && settingsSection === "usage") void refreshUsage();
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
    setSessions((list) => list.map((item) => (item.id === session.id ? session : item)));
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
      .filter((item) => (item.surface ?? "agent") === surface && (item.workspace || "").trim() === path)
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
      const min = which === "left" ? 200 : 260;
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
    try {
      await streamMessage(
        sessionId,
        content,
        mode,
        (event, data) => {
          if (event === "started") {
            started = true;
            turns.current[sessionId] = { startedAt: Date.now(), endedAt: 0 };
            begin(sessionId, String(data.assistantId));
            replaceSession(data.session as Session);
          } else if (event === "token") {
            appendText(sessionId, String(data.text ?? ""));
          } else if (event === "think") {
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
            const pending = data as unknown as PendingQuestion;
            setQuestion(pending.done ? null : pending);
          } else if (event === "usage") {
            const lastUsage = data as unknown as TurnUsage;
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
            setSendError(String(data.message ?? "运行失败"));
          } else if (event === "done") {
            if (turns.current[sessionId]) turns.current[sessionId].endedAt = Date.now();
            clearLive(sessionId);
            replaceSession(data.session as Session);
            void refreshUsage();
          }
        },
        controller.signal,
        outgoing.map((file) => file.id),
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
      if (controllers.current.get(sessionId) === controller) controllers.current.delete(sessionId);
    }
  }

  function stop() {
    if (activeId) controllers.current.get(activeId)?.abort();
  }

  async function onDecide(approved: boolean) {
    const tool = live?.tools.find((item) => item.state === "need_approval");
    if (!activeId || !tool || deciding) return;
    setDeciding(true);
    try {
      await decide(activeId, tool.id, approved);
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
      // 看着像文本其实是二进制时，退回到「用系统程序打开」。
      setFiles((current) => [...current, { path: rel, kind: "binary", url: rawUrl(rel) }]);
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
  const home = !booting && !bootError && visible.length === 0 && !live?.running;

  useEffect(() => {
    if (wasHome.current && !home) boxRef.current?.focus();
    wasHome.current = home;
  }, [home]);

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
        <div className="model-wrap" ref={modelWrapRef}>
          <button
            className="hint model"
            type="button"
            title={config ? `${config.providerLabel} · 窗口约 ${config.contextLimit}` : undefined}
            aria-expanded={modelOpen}
            onClick={() => {
              if (!config) return;
              setDepthOpen(false);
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
            onOpenUsage={() => {
              setSettingsSection("usage");
              setPage("settings");
            }}
          />
        )}
        {config && (
          <div className="bar-right">
            <button className="chip workspace" type="button" title={`${config.workspace}\n点一下换工作区`} onClick={() => setPicker(true)}>
              <span className="chip-dot" aria-hidden />
              {shortName(config.workspace)}
            </button>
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
        } as CSSProperties
      }
    >
      <TitleBar
        onToggleSide={() => setSideOpen((open) => !open)}
        layout={layout}
        onLayout={switchLayout}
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
        <div className="grip" data-grip="left" role="separator" aria-label="调整侧栏宽度" onPointerDown={(event) => dragGrip(event, "left")} />
        <div className="grip" data-grip="right" role="separator" aria-label="调整工作台宽度" onPointerDown={(event) => dragGrip(event, "right")} />
        {layout === "editor" && (
          <>
            <div className="grip" data-grip="tree" role="separator" aria-label="调整文件夹宽度" onPointerDown={(event) => dragEditorGrip(event, "tree")} />
            <div className="grip" data-grip="agent" role="separator" aria-label="调整 Agent 宽度" onPointerDown={(event) => dragEditorGrip(event, "agent")} />
          </>
        )}
        <aside className="sidebar" inert={sideOpen ? undefined : true} aria-label="侧栏">
          {layout === "editor" ? (
            <div className="editor-tree">
              <div className="sessions-head">
                <span className="section-label">文件夹</span>
                <div className="sessions-acts">
                  <button className="text-button" type="button" onClick={() => switchLayout("chat")}>
                    返回
                  </button>
                </div>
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
                    root={config.workspace}
                    refreshKey={treeKey}
                    onOpen={(rel) => void openFile(rel)}
                    onPick={insertRead}
                    onSwitch={() => setPicker(true)}
                    onRefresh={() => setTreeKey((value) => value + 1)}
                    dotColor={config ? workspaceColor(config.workspace) : undefined}
                  />
                </div>
              ) : (
                <p className="dock-empty">正在打开工作区</p>
              )}
            </div>
          ) : (
          <div className="sessions-block">
            <div className="sess-rainbow" aria-hidden="true">
              {Array.from({ length: 26 }, (_, index) => (
                <i key={index} style={{ "--i": index } as CSSProperties} />
              ))}
            </div>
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
                  title="新建工作区"
                  aria-label="新建工作区"
                  onClick={() => setPicker(true)}
                >
                  <FolderIcon />
                </button>
              </div>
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
              {groupSessions(filtered).map((group) => (
                <section className="ws-group" key={group.workspace || "none"}>
                  <div className="ws-head-row">
                  <button
                    type="button"
                    className="ws-head"
                    data-current={group.workspace === config?.workspace ? "true" : "false"}
                    data-open={folded.has(group.workspace) ? "false" : "true"}
                    aria-expanded={!folded.has(group.workspace)}
                    title={group.workspace || "未关联工作区"}
                    onClick={() => toggleFold(group.workspace)}
                  >
                    <i className="ws-dot" style={{ background: workspaceColor(group.workspace) }} aria-hidden />
                    <span className="ws-name">{group.label}</span>
                    <svg className="chev" width="10" height="10" viewBox="0 0 10 10" aria-hidden="true">
                      <path d="M3 1.5L6.5 5L3 8.5" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
                    </svg>
                  </button>
                  <button
                    className="ws-add"
                    type="button"
                    title={`在 ${group.label} 新建会话`}
                    aria-label={`在 ${group.label} 新建会话`}
                    onClick={(event) => {
                      event.stopPropagation();
                      void openWorkspace(group.workspace, { fresh: true });
                    }}
                  >
                    ＋
                  </button>
                  </div>
                  {!folded.has(group.workspace) && group.items.map((session) => (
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
                      <div className="prompts">
                        {prompts.map((prompt) => (
                          <button key={prompt} type="button" className="prompt" onClick={() => void send(prompt)}>
                            {prompt}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  {visible.map((message) => (
                    <article key={message.id} className={`message settled ${message.role}${message.shadowed ? " shadowed" : ""}`}>
                      {message.role === "assistant" && <ProcessGroup tools={message.tools} onOpenFile={(path) => void openFile(path)} />}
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
                      {message.role === "assistant" && !message.shadowed && touchedFiles(message.tools).length > 0 && (
                        <div className="touched">
                          <span>文件</span>
                          {touchedFiles(message.tools).map((path) => (
                            <button key={path} type="button" title={path} onClick={() => void openFile(path)}>
                              {path.split("/").pop()}
                            </button>
                          ))}
                        </div>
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
                      <ProcessGroup
                        tools={live.tools}
                        running
                        deciding={deciding}
                        onDecide={(approved) => void onDecide(approved)}
                        onOpenFile={(path) => void openFile(path)}
                      />
                      <LiveThink sessionId={activeId} paintRef={paintRef} />
                      <LiveText sessionId={activeId} paintRef={paintRef} />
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
                          root={config.workspace}
                          refreshKey={treeKey}
                          onOpen={(rel) => void openFile(rel)}
                          onPick={insertRead}
                          onSwitch={() => setPicker(true)}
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
            onPickWorkspace={() => setPicker(true)}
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
          </div>
        </>
      )}

      {picker && config && (
        <WorkspacePicker
          config={config}
          onClose={() => setPicker(false)}
          onChanged={(next) => {
            setConfig(next);
            setTreeKey((value) => value + 1);
            setPicker(false);
            void openWorkspace(next.workspace, { saved: true });
          }}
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
  onOpenUsage,
}: {
  session: Session;
  startedAt?: number;
  endedAt?: number;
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
  const last = [...session.messages].reverse().find((message) => message.role === "assistant");
  const out = running ? estimateTokens(live?.text) : estimateTokens(last?.content);
  const think = running ? estimateTokens(live?.thinking) : estimateTokens(last?.thinking);
  const totals = useMemo(() => summarize(session.messages), [session.messages]);
  const started = startedAt ?? 0;
  const stopped = endedAt && endedAt > 0 ? endedAt : running ? Date.now() : started;
  const seconds = started ? Math.max(0, (stopped - started) / 1000) : 0;
  const speed = seconds > 0.4 && out + think > 0 ? (out + think) / seconds : 0;
  const pressure = Math.round((session.context?.pressure ?? 0) * 100);
  const used = session.context?.visibleTokens ?? 0;
  const limit = session.context?.limit ?? 0;
  const usage = session.lastUsage;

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
            <span>{running ? "进行中" : "已完成"} · {seconds.toFixed(1)}s</span>
          </div>
          <dl className="sp-list">
            <div className="sp-row">
              <dt>输出 / 思考</dt>
              <dd>{out} / {think}</dd>
            </div>
            <div className="sp-row">
              <dt>速度</dt>
              <dd>{formatSpeed(speed)} tok/s</dd>
            </div>
            <div className="sp-row">
              <dt>会话累计</dt>
              <dd>↑{formatTokens(totals.input)} ↓{formatTokens(totals.output)} 思考 {formatTokens(totals.thinking)}</dd>
            </div>
            <div className="sp-row">
              <dt>上下文</dt>
              <dd>{used} / {limit} · {pressure}%</dd>
            </div>
            {usage && (
              <div className="sp-row">
                <dt>接口返回</dt>
                <dd>{usage.prompt} → {usage.completion} · 缓存 {usage.cacheHit ?? 0}</dd>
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
      <i className="live-dot" aria-hidden="true" />
      <span className="live-label">正在分析请求</span>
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
