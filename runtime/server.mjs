import http from "node:http";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { listTree, localIntent, resolveInside, tools as fileTools } from "./tools.mjs";
import { contextIntent, contextTools, ensureSurface, projectMessages, restoreBlock, stamp } from "./context.mjs";
import { UsageStore } from "./usage.mjs";
import { fetchModels, modelTuning, probeModel, providerProfile, streamChat } from "./providers.mjs";
import { webTools } from "./web.mjs";
import { exploreTools } from "./explore.mjs";
import { loadPlugins, pluginCatalog, publicPlugins, validPluginId } from "./plugins.mjs";

const DRIVES =
  process.platform === "win32"
    ? "CDEFGHIJKLMNOPQRSTUVWXYZ".split("").map((letter) => `${letter}:\\`).filter((drive) => fs.existsSync(drive))
    : ["/"];


const subagentTool = {
  id: "subagent",
  name: "子智能体",
  description: "把一件独立小事交给子智能体。它只用文件类技能，有自己的短上下文，不能再派生子智能体，也不能压缩父会话。",
  risk: "write",
  parameters: {
    type: "object",
    properties: {
      task: { type: "string", description: "交给它的一件具体任务。" },
    },
    required: ["task"],
  },
  planLabel: "子智能体",
  preview(args) {
    return String(args.task ?? "").slice(0, 120);
  },
  run(args, _config, signal, host) {
    return runSubagent(args, signal, host);
  },
};

const goalTools = [
  {
    id: "get_goal",
    name: "查看目标",
    description: "查看当前会话的目标、任务进度和变更记录。",
    risk: "read",
    parameters: { type: "object", properties: {} },
    planLabel: "查看目标",
    preview() {
      return "当前目标";
    },
    run(_args, _config, _signal, host) {
      const goal = host.session.goal ?? null;
      const speech = renderGoal(goal);
      return {
        summary: goal ? `${goal.tasks?.length ?? 0} 项任务` : "还没有目标",
        context: speech,
        speech,
        detail: speech,
      };
    },
  },
  {
    id: "update_goal",
    name: "更新目标",
    description:
      "改会话目标本身，或把目标标记完成。手动改过的目标不会再跟着每条输入自动改；用户要求「跟随最新」时保持自动即可。",
    risk: "write",
    parameters: {
      type: "object",
      properties: {
        objective: { type: "string", description: "新的目标原文。" },
        status: { type: "string", enum: ["active", "done"], description: "active 进行中，done 已完成。" },
        tasks: { type: "array", items: { type: "string" }, description: "可选：重新列几条任务。" },
        note: { type: "string", description: "为什么这样改，会记进目标历史。" },
      },
    },
    planLabel: "更新目标",
    preview(args) {
      if (args.objective) return String(args.objective).slice(0, 80);
      return args.status === "done" ? "标记完成" : "调整任务";
    },
    run(args, _config, _signal, host) {
      return updateGoal(host.session, args);
    },
  },
];

const todoTool = {
  id: "todo_write",
  name: "待办",
  description:
    "把一件多步任务记成清单，做到哪一步就更新哪一步。清单会显示在右侧「计划」页里，适合自己跟进长任务。",
  risk: "read",
  parameters: {
    type: "object",
    properties: {
      todos: {
        type: "array",
        items: {
          type: "object",
          properties: {
            content: { type: "string", description: "这一步做什么。" },
            status: { type: "string", enum: ["pending", "in_progress", "completed"], description: "状态。" },
          },
          required: ["content", "status"],
        },
        description: "完整清单，会替换旧清单。",
      },
    },
    required: ["todos"],
  },
  planLabel: "待办",
  preview(args) {
    return `${Array.isArray(args.todos) ? args.todos.length : 0} 项`;
  },
  run(args, _config, _signal, host) {
    const list = (Array.isArray(args.todos) ? args.todos : [])
      .slice(0, 30)
      .map((item, index) => ({
        id: `todo-${index + 1}`,
        content: String(item?.content ?? "").trim().slice(0, 200),
        status: ["pending", "in_progress", "completed"].includes(item?.status) ? item.status : "pending",
      }))
      .filter((item) => item.content);
    host.session.todos = list;
    host.emit("todos", { todos: list });
    const done = list.filter((item) => item.status === "completed").length;
    const running = list.find((item) => item.status === "in_progress");
    const lines = list
      .map((item) => `${item.status === "completed" ? "✓" : item.status === "in_progress" ? "▶" : "·"} ${item.content}`)
      .join("\n");
    return {
      summary: `${done}/${list.length} 已完成`,
      context: `工具「待办」更新后的清单：\n${lines || "（空）"}`,
      speech: list.length > 0 ? `待办已更新：${done}/${list.length} 完成${running ? `，正在做「${running.content}」` : ""}。` : "待办已清空。",
      detail: lines,
    };
  },
};

const questionTool = {
  id: "ask_user_question",
  name: "提问",
  description:
    "问用户一个必须由他决定的问题，给出最多 6 个选项。问题会停在对话里等用户点选，最多等五分钟。只在确实需要用户拍板时用。",
  risk: "read",
  parameters: {
    type: "object",
    properties: {
      question: { type: "string", description: "要问的问题。" },
      options: { type: "array", items: { type: "string" }, description: "候选项，最多 6 个。" },
    },
    required: ["question"],
  },
  planLabel: "提问",
  preview(args) {
    return String(args.question ?? "").slice(0, 120);
  },
  async run(args, _config, signal, host) {
    const question = String(args.question ?? "").trim();
    if (question.length < 2) throw new Error("问题太短。");
    const options = (Array.isArray(args.options) ? args.options : [])
      .map((item) => String(item ?? "").trim())
      .filter(Boolean)
      .slice(0, 6);
    const id = randomUUID();
    const entry = { id, question: question.slice(0, 500), options };
    questions.set(id, entry);
    host.session.pendingQuestion = id;
    host.emit("question", entry);
    const answer = await waitAnswer(id, signal);
    delete host.session.pendingQuestion;
    questions.delete(id);
    host.emit("question", { ...entry, answer, done: true });
    const text = answer ? `${question}\n用户回答：${answer}` : `${question}\n（用户暂时跳过了）`;
    return {
      summary: answer ? "已收到回答" : "用户跳过了",
      context: `工具「提问」的结果：${text}`,
      speech: text,
      detail: answer,
    };
  },
};

const BUILTIN_TOOLS = [
  ...fileTools,
  ...exploreTools,
  ...webTools,
  ...contextTools,
  ...goalTools,
  todoTool,
  questionTool,
  subagentTool,
];
const tools = [...BUILTIN_TOOLS];
let config = null;

const PORT = Number(process.env.ARCA_PORT) || 3871;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = process.env.ARCA_DATA ? path.resolve(process.env.ARCA_DATA) : path.join(ROOT, "data");
fs.mkdirSync(DATA, { recursive: true });
const CONFIG_PATH = path.join(DATA, "config.json");
const SESSIONS_PATH = path.join(DATA, "sessions.json");
const DIST = path.join(ROOT, "shell", "dist");

// 本地插件：data/plugins/<目录>/plugin.json + ESM 入口。加载失败只禁用该插件，不拖垮服务。
const PLUGIN_ROOT = path.join(DATA, "plugins");
const pluginState = { plugins: [] };
async function refreshPlugins() {
  const loaded = await loadPlugins(PLUGIN_ROOT);
  pluginState.plugins = loaded;
  const pluginTools = loaded.filter((plugin) => plugin.enabled).flatMap((plugin) => plugin.tools);
  tools.length = 0;
  tools.push(...BUILTIN_TOOLS, ...pluginTools);
  if (config) {
    let added = false;
    for (const tool of tools) {
      if (typeof config.skills[tool.id] !== "boolean") {
        config.skills[tool.id] = true;
        added = true;
      }
    }
    const alive = new Set(tools.map((tool) => tool.id));
    for (const id of Object.keys(config.skills)) {
      if (!alive.has(id)) {
        delete config.skills[id];
        added = true;
      }
    }
    if (added) writeJson(CONFIG_PATH, config);
  }
  return loaded;
}
await refreshPlugins();
const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".ico": "image/x-icon",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".map": "application/json; charset=utf-8",
};

// 预览用：图片、视频、音频、PDF 和 Office 文档
const MEDIA = {
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
  ".mov": "video/quicktime",
  ".m4v": "video/mp4",
  ".mkv": "video/x-matroska",
  ".ogv": "video/ogg",
  ".mp3": "audio/mpeg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".flac": "audio/flac",
  ".ogg": "audio/ogg",
  ".aac": "audio/aac",
  ".pdf": "application/pdf",
  ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  ".zip": "application/zip",
};

function mediaType(file) {
  const ext = path.extname(file).toLowerCase();
  return MIME[ext] || MEDIA[ext] || "application/octet-stream";
}
const defaultWorkspace = process.env.ARCA_WORKSPACE ? path.resolve(process.env.ARCA_WORKSPACE) : path.resolve(ROOT, "..");
fs.mkdirSync(defaultWorkspace, { recursive: true });

const QUICK_KINDS = ["new", "settings", "dock", "url", "file", "folder", "prompt"];
const DEFAULT_QUICK_ICONS = [
  { id: "quick-new", label: "新对话", icon: "＋", kind: "new", value: "" },
  { id: "quick-files", label: "文件夹", icon: "▤", kind: "dock", value: "files" },
  { id: "quick-code", label: "查看", icon: "▣", kind: "dock", value: "code" },
  { id: "quick-context", label: "上下文", icon: "◧", kind: "dock", value: "context" },
  { id: "quick-agents", label: "智能体", icon: "⬡", kind: "dock", value: "agents" },
  { id: "quick-usage", label: "用量", icon: "▦", kind: "settings", value: "usage" },
  { id: "quick-settings", label: "设置", icon: "⚙", kind: "settings", value: "" },
];

function normalizeQuickIcons(raw) {
  const list = Array.isArray(raw) ? raw : DEFAULT_QUICK_ICONS;
  const used = new Set();
  const icons = [];
  for (const item of list.slice(0, 12)) {
    if (!item || typeof item !== "object") continue;
    let id = typeof item.id === "string" && item.id.trim() ? item.id.trim().slice(0, 40) : "";
    while (!id || used.has(id)) id = `quick-${randomUUID().slice(0, 8)}`;
    used.add(id);
    let kind = QUICK_KINDS.includes(item.kind) ? item.kind : "dock";
    let value = String(item.value ?? "").slice(0, 400);
    // 旧配置把「用量」记成工作台页；现在它属于设置页，读入时顺手迁移。
    if (kind === "dock" && value === "usage") {
      kind = "settings";
      value = "usage";
    }
    icons.push({
      id,
      label: String(item.label ?? "").trim().slice(0, 12) || "快捷",
      icon: String(item.icon ?? "").trim().slice(0, 8) || "◇",
      kind,
      value,
    });
  }
  return icons.length > 0 ? icons : DEFAULT_QUICK_ICONS.map((item) => ({ ...item }));
}

const waiters = new Map();
const questions = new Map();

function waitAnswer(id, signal) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => finish(""), 5 * 60 * 1000);
    function finish(value) {
      clearTimeout(timer);
      const entry = questions.get(id);
      if (entry) questions.delete(id);
      resolve(value);
    }
    const entry = questions.get(id) ?? {};
    questions.set(id, { ...entry, settle: finish });
    if (signal) {
      signal.addEventListener(
        "abort",
        () => {
          finish("");
        },
        { once: true },
      );
    }
  });
}

const MODE_VALUES = ["ask", "approve", "auto"];

const DEFAULT_PRESETS = [
  {
    id: "chat",
    name: "只聊",
    mode: "ask",
    note: "不调用工具，只回答问题。",
    custom: false,
  },
  {
    id: "approve",
    name: "批准后动手",
    mode: "approve",
    note: "每次写入、替换和命令之前，都停下来等你点头。",
    custom: false,
  },
  {
    id: "auto",
    name: "放手自动",
    mode: "auto",
    note: "工具直接执行，适合已经确认过的整理和批量任务。",
    custom: false,
  },
  {
    id: "think",
    name: "深度思考",
    mode: "approve",
    thinking: true,
    temperature: 0.7,
    effort: "high",
    note: "打开思考链，慢一点，适合拆解复杂问题。",
    custom: false,
  },
];

function normalizePresets(raw) {
  const source = Array.isArray(raw) && raw.length ? raw : DEFAULT_PRESETS;
  const ids = new Set();
  const presets = [];
  for (const item of source.slice(0, 20)) {
    if (!item || typeof item !== "object") continue;
    if (item.id === "deepseek-code") continue;
    let id = String(item.id ?? "").trim().slice(0, 40) || `preset-${randomUUID().slice(0, 6)}`;
    while (ids.has(id)) id = `preset-${randomUUID().slice(0, 6)}`;
    ids.add(id);
    const mode = MODE_VALUES.includes(item.mode) ? item.mode : "approve";
    const thinking = typeof item.thinking === "boolean" ? item.thinking : null;
    const temperature =
      typeof item.temperature === "number" && item.temperature >= 0 && item.temperature <= 2
        ? Math.round(item.temperature * 100) / 100
        : null;
    const maxTokens =
      Number.isInteger(item.maxTokens) && item.maxTokens >= 256 && item.maxTokens <= 64_000 ? item.maxTokens : null;
    const effort = EFFORTS.includes(item.effort) ? item.effort : null;
    presets.push({
      id,
      name: String(item.name ?? "").trim().slice(0, 20) || "未命名预设",
      mode,
      thinking,
      temperature,
      maxTokens,
      effort,
      model: String(item.model ?? "").trim().slice(0, 120),
      note: String(item.note ?? "").trim().slice(0, 200),
      custom: Boolean(item.custom),
    });
  }
  return presets.length ? presets : DEFAULT_PRESETS.map((item) => ({ ...item }));
}

const PROVIDER_KEYS = ["deepseek", "openai", "anthropic", "opencode", "compatible"];
// 网关模型里 “关思考” 只能靠 reasoning_effort:"none"，"max" 是更深的思考档。
const EFFORTS = ["none", "low", "medium", "high", "xhigh", "max"];

const rawConfig = loadJson(CONFIG_PATH, {});
config = normalizeConfig(rawConfig);
// 旧配置里的「用量」快捷图标还挂在已移除的工作台页上，读入时顺手落盘迁移，免得编辑器里出现空选项。
if (rawConfig?.quickIcons && JSON.stringify(rawConfig.quickIcons) !== JSON.stringify(config.quickIcons)) {
  writeJson(CONFIG_PATH, config);
}

const loadedSessions = loadJson(SESSIONS_PATH, []);
const sessions = Array.isArray(loadedSessions) ? loadedSessions : [];
for (const session of sessions) {
  if (typeof session.workspace !== "string" || !session.workspace.trim()) session.workspace = config.workspace;
  session.surface = session.surface === "editor" ? "editor" : "agent";
  if (session.status === "running" || session.status === "attention") session.status = "idle";
  if (!Array.isArray(session.subagents)) session.subagents = [];
  if (!Array.isArray(session.todos)) session.todos = [];
  delete session.pendingQuestion;
  for (const agent of session.subagents) {
    if (agent.state === "running") {
      agent.state = "error";
      agent.summary = "上次会话结束前没有收尾";
      agent.endedAt = agent.endedAt ?? Date.now();
    }
  }
  ensureSurface(session);
  session.context = projectMessages(session, systemPrompt(), {
    nudge: false,
    limit: providerProfile(config).contextLimit,
  }).view;
}
const usage = new UsageStore(path.join(DATA, "usage.json"));
usage.seed(sessions);

// 会话进行中也落一次盘：窗口崩溃或重启时，已经发生的消息和步骤不会全丢。
let saveTimer = null;
function saveSessionsSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      writeJson(SESSIONS_PATH, sessions);
    } catch {
      // 写不进去不能影响对话
    }
  }, 250);
}
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    try {
      writeJson(SESSIONS_PATH, sessions);
    } catch {
      // 尽力而为
    }
    process.exit(0);
  });
}

function loadJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return fallback;
  }
}

function normalizeModelChoices(raw, current) {
  const list = Array.isArray(raw) ? raw : [];
  const out = [];
  const push = (value) => {
    const id = String(value ?? "").trim().slice(0, 120);
    if (id && !out.includes(id) && out.length < 40) out.push(id);
  };
  push(current);
  for (const item of list) push(item);
  return out;
}

function providerKeyOf(baseUrl) {
  try {
    const host = new URL(String(baseUrl ?? "")).hostname.toLowerCase();
    if (host.endsWith("deepseek.com")) return "deepseek";
    if (host.endsWith("openai.com")) return "openai";
    if (host.endsWith("anthropic.com")) return "anthropic";
    if (host.endsWith("opencode.ai")) return "opencode";
  } catch {
    return "compatible";
  }
  return "compatible";
}

function normalizeProviderModels(raw, key, model, choices) {
  const source = raw && typeof raw === "object" ? raw : {};
  const out = {};
  for (const name of PROVIDER_KEYS) {
    const item = source[name];
    if (!item || typeof item !== "object") continue;
    const savedModel = typeof item.model === "string" ? item.model.trim().slice(0, 120) : "";
    const list = normalizeModelChoices(item.choices, savedModel);
    if (savedModel || list.length) out[name] = { model: savedModel || list[0], choices: list };
  }
  const current = out[key] ?? { model: "", choices: [] };
  if (model) {
    current.model = model;
    current.choices = normalizeModelChoices([model, ...(choices ?? []), ...current.choices], model);
  }
  out[key] = current;
  return out;
}

// 按模型保存的调优档：切换模型时把这里的值物化进全局字段，界面和请求都按当前模型生效。
function normalizeModelProfiles(value) {
  const source = value && typeof value === "object" ? value : {};
  const out = {};
  for (const [model, raw] of Object.entries(source)) {
    const key = String(model).trim().slice(0, 120);
    if (!key || !raw || typeof raw !== "object") continue;
    const item = {};
    if (typeof raw.thinking === "boolean" || raw.thinking === null) item.thinking = raw.thinking;
    if (EFFORTS.includes(raw.effort) || raw.effort === null) item.effort = raw.effort ?? null;
    if (raw.temperature === null) item.temperature = null;
    else if (raw.temperature !== undefined && raw.temperature !== "" && Number.isFinite(Number(raw.temperature))) {
      item.temperature = Math.min(2, Math.max(0, Math.round(Number(raw.temperature) * 100) / 100));
    }
    if (raw.maxTokens === null) item.maxTokens = null;
    else if (raw.maxTokens !== undefined && raw.maxTokens !== "" && Number.isFinite(Number(raw.maxTokens))) {
      const tokens = Math.round(Number(raw.maxTokens));
      if (tokens >= 256 && tokens <= 64_000) item.maxTokens = tokens;
    }
    if (raw.contextLimit === null) item.contextLimit = null;
    else if (raw.contextLimit !== undefined && raw.contextLimit !== "" && validWindow(raw.contextLimit)) {
      item.contextLimit = validWindow(raw.contextLimit);
    }
    if (typeof raw.note === "string" && raw.note.trim()) item.note = raw.note.trim().slice(0, 80);
    if (typeof raw.prompt === "string" && raw.prompt.trim()) item.prompt = raw.prompt.trim().slice(0, 4000);
    if (Object.keys(item).length) out[key] = item;
  }
  return out;
}

const PROFILE_FIELDS = ["thinking", "effort", "temperature", "maxTokens", "contextLimit"];

function applyModelProfile(target, profile) {
  if (!profile || typeof profile !== "object") return target;
  for (const field of PROFILE_FIELDS) {
    if (Object.prototype.hasOwnProperty.call(profile, field)) target[field] = profile[field];
  }
  return target;
}

function normalizeConfig(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const skills = {};
  for (const tool of tools) {
    skills[tool.id] = typeof source.skills?.[tool.id] === "boolean" ? source.skills[tool.id] : true;
  }
  const modePresets = normalizePresets(source.modePresets);
  const model =
    typeof source.model === "string" && source.model.trim() ? source.model.trim() : "deepseek-chat";
  const baseUrl =
    typeof source.baseUrl === "string" && source.baseUrl.trim() ? source.baseUrl.trim() : "https://api.deepseek.com";
  const modelChoices = normalizeModelChoices(source.modelChoices, model);
  return {
    workspace: typeof source.workspace === "string" && source.workspace.trim() ? source.workspace.trim() : defaultWorkspace,
    baseUrl,
    model,
    modelChoices,
    providerModels: normalizeProviderModels(source.providerModels, providerKeyOf(baseUrl), model, modelChoices),
    apiKey: typeof source.apiKey === "string" ? source.apiKey : "",
    thinking: typeof source.thinking === "boolean" ? source.thinking : null,
    temperature:
      typeof source.temperature === "number" && source.temperature >= 0 && source.temperature <= 2
        ? source.temperature
        : null,
    maxTokens:
      Number.isInteger(source.maxTokens) && source.maxTokens >= 256 && source.maxTokens <= 64_000
        ? source.maxTokens
        : null,
    effort: EFFORTS.includes(source.effort) ? source.effort : null,
    contextLimit: validWindow(source.contextLimit),
    modelProfiles: normalizeModelProfiles(source.modelProfiles),
    skills,
    quickIcons: normalizeQuickIcons(source.quickIcons),
    modePresets,
    defaultPreset: modePresets.some((preset) => preset.id === source.defaultPreset)
      ? source.defaultPreset
      : modePresets.find((preset) => preset.mode === "approve")?.id ?? modePresets[0].id,
  };
}

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value, null, 2));
  fs.renameSync(temporary, file);
}

function validWindow(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 8000) return null;
  return Math.min(Math.round(number), 2_000_000);
}

function projection(session, mode, skipId) {
  const profile = providerProfile(config);
  const withTools = mode !== "ask" && enabledTools().length > 0;
  return projectMessages(session, systemPrompt(), {
    nudge: mode !== "ask" && config.skills.compress !== false,
    skipId,
    limit: profile.contextLimit,
    keepReasoning: profile.id === "deepseek" && profile.thinking && withTools,
  });
}

function publicMessage(message) {
  if (!message?.replay) return message;
  const copy = { ...message };
  delete copy.replay;
  return copy;
}

function publicConfig() {
  const profile = providerProfile(config);
  const pluginOf = new Map();
  for (const plugin of pluginState.plugins) {
    for (const tool of plugin.tools) pluginOf.set(tool.id, plugin.id);
  }
  return {
    workspace: config.workspace,
    baseUrl: config.baseUrl,
    model: config.model,
    modelChoices: config.modelChoices,
    providerModels: config.providerModels,
    modelTuning: modelTuning(config),
    hasKey: Boolean(config.apiKey),
    provider: profile.id,
    providerLabel: profile.label,
    wireModel: profile.wireModel,
    legacyModel: profile.legacy,
    contextLimit: profile.contextLimit,
    contextCustom: profile.contextCustom,
    thinking: profile.thinking,
    thinkingAuto: config.thinking === null,
    thinkingKind: profile.thinkingKind,
    temperature: config.temperature,
    maxTokens: config.maxTokens,
    effort: config.effort,
    modelProfiles: config.modelProfiles,
    efforts: EFFORTS,
    modelNotes: modelTuning(config).notes,
    skills: config.skills,
    quickIcons: config.quickIcons,
    modePresets: config.modePresets,
    defaultPreset: config.defaultPreset,
    catalog: tools.map((tool) => ({
      id: tool.id,
      name: tool.name,
      description: tool.description,
      risk: tool.risk,
      plugin: pluginOf.get(tool.id) ?? null,
    })),
  };
}

function publicSession(session) {
  return {
    id: session.id,
    title: session.title,
    status: session.status,
    workspace: session.workspace,
    updatedAt: session.updatedAt,
    messages: session.messages.map(publicMessage),
    surface: session.surface ?? "agent",
    plan: session.plan,
    context: session.context ?? null,
    goal: session.goal ?? null,
    subagents: session.subagents ?? [],
    todos: session.todos ?? [],
    lastUsage: session.lastUsage ?? null,
  };
}

// ---- 目标：跟着用户最新的输入自动改，模型或用户手动改过就锁定，直到再打开自动 ----

function blankGoal(objective) {
  const now = Date.now();
  return {
    objective,
    status: "active",
    tasks: [],
    revision: 1,
    manual: false,
    createdAt: now,
    updatedAt: now,
    history: [{ at: now, kind: "created", text: objective }],
  };
}

function pushGoalHistory(goal, kind, text) {
  if (!goal) return;
  goal.history = Array.isArray(goal.history) ? goal.history : [];
  goal.history.push({ at: Date.now(), kind, text: String(text ?? "").slice(0, 400) });
  if (goal.history.length > 16) goal.history.splice(0, goal.history.length - 16);
}

function noteGoal(session, text) {
  if (!session.goal || session.goal.status === "done") session.goal = blankGoal(text);
  else if (!session.goal.manual && session.goal.objective !== text) {
    session.goal.objective = text;
    session.goal.revision = (session.goal.revision || 0) + 1;
    session.goal.updatedAt = Date.now();
    pushGoalHistory(session.goal, "update", text);
  }
  return session.goal ?? null;
}

function syncGoalTasks(session, plan) {
  const goal = session.goal;
  if (!goal) return;
  const steps = Array.isArray(plan) ? plan : session.plan ?? [];
  goal.tasks = steps.map((step) => ({ id: step.id, label: step.label, state: step.state }));
  goal.updatedAt = Date.now();
}

function renderGoal(goal) {
  if (!goal) return "还没有目标。发出第一条消息后，这里会跟着写。";
  const tasks = (goal.tasks ?? [])
    .map((task) => `- [${task.state === "done" ? "x" : task.state === "run" ? "~" : " "}] ${task.label}`)
    .join("\n");
  const history = (goal.history ?? [])
    .slice(-4)
    .map((item) => `${new Date(item.at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })} ${item.text}`)
    .join("\n");
  return [
    `目标（${goal.status === "done" ? "已完成" : "进行中"} · 第 ${goal.revision} 次）`,
    goal.objective,
    tasks ? `\n任务：\n${tasks}` : "",
    history ? `\n变更：\n${history}` : "",
  ].join("\n");
}

function updateGoal(session, args) {
  const objective = String(args.objective ?? "").trim().slice(0, 400);
  if (!session.goal) session.goal = blankGoal(objective || "未命名目标");
  const goal = session.goal;
  if (objective) {
    goal.objective = objective;
    goal.manual = true;
    pushGoalHistory(goal, "manual", objective);
  }
  if (args.status === "done") {
    goal.status = "done";
    pushGoalHistory(goal, "done", "标记完成");
  } else if (args.status === "active") {
    goal.status = "active";
  }
  if (Array.isArray(args.tasks)) {
    goal.tasks = args.tasks
      .filter((label) => typeof label === "string" && label.trim())
      .slice(0, 20)
      .map((label, index) => ({ id: `t${index + 1}`, label: label.trim().slice(0, 80), state: goal.tasks?.[index]?.state ?? "wait" }));
  }
  if (args.note) pushGoalHistory(goal, "note", args.note);
  goal.revision = (goal.revision || 0) + 1;
  goal.updatedAt = Date.now();
  const speech = renderGoal(goal);
  return {
    summary: goal.status === "done" ? "目标已完成" : `${goal.tasks?.length ?? 0} 项任务`,
    context: speech,
    speech,
    detail: speech,
  };
}

function markSubagent(session, predicate, patch, emit, toolId) {
  const agents = Array.isArray(session.subagents) ? session.subagents : (session.subagents = []);
  const agent = [...agents].reverse().find(predicate);
  if (!agent) return null;
  Object.assign(agent, patch);
  agent.endedAt = agent.endedAt ?? Date.now();
  usage.noteAgent(session, agent);
  if (emit) emit("subagent", { toolId, ...agent, text: agent.detail?.slice(0, 600) ?? agent.summary });
  return agent;
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    let settled = false;
    const fail = (error) => {
      if (settled) return;
      settled = true;
      reject(error);
    };
    const succeed = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 1_000_000) {
        fail(new Error("请求太大"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      if (chunks.length === 0) {
        succeed({});
        return;
      }
      try {
        succeed(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch (error) {
        fail(error);
      }
    });
    req.on("error", fail);
  });
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
  });
  res.end(JSON.stringify(body));
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function sendFile(res, file, status = 200) {
  res.writeHead(status, {
    "content-type": MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream",
    "cache-control": "no-cache",
    "access-control-allow-origin": "*",
  });
  fs.createReadStream(file).pipe(res);
}

// 打包后的前端就放在 shell/dist，Electron 窗口直接从这里加载，不再需要 vite。
function serveStatic(res, pathname, method) {
  if (method !== "GET" && method !== "HEAD") return false;
  let rel;
  try {
    rel = decodeURIComponent(pathname);
  } catch {
    return false;
  }
  if (rel === "/" || rel === "") rel = "/index.html";
  const target = path.join(DIST, path.normalize(rel).replace(/^[/\\]+/, ""));
  if (target !== DIST && !target.startsWith(DIST + path.sep)) return false;
  if (fs.existsSync(target) && fs.statSync(target).isFile()) {
    sendFile(res, target);
    return true;
  }
  if (!path.extname(target)) {
    const index = path.join(DIST, "index.html");
    if (fs.existsSync(index)) {
      sendFile(res, index);
      return true;
    }
  }
  return false;
}

async function speak(send, text, isAborted) {
  const size = 14;
  const gap = 16;
  for (let index = 0; index < text.length; index += size) {
    if (isAborted()) return;
    send(text.slice(index, index + size));
    await delay(gap);
  }
}

// 当前模型的自定义行为提示优先；没写就沿用内置的家族提示。
function tuningNotes() {
  const custom = config.modelProfiles?.[config.model]?.prompt;
  if (custom) return [`用户为 ${config.model} 设定的行为要求：\n${custom}`];
  return modelTuning(config).notes;
}

function systemPrompt() {
  return [
    "你是 RUN-LITE，跑在用户自己的 Windows 上的桌面代理。",
    `当前工作区是 ${config.workspace}。`,
    "用中文回答，先给结论，句子短，不要寒暄。",
    "查看目录、读取文件、搜索文本、写入文件、替换文本、运行命令，都调用对应工具，不要编造文件内容和命令输出。",
    "改已有文件时用替换文本，原文要唯一。不要为了一处修改去整文件覆盖。",
    "路径用相对工作区的路径。只有工具结果出现之后，才能说这一步已经完成。",
    "图形界面这一步还没有接上，不要假装已经点击了鼠标。",
    "需要分头查文件时，调用子智能体，不要把整段历史塞给它。",
    ...tuningNotes(),
  ].join("");
}

function enabledTools() {
  return tools.filter((tool) => config.skills[tool.id] !== false);
}

function clipModel(text) {
  // 工具结果完整交给模型：读文件和命令输出都不再截断。
  return String(text ?? "");
}

async function streamModel(messages, send, _isAborted, signal, toolDefs, sendThink, sessionId = "") {
  return streamChat({ config, messages, tools: toolDefs, send, sendThink, signal, sessionId });
}

function toolFile(toolId, args, workspace = config.workspace) {
  if (!["read_file", "write_file", "replace_text"].includes(toolId)) return "";
  const asked = args && typeof args.path === "string" ? args.path.trim() : "";
  if (!asked) return "";
  try {
    const located = resolveInside(workspace, asked);
    return located.rel ? located.rel.replace(/\\/g, "/") : "";
  } catch {
    return "";
  }
}

function safePreview(toolDef, args) {
  try {
    return String(toolDef.preview(args ?? {}, config) ?? "");
  } catch (error) {
    return error instanceof Error ? error.message : "无法预览";
  }
}

async function performTool(session, assistant, plan, emit, isAborted, signal, mode, toolDef, args, depth = 0) {
  // 每个会话锁住自己的 workspace：切换会话/工作区不能改变正在跑的工具落点。
  const workspace = session.workspace || config.workspace;
  const toolConfig = workspace && workspace !== config.workspace ? { ...config, workspace } : config;
  const step = {
    id: randomUUID(),
    label: toolDef.planLabel,
    state: mode === "approve" ? "wait" : "run",
  };
  const replyIndex = plan.findIndex((item) => item.id === "reply");
  plan.splice(replyIndex === -1 ? plan.length : replyIndex, 0, step);
  const tool = {
    id: randomUUID(),
    name: toolDef.name,
    risk: toolDef.risk,
    state: mode === "approve" ? "need_approval" : "running",
    summary: safePreview(toolDef, args),
  };
  const target = toolFile(toolDef.id, args, workspace);
  if (target) tool.file = target;
  assistant.tools.push(tool);
  emit("plan", { steps: plan });
  emit("tool", tool);
  saveSessionsSoon();

  if (mode === "approve") {
    session.status = "attention";
    session.pendingTool = tool.id;
    emit("status", { status: "attention" });
    // 页面关掉或者连接断了，这个等待必须自己结束，否则会话会永远卡在「等你点头」
    const approved = await new Promise((resolve) => {
      waiters.set(tool.id, resolve);
      const quit = () => resolve("broken");
      if (signal) {
        if (signal.aborted) quit();
        else signal.addEventListener("abort", quit, { once: true });
      }
    });
    waiters.delete(tool.id);
    session.pendingTool = null;
    if (approved === "broken") {
      tool.state = "denied";
      tool.summary = "连接断了，这一步没有执行";
      step.state = "done";
      emit("tool", tool);
  saveSessionsSoon();
      emit("plan", { steps: plan });
      return { aborted: true };
    }
    if (isAborted()) return { aborted: true };
    if (!approved) {
      tool.state = "denied";
      tool.summary = "已拒绝";
      step.state = "done";
      emit("tool", tool);
  saveSessionsSoon();
      emit("plan", { steps: plan });
      return { denied: true, context: "用户拒绝了这一步，没有执行。" };
    }
    tool.state = "running";
    step.state = "run";
    emit("tool", tool);
  saveSessionsSoon();
    emit("plan", { steps: plan });
    emit("status", { status: "running" });
  }

  if (isAborted()) return { aborted: true };

  try {
    const result = await toolDef.run(args ?? {}, toolConfig, signal, {
      session,
      assistant,
      plan,
      emit,
      isAborted,
      signal,
      mode,
      depth,
      toolId: tool.id,
    });
    tool.state = "done";
    tool.summary = result.summary;
    if (result.detail) tool.detail = String(result.detail);
    step.state = "done";
    emit("tool", tool);
  saveSessionsSoon();
    emit("plan", { steps: plan });
    return { ok: true, result };
  } catch (error) {
    if (isAborted() || error?.name === "AbortError") {
      if (toolDef.id === "subagent") {
        markSubagent(session, (agent) => agent.state === "running", { state: "error", summary: "已停止" }, emit, tool.id);
      }
      return { aborted: true };
    }
    const message = error instanceof Error ? error.message : "这一步没有完成";
    if (toolDef.id === "subagent") {
      markSubagent(session, (agent) => agent.state === "running", { state: "error", summary: message }, emit, tool.id);
    }
    tool.state = "error";
    tool.summary = message;
    step.state = "done";
    emit("tool", tool);
  saveSessionsSoon();
    emit("plan", { steps: plan });
    return { error: true, context: `工具失败：${message}` };
  }
}

function localHelp(mode) {
  if (mode === "ask") {
    return "询问模式只回答，不调用技能。要查看目录、读取、搜索、写入或运行命令，把模式换成「批准」。";
  }
    return "现在可以直接做这些：查看目录、读取文本、搜索、写入文件、替换文件里的一段原文、在工作区里运行命令，也可以派子智能体分头去查。\n\n改已有文件用「替换 `路径` 里的 `原文` 为 `新文字`」。上下文变长以后，用「压缩 1-4：你的摘要」收起较早的序号，原文还在。说「上下文状态」可以看占比。\n\n试试「看看这个工作区里有什么」「读取 `run.bat`」「搜索 RUN-LITE」，或「运行 `Get-ChildItem`」。写入、替换和命令会先出现批准卡。觉得每一步都确认太慢，可以换成「自动」。\n\n接上模型后，由模型决定何时调用这些技能，思考过程会单独显示。";
}

async function runLocal(session, assistant, plan, emit, isAborted, signal, text, mode, sendToken) {
  const reply = plan.find((step) => step.id === "reply");
  if (reply) {
    reply.state = "run";
    emit("plan", { steps: plan });
  }
  const intent = mode === "ask" ? null : contextIntent(text) || localIntent(text);
  if (!intent) {
    await speak(sendToken, localHelp(mode), isAborted);
    if (!isAborted()) publishContext(session, emit, mode);
    return isAborted() ? "aborted" : "ok";
  }
  const toolDef = tools.find((tool) => tool.id === intent.id);
  if (!toolDef || config.skills[toolDef.id] === false) {
    await speak(sendToken, `${toolDef?.name ?? "这个技能"}关着。到「技能」里打开后可以再试一次。`, isAborted);
    if (!isAborted()) publishContext(session, emit, mode);
    return isAborted() ? "aborted" : "ok";
  }
  const outcome = await performTool(session, assistant, plan, emit, isAborted, signal, mode, toolDef, intent.args);
  if (outcome.aborted || isAborted()) return "aborted";
  const speech = outcome.result?.speech || (outcome.denied ? "这一步已取消，没有执行。" : outcome.context);
  await speak(sendToken, speech || "这一步没有结果。", isAborted);
  publishContext(session, emit, mode);
  return isAborted() ? "aborted" : "ok";
}

async function runModel(session, assistant, plan, emit, isAborted, signal, mode, sendToken) {
  const defs = mode === "ask" ? [] : enabledTools();
  let packed = projection(session, mode, assistant.id);
  session.context = packed.view;
  emit("context", packed.view);
  if (packed.view.pressure >= 1) {
    await speak(
      sendToken,
      "可见上下文已经超过窗口估算。这一轮不请求模型。请先压缩较早的序号，例如「压缩 1-4：摘要」。当前问题会留在上下文里，原文也不会删。",
      isAborted,
    );
    return isAborted() ? "aborted" : "ok";
  }
  let history = packed.messages;
  let hitLimit = false;

  const sendThink = (chunk) => {
    if (isAborted()) return;
    assistant.thinking = `${assistant.thinking || ""}${chunk}`.slice(0, 200_000);
    emit("think", { text: chunk });
  };

  const maxRounds = 12;
  for (let round = 0; round < maxRounds; round += 1) {
    if (isAborted()) return "aborted";
    const reply = plan.find((step) => step.id === "reply");
    if (reply) reply.state = "run";
    emit("plan", { steps: plan });
    const result = await streamModel(history, sendToken, isAborted, signal, defs, sendThink, session.id);
    if (result.usage) {
      session.lastUsage = { ...result.usage, at: Date.now() };
      emit("usage", session.lastUsage);
    }
    if (isAborted()) return "aborted";
    if (!result.toolCalls.length) {
      hitLimit = false;
      break;
    }
    hitLimit = round === 5;
    const assistantTurn = {
      role: "assistant",
      content: result.content || "",
    };
    if (result.thinking) assistantTurn.reasoning_content = result.thinking;
    if (result.replay) assistantTurn.replay = result.replay;
    if (result.toolCalls.length) {
      assistantTurn.tool_calls = result.toolCalls.map((call) => ({
        id: call.id,
        type: "function",
        function: { name: call.name, arguments: call.arguments },
      }));
    } else if (result.replay) assistant.replay = result.replay;
    const exchange = [assistantTurn];
    let compressed = false;
    for (const call of result.toolCalls) {
      if (isAborted()) return "aborted";
      const toolDef = tools.find((tool) => tool.id === call.name);
      let context = "";
      if (!toolDef || config.skills[call.name] === false) {
        context = "这个技能没有开启，或没有这个工具。";
      } else {
        let parsed = {};
        try {
          parsed = JSON.parse(call.arguments || "{}");
        } catch {
          context = "工具参数不是合法的 JSON。";
        }
        if (!context) {
          const outcome = await performTool(session, assistant, plan, emit, isAborted, signal, mode, toolDef, parsed);
          if (outcome.aborted || isAborted()) return "aborted";
          context = clipModel(outcome.result?.context || outcome.context || "没有结果。");
          if (call.name === "compress") compressed = true;
        }
      }
      exchange.push({ role: "tool", tool_call_id: call.id, content: context });
    }
    if (compressed) {
      packed = projection(session, mode, assistant.id);
      session.context = packed.view;
      emit("context", packed.view);
      history = packed.messages.concat(exchange);
    } else {
      history = history.concat(exchange);
    }
  }

  publishContext(session, emit, mode);
  if (hitLimit) await speak(sendToken, "\n\n连续调用工具已到上限，先停在这里。", isAborted);
  if (!assistant.content.trim() && assistant.tools.length === 0 && !assistant.thinking) {
    await speak(sendToken, "模型没有返回内容。", isAborted);
  }
  return isAborted() ? "aborted" : "ok";
}

function publishContext(session, emit, mode) {
  const packed = projection(session, mode, session.messages.at(-1)?.id);
  session.context = packed.view;
  emit("context", packed.view);
  return packed;
}

async function runSubagent(args, signal, host) {
  const task = String(args.task ?? "").trim().slice(0, 2000);
  if (!task) throw new Error("没有交给子智能体的任务。");
  if (host?.depth) throw new Error("子智能体不能再派生子智能体。");
  if (!Array.isArray(host.session.subagents)) host.session.subagents = [];
  const agent = {
    id: randomUUID(),
    task,
    state: "running",
    startedAt: Date.now(),
    model: config.model,
    tokens: 0,
    summary: "",
    detail: "",
  };
  host.session.subagents.push(agent);
  host.emit("subagent", { toolId: host.toolId, ...agent, text: `正在单独处理：${task.slice(0, 80)}` });
  const allowed = fileTools.filter((tool) => config.skills[tool.id] !== false);
  let speech = "";
  if (!config.apiKey) {
    const intent = localIntent(task);
    const toolDef = intent && allowed.find((tool) => tool.id === intent.id);
    if (!toolDef) {
      speech = "子智能体这一轮只接目录、读取、搜索、写入和命令。把任务写具体一点，例如「看看工作区」或「读取 `run.bat`」。";
    } else {
      const outcome = await performTool(
        host.session,
        host.assistant,
        host.plan,
        host.emit,
        host.isAborted,
        signal,
        host.mode,
        toolDef,
        intent.args,
        1,
      );
      if (outcome.aborted) {
        const error = new Error("已停止");
        error.name = "AbortError";
        throw error;
      }
      speech = outcome.result?.speech || outcome.context || "子智能体没有结果。";
    }
  } else {
    const messages = [
      {
        role: "system",
        content: "你是 RUN-LITE 的子智能体。只完成这一件小事，用中文，先给结论。不要派生子智能体，不要压缩上下文。",
      },
      { role: "user", content: task },
    ];
    for (let round = 0; round < 6; round += 1) {
      const result = await streamModel(messages, () => {}, host.isAborted, signal, allowed, undefined, host.session?.id ?? "");
      if (host.isAborted()) {
        const error = new Error("已停止");
        error.name = "AbortError";
        throw error;
      }
      if (!result.toolCalls.length) {
        speech = result.content || "子智能体没有返回内容。";
        break;
      }
      const assistantTurn = {
        role: "assistant",
        content: result.content || "",
        tool_calls: result.toolCalls.map((call) => ({
          id: call.id,
          type: "function",
          function: { name: call.name, arguments: call.arguments },
        })),
      };
      if (result.thinking) assistantTurn.reasoning_content = result.thinking;
      if (result.replay) assistantTurn.replay = result.replay;
      messages.push(assistantTurn);
      for (const call of result.toolCalls) {
        const toolDef = allowed.find((tool) => tool.id === call.name);
        let context = "子智能体不能使用这个技能。";
        if (toolDef) {
          try {
            const parsed = JSON.parse(call.arguments || "{}");
            const outcome = await performTool(
              host.session,
              host.assistant,
              host.plan,
              host.emit,
              host.isAborted,
              signal,
              host.mode,
              toolDef,
              parsed,
              1,
            );
            if (outcome.aborted) {
              const error = new Error("已停止");
              error.name = "AbortError";
              throw error;
            }
            context = clipModel(outcome.result?.context || outcome.context || "没有结果。");
          } catch (error) {
            if (error?.name === "AbortError") throw error;
            context = "参数不是合法的 JSON。";
          }
        }
        messages.push({ role: "tool", tool_call_id: call.id, content: context });
      }
    }
    if (!speech) speech = "子智能体连续调用工具到了上限。";
  }
  const detail = speech.slice(0, 1500);
  agent.state = "done";
  agent.summary = speech.replace(/\s+/g, " ").slice(0, 240);
  agent.detail = speech.slice(0, 4000);
  agent.endedAt = Date.now();
  usage.noteAgent(host.session, agent);
  host.emit("subagent", { toolId: host.toolId, ...agent, text: detail.slice(0, 600) });
  return { summary: "子智能体已返回", context: `子智能体的结果：\n${speech}`, speech, detail };
}

async function runTurn(session, body, emit, isAborted, signal) {
  const text = String(body.text ?? "").trim().slice(0, 8000);
  const mode = ["ask", "approve", "auto"].includes(body.mode) ? body.mode : "approve";
  if (!text) throw new Error("内容是空的");

  const userMessage = { id: randomUUID(), role: "user", content: text, tools: [] };
  session.messages.push(userMessage);
  stamp(session, userMessage);
  noteGoal(session, text);
  if (session.title === "新会话") session.title = text.replace(/\s+/g, " ").slice(0, 22);
  session.updatedAt = Date.now();
  session.status = "running";

  const assistant = { id: randomUUID(), role: "assistant", content: "", thinking: "", tools: [] };
  session.messages.push(assistant);
  stamp(session, assistant);
  saveSessionsSoon();
  emit("started", { session: publicSession(session), assistantId: assistant.id });

  const sendToken = (chunk) => {
    if (isAborted()) return;
    assistant.content += chunk;
    emit("token", { text: chunk });
  };

  const plan = [
    { id: "hear", label: "记下要求", state: "done" },
    { id: "reply", label: config.apiKey ? "模型流式回复" : "整理回复", state: "wait" },
  ];
  session.plan = plan;
  syncGoalTasks(session, plan);
  emit("plan", { steps: plan });
  emit("goal", session.goal);
  emit("status", { status: "running" });

  try {
    const outcome = config.apiKey
      ? await runModel(session, assistant, plan, emit, isAborted, signal, mode, sendToken)
      : await runLocal(session, assistant, plan, emit, isAborted, signal, text, mode, sendToken);
    if (outcome === "aborted" || isAborted()) {
      session.status = "idle";
      session.pendingTool = null;
      session.updatedAt = Date.now();
      writeJson(SESSIONS_PATH, sessions);
      return;
    }
    finish(session, plan, emit);
    usage.record(session, userMessage.seq);
  } catch (error) {
    if (isAborted() || error?.name === "AbortError") {
      session.status = "idle";
      session.pendingTool = null;
      session.updatedAt = Date.now();
      writeJson(SESSIONS_PATH, sessions);
      return;
    }
    throw error;
  }
}

function finish(session, plan, emit) {
  const reply = plan.find((step) => step.id === "reply");
  if (reply) reply.state = "done";
  session.plan = plan;
  syncGoalTasks(session, plan);
  for (const agent of session.subagents ?? []) {
    if (agent.state !== "running") continue;
    agent.state = "error";
    agent.summary = agent.summary || "随会话结束";
    agent.endedAt = agent.endedAt ?? Date.now();
  }
  session.status = "idle";
  session.pendingTool = null;
  session.updatedAt = Date.now();
  emit("plan", { steps: plan });
  emit("goal", session.goal);
  emit("status", { status: "idle" });
  emit("done", { session: publicSession(session) });
  writeJson(SESSIONS_PATH, sessions);
}

function findSession(id) {
  return sessions.find((item) => item.id === decodeURIComponent(id));
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  // 桌面窗口直接从运行时加载界面，路径会是 /api/xxx；vite 代理过来时则是 /xxx。两种都认。
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
    url.pathname = url.pathname.slice(4) || "/";
  }

  if (req.method === "OPTIONS") {
    res.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
      "access-control-allow-headers": "content-type",
    });
    res.end();
    return;
  }

  try {
    if (req.method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === "GET" && url.pathname === "/config") {
      sendJson(res, 200, publicConfig());
      return;
    }

    if (req.method === "PUT" && url.pathname === "/config") {
      const body = await readBody(req);
      const next = { ...config, skills: { ...config.skills }, modelChoices: [...(config.modelChoices ?? [])], providerModels: { ...(config.providerModels ?? {}) } };
      if (typeof body.workspace === "string" && body.workspace.trim()) {
        const workspace = path.resolve(body.workspace.trim());
        if (!fs.existsSync(workspace) || !fs.statSync(workspace).isDirectory()) {
          sendJson(res, 400, { error: "工作区不存在，或不是一个文件夹。" });
          return;
        }
        next.workspace = workspace;
      }
      if (typeof body.baseUrl === "string" && body.baseUrl.trim()) {
        let parsed;
        try {
          parsed = new URL(body.baseUrl.trim());
        } catch {
          parsed = null;
        }
        if (!parsed || (parsed.protocol !== "http:" && parsed.protocol !== "https:")) {
          sendJson(res, 400, { error: "接口地址需要以 http 或 https 开头。" });
          return;
        }
        next.baseUrl = body.baseUrl.trim();
      }
      if (typeof body.model === "string" && body.model.trim()) next.model = body.model.trim();
      if (typeof body.apiKey === "string") next.apiKey = body.apiKey.trim();
      if (typeof body.thinking === "boolean") next.thinking = body.thinking;
      else if (body.thinking === null) next.thinking = null;
      if (body.contextLimit === null) next.contextLimit = null;
      else if (body.contextLimit !== undefined && body.contextLimit !== "") {
        const windowLimit = validWindow(body.contextLimit);
        if (!windowLimit) {
          sendJson(res, 400, { error: "窗口需要在 8000 和 200 万之间，留空则按模型估算。" });
          return;
        }
        next.contextLimit = windowLimit;
      }
      if (body.temperature === null) next.temperature = null;
      else if (body.temperature !== undefined && body.temperature !== "") {
        const value = Number(body.temperature);
        if (!Number.isFinite(value) || value < 0 || value > 2) {
          sendJson(res, 400, { error: "温度需要在 0 和 2 之间，留空则用模型默认值。" });
          return;
        }
        next.temperature = Math.round(value * 100) / 100;
      }
      if (body.maxTokens === null) next.maxTokens = null;
      else if (body.maxTokens !== undefined && body.maxTokens !== "") {
        const value = Math.round(Number(body.maxTokens));
        if (!Number.isFinite(value) || value < 256 || value > 64_000) {
          sendJson(res, 400, { error: "最大输出需要在 256 和 64000 之间，留空则用模型默认值。" });
          return;
        }
        next.maxTokens = value;
      }
      if (body.effort === null) next.effort = null;
      else if (body.effort !== undefined && body.effort !== "") {
        if (!EFFORTS.includes(body.effort)) {
          sendJson(res, 400, { error: "推理力度只能是 无/低/中/高/极高/最高，留空则用模型默认值。" });
          return;
        }
        next.effort = body.effort;
      }
      if (body.skills && typeof body.skills === "object") {
        for (const tool of tools) {
          if (typeof body.skills[tool.id] === "boolean") next.skills[tool.id] = body.skills[tool.id];
        }
      }
      if (Array.isArray(body.quickIcons)) next.quickIcons = normalizeQuickIcons(body.quickIcons);
      else if (body.quickIcons === null) next.quickIcons = DEFAULT_QUICK_ICONS.map((item) => ({ ...item }));
      if (Array.isArray(body.modelChoices)) next.modelChoices = normalizeModelChoices(body.modelChoices, next.model);
      if (body.providerModels && typeof body.providerModels === "object") next.providerModels = { ...body.providerModels };
      if (body.modelProfiles && typeof body.modelProfiles === "object") next.modelProfiles = normalizeModelProfiles(body.modelProfiles);
      if (Array.isArray(body.modePresets)) {
        next.modePresets = normalizePresets(body.modePresets);
        if (!next.modePresets.some((preset) => preset.id === next.defaultPreset)) {
          next.defaultPreset = next.modePresets[0].id;
        }
      }
      if (typeof body.defaultPreset === "string") {
        if (next.modePresets.some((preset) => preset.id === body.defaultPreset)) next.defaultPreset = body.defaultPreset;
        else {
          sendJson(res, 400, { error: "找不到这个预设。" });
          return;
        }
      }
      next.modelChoices = normalizeModelChoices(next.modelChoices, next.model);
      next.providerModels = normalizeProviderModels(next.providerModels, providerKeyOf(next.baseUrl), next.model, next.modelChoices);
      // 换模型（或刚调过档位）时，把该模型的调优值物化到全局字段，请求和界面都按新模型生效。
      const switchedModel = typeof body.model === "string" && Boolean(body.model.trim()) && body.model.trim() !== config.model;
      if ((switchedModel || body.modelProfiles !== undefined) && next.modelProfiles?.[next.model]) {
        applyModelProfile(next, next.modelProfiles[next.model]);
      }
      Object.assign(config, next);
      writeJson(CONFIG_PATH, config);
      sendJson(res, 200, publicConfig());
      return;
    }


    if (req.method === "POST" && url.pathname === "/models") {
      const body = await readBody(req);
      const trial = {
        ...config,
        baseUrl: typeof body.baseUrl === "string" && body.baseUrl.trim() ? body.baseUrl.trim() : config.baseUrl,
      };
      if (typeof body.apiKey === "string" && body.apiKey.trim()) trial.apiKey = body.apiKey.trim();
      if (!trial.apiKey) {
        sendJson(res, 400, { error: "先填写密钥。" });
        return;
      }
      try {
        const models = await fetchModels(trial);
        sendJson(res, 200, { models });
      } catch (error) {
        const message = error instanceof Error ? error.message : "拉取失败";
        sendJson(res, 400, { error: message });
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/config/test") {
      const body = await readBody(req);
      const trial = {
        ...config,
        baseUrl: typeof body.baseUrl === "string" && body.baseUrl.trim() ? body.baseUrl.trim() : config.baseUrl,
        model: typeof body.model === "string" && body.model.trim() ? body.model.trim() : config.model,
        thinking: typeof body.thinking === "boolean" ? body.thinking : config.thinking,
        contextLimit: body.contextLimit === null || body.contextLimit === "" ? null : validWindow(body.contextLimit) ?? config.contextLimit,
      };
      if (typeof body.apiKey === "string" && body.apiKey.trim()) trial.apiKey = body.apiKey.trim();
      if (!trial.apiKey) {
        sendJson(res, 400, { error: "先填写密钥。" });
        return;
      }
      try {
        const result = await probeModel(trial, AbortSignal.timeout(25_000));
        sendJson(res, 200, result);
      } catch (error) {
        const message = error instanceof Error ? error.message : "探测失败";
        sendJson(res, 400, { error: message });
      }
      return;
    }

    if (req.method === "GET" && url.pathname === "/files") {
      sendJson(res, 200, listTree(config, url.searchParams.get("path") ?? ""));
      return;
    }

    if (req.method === "GET" && url.pathname === "/raw") {
      let target;
      try {
        target = resolveInside(config.workspace, url.searchParams.get("path") || "").full;
      } catch (error) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : "路径不对。" });
        return;
      }
      let stat;
      try {
        stat = fs.statSync(target);
      } catch {
        sendJson(res, 404, { error: "这个文件不在。" });
        return;
      }
      if (!stat.isFile()) {
        sendJson(res, 400, { error: "这不是一个文件。" });
        return;
      }
      if (stat.size > 2_000_000_000) {
        sendJson(res, 400, { error: "文件太大了，先在资源管理器里打开。" });
        return;
      }
      const headers = {
        "content-type": mediaType(target),
        "accept-ranges": "bytes",
        "cache-control": "no-cache",
        "access-control-allow-origin": "*",
      };
      const range = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range || ""));
      if (range) {
        const start = range[1] ? Number(range[1]) : 0;
        const end = range[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
        if (!Number.isFinite(start) || start > end) {
          res.writeHead(416, { "content-range": `bytes */${stat.size}` });
          res.end();
          return;
        }
        res.writeHead(206, {
          ...headers,
          "content-range": `bytes ${start}-${end}/${stat.size}`,
          "content-length": String(end - start + 1),
        });
        fs.createReadStream(target, { start, end }).pipe(res);
        return;
      }
      res.writeHead(200, { ...headers, "content-length": String(stat.size) });
      fs.createReadStream(target).pipe(res);
      return;
    }

    if (req.method === "POST" && url.pathname === "/open") {
      const body = await readBody(req);
      let target;
      try {
        target = resolveInside(config.workspace, body.path || body.href || "").full;
      } catch (error) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : "路径不对。" });
        return;
      }
      const href = typeof body.href === "string" && /^https?:\/\//i.test(body.href) ? body.href : "";
      if (href) {
        if (process.platform === "win32") {
          spawn("cmd.exe", ["/c", "start", "", href], { windowsHide: true, detached: true, stdio: "ignore" }).unref();
        } else {
          spawn(process.platform === "darwin" ? "open" : "xdg-open", [href], { detached: true, stdio: "ignore" }).unref();
        }
        sendJson(res, 200, { ok: true });
        return;
      }
      if (!fs.existsSync(target)) {
        sendJson(res, 400, { error: "这个文件不在。" });
        return;
      }
      if (process.platform === "win32") {
        spawn("cmd.exe", ["/c", "start", "", target], { windowsHide: true, detached: true, stdio: "ignore" }).unref();
      } else {
        spawn(process.platform === "darwin" ? "open" : "xdg-open", [target], { detached: true, stdio: "ignore" }).unref();
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === "GET" && url.pathname === "/files/find") {
      const query = (url.searchParams.get("q") ?? "").trim().toLowerCase();
      const root = resolveInside(config.workspace, "").full;
      if (!query) {
        sendJson(res, 200, { files: [] });
        return;
      }
      const skip = new Set([
        "node_modules",
        ".git",
        "dist",
        "build",
        ".vite",
        ".next",
        "out",
        "target",
        "__pycache__",
        ".cache",
        ".idea",
        ".shots",
      ]);
      const files = [];
      const walk = (dir, depth) => {
        if (depth > 8 || files.length >= 60) return;
        let entries = [];
        try {
          entries = fs.readdirSync(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const entry of entries) {
          const full = path.join(dir, entry.name);
          if (entry.isDirectory()) {
            if (!skip.has(entry.name)) walk(full, depth + 1);
          } else if (!entry.isFile()) {
            continue;
          } else if (path.basename(entry.name).toLowerCase().includes(query) || path.relative(root, full).toLowerCase().includes(query)) {
            files.push({ path: path.relative(root, full).replace(/\\/g, "/"), name: entry.name, size: entry.size });
          }
          if (files.length >= 60) return;
        }
      };
      walk(root, 0);
      files.sort((left, right) => {
        const leftBase = left.name.toLowerCase().startsWith(query) ? 0 : 1;
        const rightBase = right.name.toLowerCase().startsWith(query) ? 0 : 1;
        return leftBase - rightBase || left.path.length - right.path.length || left.path.localeCompare(right.path);
      });
      sendJson(res, 200, { files: files.slice(0, 40) });
      return;
    }

    if (req.method === "GET" && url.pathname === "/file") {
      const asked = (url.searchParams.get("path") ?? "").trim();
      try {
        const located = resolveInside(config.workspace, asked);
        const stat = fs.statSync(located.full);
        if (!stat.isFile()) {
          sendJson(res, 400, { error: "这不是一个文件。" });
          return;
        }
        if (stat.size > 2_000_000) {
          sendJson(res, 400, { error: "文件太大了，先在资源管理器里打开看看。" });
          return;
        }
        const bytes = fs.readFileSync(located.full);
        if (bytes.includes(0)) {
          sendJson(res, 400, { error: "这是二进制文件，编辑器打不开。" });
          return;
        }
        sendJson(res, 200, {
          path: located.rel.replace(/\\/g, "/"),
          text: bytes.toString("utf8"),
          size: stat.size,
        });
      } catch (error) {
        const code = error && typeof error === "object" ? error.code : "";
        const text =
          code === "ENOENT"
            ? "这个文件不在，可能在别处或者改名了。"
            : code === "EACCES" || code === "EPERM"
              ? "没有权限读这个文件。"
              : error instanceof Error
                ? error.message
                : "读不了这个文件。";
        sendJson(res, 400, { error: text });
      }
      return;
    }

    if (req.method === "PUT" && url.pathname === "/file") {
      const body = await readBody(req);
      const asked = String(body?.path ?? "").trim();
      const text = typeof body?.text === "string" ? body.text : "";
      try {
        const located = resolveInside(config.workspace, asked);
        fs.mkdirSync(path.dirname(located.full), { recursive: true });
        fs.writeFileSync(located.full, text, "utf8");
        sendJson(res, 200, {
          ok: true,
          path: located.rel.replace(/\\/g, "/"),
          size: Buffer.byteLength(text, "utf8"),
        });
      } catch (error) {
        const code = error && typeof error === "object" ? error.code : "";
        const text =
          code === "ENOENT"
            ? "这个文件所在的文件夹不见了。"
            : code === "EACCES" || code === "EPERM"
              ? "没有权限写这个文件。"
              : error instanceof Error
                ? error.message
                : "写不进这个文件。";
        sendJson(res, 400, { error: text });
      }
      return;
    }

    if (req.method === "GET" && url.pathname === "/dirs") {
      const asked = (url.searchParams.get("path") ?? "").trim();
      const target = asked ? path.resolve(asked) : config.workspace;
      try {
        if (!fs.statSync(target).isDirectory()) {
          sendJson(res, 400, { error: "不是一个文件夹。" });
          return;
        }
        const entries = fs
          .readdirSync(target, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && !entry.name.startsWith(".") && entry.name !== "node_modules")
          .map((entry) => entry.name)
          .sort((a, b) => a.localeCompare(b, "zh-CN"))
          .slice(0, 400);
        sendJson(res, 200, {
          path: target,
          parent: path.dirname(target) === target ? null : path.dirname(target),
          entries,
          roots: DRIVES,
          home: os.homedir(),
        });
      } catch {
        sendJson(res, 400, { error: "打不开这个文件夹。" });
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/dirs") {
      const body = await readBody(req);
      const parent = String(body?.parent ?? "").trim();
      const name = String(body?.name ?? "").trim();
      if (!parent) {
        sendJson(res, 400, { error: "先选一个父文件夹。" });
        return;
      }
      if (!name) {
        sendJson(res, 400, { error: "给新文件夹起个名字。" });
        return;
      }
      if (name === "." || name === ".." || /[\\/:*?"<>|]/.test(name)) {
        sendJson(res, 400, { error: "名字里不能有斜杠、冒号和这些符号。" });
        return;
      }
      const full = path.resolve(parent, name);
      try {
        if (!fs.statSync(parent).isDirectory()) {
          sendJson(res, 400, { error: "父路径不是一个文件夹。" });
          return;
        }
        if (fs.existsSync(full)) {
          sendJson(res, 409, { error: "已经有同名文件夹了。" });
          return;
        }
        fs.mkdirSync(full);
        sendJson(res, 200, { path: full });
      } catch (error) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : "建不了这个文件夹。" });
      }
      return;
    }

    if (req.method === "GET" && url.pathname === "/plugins") {
      sendJson(res, 200, { root: PLUGIN_ROOT, plugins: publicPlugins(pluginState.plugins) });
      return;
    }

    if (req.method === "POST" && url.pathname === "/plugins/refresh") {
      await refreshPlugins();
      sendJson(res, 200, { root: PLUGIN_ROOT, plugins: publicPlugins(pluginState.plugins) });
      return;
    }

    if (req.method === "POST" && url.pathname === "/plugins/install") {
      const body = await readBody(req);
      const source = path.resolve(String(body?.path ?? "").trim());
      const manifestPath = path.join(source, "plugin.json");
      try {
        if (!source || !fs.existsSync(source) || !fs.statSync(source).isDirectory()) {
          sendJson(res, 400, { error: "插件源目录不存在。" });
          return;
        }
        if (!fs.existsSync(manifestPath)) {
          sendJson(res, 400, { error: "这个目录里没有 plugin.json。" });
          return;
        }
        const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        const id = String(manifest.id ?? path.basename(source)).trim();
        if (!validPluginId(id)) {
          sendJson(res, 400, { error: "插件 id 只能用字母、数字、- 和 _。" });
          return;
        }
        const destination = path.join(PLUGIN_ROOT, id);
        if (fs.existsSync(destination)) {
          sendJson(res, 409, { error: "已经装过同 id 的插件了，先删掉旧的。" });
          return;
        }
        fs.cpSync(source, destination, {
          recursive: true,
          filter: (file) => !/(^|[\\/])(node_modules|\.git)([\\/]|$)/.test(file),
        });
        await refreshPlugins();
        sendJson(res, 200, { root: PLUGIN_ROOT, plugins: publicPlugins(pluginState.plugins) });
      } catch (error) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : "装不上这个插件。" });
      }
      return;
    }

    const pluginRoute = url.pathname.match(/^\/plugins\/([^/]+)$/);
    if (pluginRoute && (req.method === "PATCH" || req.method === "DELETE")) {
      const id = pluginRoute[1];
      if (!validPluginId(id)) {
        sendJson(res, 400, { error: "插件 id 不合法。" });
        return;
      }
      const dir = path.join(PLUGIN_ROOT, id);
      const manifestPath = path.join(dir, "plugin.json");
      if (!fs.existsSync(manifestPath)) {
        const byManifest = pluginState.plugins.find((plugin) => plugin.id === id);
        if (!byManifest) {
          sendJson(res, 404, { error: "找不到这个插件。" });
          return;
        }
      }
      try {
        if (req.method === "DELETE") {
          fs.rmSync(dir, { recursive: true, force: true });
          await refreshPlugins();
          sendJson(res, 200, { root: PLUGIN_ROOT, plugins: publicPlugins(pluginState.plugins) });
          return;
        }
        const body = await readBody(req);
        const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
        manifest.enabled = Boolean(body?.enabled);
        writeJson(manifestPath, manifest);
        await refreshPlugins();
        sendJson(res, 200, { root: PLUGIN_ROOT, plugins: publicPlugins(pluginState.plugins) });
      } catch (error) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : "改不了这个插件。" });
      }
      return;
    }

    if (req.method === "GET" && url.pathname === "/usage") {
      sendJson(res, 200, usage.snapshot());
      return;
    }

    if (req.method === "GET" && url.pathname === "/sessions") {
      const listed = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt).map(publicSession);
      sendJson(res, 200, listed);
      return;
    }

    if (req.method === "POST" && url.pathname === "/sessions") {
      const body = await readBody(req);
      const session = {
        id: randomUUID(),
        title:
          typeof body.title === "string" && body.title.trim()
            ? body.title.trim().slice(0, 40)
            : "新会话",
        status: "idle",
        surface: body.surface === "editor" ? "editor" : "agent",
        workspace: typeof body.workspace === "string" && body.workspace.trim() ? body.workspace.trim() : config.workspace,
        updatedAt: Date.now(),
        messages: [],
        plan: [],
      };
      sessions.push(session);
      writeJson(SESSIONS_PATH, sessions);
      sendJson(res, 201, publicSession(session));
      return;
    }

    const one = url.pathname.match(/^\/sessions\/([^/]+)$/);
    if (one && (req.method === "PATCH" || req.method === "DELETE")) {
      const session = findSession(one[1]);
      if (!session) {
        sendJson(res, 404, { error: "找不到会话" });
        return;
      }
      if (req.method === "DELETE" && (session.status === "running" || session.status === "attention")) {
        sendJson(res, 409, { error: "这个会话还在进行" });
        return;
      }
      if (req.method === "DELETE") {
        const index = sessions.indexOf(session);
        sessions.splice(index, 1);
        writeJson(SESSIONS_PATH, sessions);
        sendJson(res, 200, { ok: true });
        return;
      }
      const body = await readBody(req);
      const title = String(body.title ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
      if (body.surface === "agent" || body.surface === "editor") {
        session.surface = body.surface;
      }
      if (title) session.title = title;
      if (!title && !body.surface) {
        sendJson(res, 400, { error: "没有要改的内容" });
        return;
      }
      session.updatedAt = Date.now();
      writeJson(SESSIONS_PATH, sessions);
      sendJson(res, 200, publicSession(session));
      return;
    }

    const goalRoute = url.pathname.match(/^\/sessions\/([^/]+)\/goal$/);
    if (req.method === "PATCH" && goalRoute) {
      const session = findSession(goalRoute[1]);
      if (!session) {
        sendJson(res, 404, { error: "找不到会话" });
        return;
      }
      const body = await readBody(req);
      if (typeof body.objective === "string" && body.objective.trim()) {
        const objective = body.objective.trim().slice(0, 400);
        if (!session.goal) session.goal = blankGoal(objective);
        else {
          session.goal.objective = objective;
          session.goal.revision = (session.goal.revision || 0) + 1;
          pushGoalHistory(session.goal, "manual", objective);
        }
        session.goal.manual = true;
      }
      if (body.manual === false && session.goal) session.goal.manual = false;
      if ((body.status === "active" || body.status === "done") && session.goal) {
        session.goal.status = body.status;
        session.goal.revision = (session.goal.revision || 0) + 1;
        pushGoalHistory(session.goal, body.status === "done" ? "done" : "active", body.status === "done" ? "标记完成" : "重新打开");
      }
      session.updatedAt = Date.now();
      writeJson(SESSIONS_PATH, sessions);
      sendJson(res, 200, publicSession(session));
      return;
    }

    const restoreRoute = url.pathname.match(/^\/sessions\/([^/]+)\/context\/([^/]+)\/restore$/);
    if (req.method === "POST" && restoreRoute) {
      const session = findSession(restoreRoute[1]);
      if (!session) {
        sendJson(res, 404, { error: "找不到会话" });
        return;
      }
      try {
        restoreBlock(session, decodeURIComponent(restoreRoute[2]));
      } catch (error) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : "放不回来。" });
        return;
      }
      session.updatedAt = Date.now();
      session.context = projectMessages(session, systemPrompt(), {
        nudge: false,
        limit: providerProfile(config).contextLimit,
      }).view;
      writeJson(SESSIONS_PATH, sessions);
      sendJson(res, 200, publicSession(session));
      return;
    }

    const decide = url.pathname.match(/^\/sessions\/([^/]+)\/decide$/);
    if (req.method === "POST" && decide) {
      const body = await readBody(req);
      const resolve = waiters.get(body.toolId);
      if (!resolve) {
        sendJson(res, 409, { error: "没有等待批准的步骤" });
        return;
      }
      resolve(Boolean(body.approved));
      sendJson(res, 200, { ok: true });
      return;
    }

    const answerRoute = url.pathname.match(/^\/sessions\/([^/]+)\/answer$/);
    if (req.method === "POST" && answerRoute) {
      const session = findSession(answerRoute[1]);
      if (!session) {
        sendJson(res, 404, { error: "找不到会话" });
        return;
      }
      const body = await readBody(req);
      const id = String(body.id ?? session.pendingQuestion ?? "");
      const entry = questions.get(id);
      if (!entry || typeof entry.settle !== "function") {
        sendJson(res, 409, { error: "没有在等回答的问题" });
        return;
      }
      entry.settle(String(body.answer ?? ""));
      sendJson(res, 200, { ok: true });
      return;
    }

    const message = url.pathname.match(/^\/sessions\/([^/]+)\/messages$/);
    if (req.method === "POST" && message) {
      const session = findSession(message[1]);
      if (!session) {
        sendJson(res, 404, { error: "找不到会话" });
        return;
      }
      if (session.status === "running" || session.status === "attention") {
        sendJson(res, 409, { error: "这个会话还在进行" });
        return;
      }
      const body = await readBody(req);
      res.writeHead(200, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "access-control-allow-origin": "*",
        "x-accel-buffering": "no",
      });
      let aborted = false;
      const signal = new AbortController();
      res.on("close", () => {
        if (!res.writableEnded) {
          aborted = true;
          signal.abort();
          const resolve = session.pendingTool ? waiters.get(session.pendingTool) : null;
          if (resolve) resolve(false);
          const waiting = session.pendingQuestion ? questions.get(session.pendingQuestion) : null;
          if (waiting?.settle) waiting.settle("");
        }
      });
      const emit = (event, data) => {
        if (aborted) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      };
      try {
        await runTurn(session, body, emit, () => aborted, signal.signal);
      } catch (error) {
        const text = error instanceof Error ? error.message : "运行失败";
        session.status = "error";
        session.pendingTool = null;
        const last = session.messages[session.messages.length - 1];
        if (last?.role === "assistant" && !last.content) last.content = text;
        emit("status", { status: "error" });
        emit("error", { message: text });
        emit("done", { session: publicSession(session) });
        writeJson(SESSIONS_PATH, sessions);
      } finally {
        res.end();
      }
      return;
    }

    if (serveStatic(res, url.pathname, req.method)) return;

    sendJson(res, 404, { error: "没有这个接口" });
  } catch (error) {
    if (res.headersSent) {
      res.end();
      return;
    }
    sendJson(res, 400, { error: error instanceof Error ? error.message : "请求无法处理" });
  }
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`runtime http://127.0.0.1:${PORT}`);
});
