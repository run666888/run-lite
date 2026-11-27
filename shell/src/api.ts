import type {
  Attachment,
  Config,
  DirListing,
  Effort,
  FileListing,
  Goal,
  Mode,
  ModePreset,
  ModelProfile,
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

export async function updateSession(id: string, patch: { title?: string; surface?: "agent" | "editor" }) {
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

export async function listFiles(rel: string) {
  const response = await fetch(`/api/files?path=${encodeURIComponent(rel)}`);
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

export async function decide(sessionId: string, toolId: string, approved: boolean) {
  const response = await fetch(`/api/sessions/${sessionId}/decide`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ toolId, approved }),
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
) {
  const response = await fetch(`/api/sessions/${sessionId}/messages`, {
    method: "POST",
    signal,
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, mode, attachments }),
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

export async function listModels(patch: { providerId?: string; baseUrl?: string; apiKey?: string }) {
  const response = await fetch("/api/models", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(patch),
  });
  if (!response.ok) throw new Error(await readError(response));
  return (await response.json()) as { models: string[] };
}
