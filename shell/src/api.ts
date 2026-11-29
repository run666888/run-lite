import type {
  Attachment,
  Config,
  DirListing,
  Drive,
  Effort,
  EngineStatus,
  FileListing,
  Goal,
  Mode,
  ModePreset,
  ModelProfile,
  NapcatStatus,
  PluginList,
  ProbeResult,
  QuickIcon,
  Session,
  UsageSummary,
} from "./types";

async function readError(response: Response) {
  const body = (await response.json().catch(() => null)) as { error?: string } | null;
  return body?.error || `请求失败 ${response.status}`;
}

export async function listSessions() {
  const response = await fetch("/api/sessions");
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as Session[];
}

export async function createSession(
  surface: "agent" | "editor" = "agent",
  workspace?: string,
) {
  const response = await fetch("/api/sessions", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(workspace ? { surface, workspace } : { surface }),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as Session;
}

export async function updateSession(
  id: string,
  patch: { title?: string; surface?: "agent" | "editor"; workspace?: string },
) {
  const response = await fetch(`/api/sessions/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as Session;
}

export async function renameSession(id: string, title: string) {
  const response = await fetch(`/api/sessions/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title }),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as Session;
}

export async function deleteSession(id: string) {
  const response = await fetch(`/api/sessions/${id}`, { method: "DELETE" });
  if (!response.ok) throw new Error(await readError(response));
}

export async function getUsage() {
  const response = await fetch("/api/usage");
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as UsageSummary;
}

export async function patchGoal(
  sessionId: string,
  patch: { objective?: string; status?: Goal["status"]; manual?: boolean },
) {
  const response = await fetch(`/api/sessions/${sessionId}/goal`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as Session;
}

export async function restoreContext(sessionId: string, blockId: string) {
  const response = await fetch(`/api/sessions/${sessionId}/context/${encodeURIComponent(blockId)}/restore`, {
    method: "POST",
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as Session;
}

export async function uploadFile(file: File) {
  const response = await fetch(`/api/files?name=${encodeURIComponent(file.name || "file")}`, {
    method: "POST",
    headers: { "content-type": file.type || "application/octet-stream" },
    body: file,
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as Attachment;
}

export type HandoffDocument = {
  markdown: string;
  filename: string;
  chars: number;
  stats: { messages: number; visible: number; included: number; blocks: number; restored: number; full: boolean };
};

export async function getHandoff(sessionId: string, full = false) {
  const response = await fetch(`/api/sessions/${sessionId}/handoff?full=${full ? "1" : "0"}`);
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as HandoffDocument;
}

export async function handoffSession(sessionId: string, full = false) {
  const response = await fetch(`/api/sessions/${sessionId}/handoff`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ full }),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as Session & { filename: string; chars: number };
}

export async function listFiles(rel: string, ws = 0) {
  const response = await fetch(`/api/files?path=${encodeURIComponent(rel)}&ws=${ws}`);
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as FileListing;
}

export type FoundFile = { path: string; name: string; size: number };

export async function findFiles(query: string) {
  const response = await fetch(`/api/files/find?q=${encodeURIComponent(query)}`);
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as { files: FoundFile[] };
}

export type FileText = { path: string; text: string; size: number };

export async function readFile(rel: string) {
  const response = await fetch(`/api/file?path=${encodeURIComponent(rel)}`);
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as FileText;
}

export async function writeFile(rel: string, text: string) {
  const response = await fetch("/api/file", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: rel, text }),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as { ok: boolean; path: string; size: number };
}

/** 工作区文件的原始地址，图片、视频、PDF、网页预览都用它 */
export function rawUrl(rel: string) {
  return `/api/raw?path=${encodeURIComponent(rel)}`;
}

/** 交给系统默认程序打开：工作区文件或 http(s) 网址 */
export async function openExternal(target: { path?: string; href?: string }) {
  const response = await fetch("/api/open", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(target),
  });
  if (!response.ok) throw new Error(await readError(response));
}

export async function listDirs(abs: string) {
  const response = await fetch(`/api/dirs?path=${encodeURIComponent(abs)}`);
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as DirListing;
}

export async function createDir(parent: string, name: string) {
  const response = await fetch("/api/dirs", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ parent, name }),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as { path: string };
}

export async function listPlugins() {
  const response = await fetch("/api/plugins");
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as PluginList;
}

export async function installPlugin(path: string) {
  const response = await fetch("/api/plugins/install", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path }),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as PluginList;
}

export async function togglePlugin(id: string, enabled: boolean) {
  const response = await fetch(`/api/plugins/${encodeURIComponent(id)}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as PluginList;
}

export async function removePlugin(id: string) {
  const response = await fetch(`/api/plugins/${encodeURIComponent(id)}`, { method: "DELETE" });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as PluginList;
}

export async function getEngine(sessionId: string) {
  const response = await fetch(`/api/engine?session=${encodeURIComponent(sessionId)}`);
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as EngineStatus;
}

export async function setEngine(enabled: boolean) {
  const response = await fetch("/api/engine", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ enabled }),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as Config;
}

export async function getConfig() {
  const response = await fetch("/api/config");
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as Config;
}

export type ProviderPatch = {
  id?: string;
  name?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  choices?: string[];
};

export async function saveConfig(patch: {
  workspace?: string;
  workspaces?: string[];
  baseUrl?: string;
  model?: string;
  modelChoices?: string[];
  apiKey?: string;
  providers?: Record<string, ProviderPatch>;
  activeProvider?: string;
  thinking?: boolean | null;
  contextLimit?: number | null;
  temperature?: number | null;
  maxTokens?: number | null;
  effort?: Effort | null;
  modelProfiles?: Record<string, ModelProfile>;
  skills?: Record<string, boolean>;
  quickIcons?: QuickIcon[] | null;
  modePresets?: ModePreset[];
  defaultPreset?: string;
  engine?: "bili" | "local";
  fileOpen?: "builtin" | "system" | "ask";
  qq?: {
    enabled?: boolean;
    baseUrl?: string;
    token?: string;
    secret?: string;
    allow?: string[];
    notify?: boolean;
    workspace?: string;
    autoApprove?: boolean;
    sandbox?: { enabled: boolean; timeoutMs: number; outputBytes: number };
  };
  napcat?: {
    dir?: string;
    account?: string;
    qqPath?: string;
    autoStart?: boolean;
  };
}) {
  const response = await fetch("/api/config", {
    method: "PUT",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as Config;
}

export async function testModel(patch: {
  providerId?: string;
  baseUrl?: string;
  model?: string;
  modelChoices?: string[];
  apiKey?: string;
  thinking?: boolean | null;
  contextLimit?: number | null;
}) {
  const response = await fetch("/api/config/test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as ProbeResult;
}

export async function answerQuestion(sessionId: string, id: string, answer: string) {
  const response = await fetch(`/api/sessions/${sessionId}/answer`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ id, answer }),
  });
  if (!response.ok) throw new Error(await readError(response));
}

export async function testQq(userId?: string) {
  const response = await fetch("/api/qq/test", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ userId }),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as { ok: boolean; userId: string };
}

// NapCat 本体：状态与起停。起停会弹 UAC，界面只等结果。
export async function napcatStatus() {
  const response = await fetch("/api/napcat/status");
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as NapcatStatus;
}

export async function napcatAction(action: "start" | "stop" | "restart" | "open") {
  const response = await fetch(`/api/napcat/${action}`, { method: "POST" });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as { note?: string; url?: string; started?: boolean; stopped?: boolean; restarted?: boolean };
}

export async function decide(sessionId: string, toolId: string, approved: boolean, remember = false) {
  const response = await fetch(`/api/sessions/${sessionId}/decide`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ toolId, approved, remember }),
  });
  if (!response.ok) throw new Error(await readError(response));
}

export async function streamMessage(
  sessionId: string,
  text: string,
  mode: Mode,
  onEvent: (event: string, data: Record<string, unknown>) => void,
  signal?: AbortSignal,
  attachments: string[] = [],
  drive: Drive = "once",
) {
  const response = await fetch(`/api/sessions/${sessionId}/messages`, {
    method: "POST",
    signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, mode, attachments, drive }),
  });
  if (!response.ok || !response.body) throw new Error(await readError(response));

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const chunks = buffer.split("\n\n");
    buffer = chunks.pop() ?? "";
    for (const chunk of chunks) {
      if (!chunk.trim()) continue;
      const event = chunk.match(/^event: ?(.*)$/m)?.[1] ?? "message";
      const data = chunk
        .split("\n")
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).trim())
        .join("\n");
      onEvent(event, data ? (JSON.parse(data) as Record<string, unknown>) : {});
    }
  }
}

// 会话长连接：桌面挂上它，QQ 通道、别的窗口在同一会话里跑出的回合都会推过来。
const LIVE_EVENTS = [
  "hello",
  "started",
  "token",
  "think",
  "tool",
  "subagent",
  "goal",
  "context",
  "plan",
  "todos",
  "question",
  "usage",
  "status",
  "warning",
  "error",
  "done",
] as const;

export function sessionStream(
  sessionId: string,
  onEvent: (event: string, data: Record<string, unknown>) => void,
) {
  const source = new EventSource(`/api/sessions/${sessionId}/stream`);
  const handlers: Array<[string, EventListener]> = [];
  for (const name of LIVE_EVENTS) {
    const handler: EventListener = (message) => {
      let data: Record<string, unknown> = {};
      const raw = (message as MessageEvent).data;
      if (raw) {
        try {
          data = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          data = {};
        }
      }
      onEvent(name, data);
    };
    source.addEventListener(name, handler);
    handlers.push([name, handler]);
  }
  return () => {
    for (const [name, handler] of handlers) source.removeEventListener(name, handler);
    source.close();
  };
}

export async function listModels(patch: { providerId?: string; baseUrl?: string; apiKey?: string }) {
  const response = await fetch("/api/models", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as { models: string[] };
}
