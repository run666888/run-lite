import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { listTree, localIntent, resolveInside, tools as fileTools } from "./tools.mjs";
import { autoCompact, contextIntent, contextTools, ensureSurface, estimateTokens, exportHandoff, projectMessages, restoreBlock, stamp, stripDriveMarks } from "./context.mjs";
import { appendMemory, projectMemory, projectMemoryBrief, rulesBlock, rulesForFile } from "./memory.mjs";
import { captureBefore, discardEdits, keepEdits, listEdits, openTurn } from "./edits.mjs";
import { runAfterEdit } from "./hooks.mjs";
import { expandMentions } from "./mentions.mjs";
import { completeInline } from "./complete.mjs";
import { listSkills, skillsBlock } from "./skills.mjs";
import { acquireInstanceLock } from "./instance.mjs";
import { UsageStore } from "./usage.mjs";
import { fetchModels, modelTuning, probeModel, providerProfile, streamChat } from "./providers.mjs";
import { webTools } from "./web.mjs";
import { exploreTools } from "./explore.mjs";
import { loadPlugins, pluginCatalog, publicPlugins, validPluginId } from "./plugins.mjs";
import { McpHub, validMcpId } from "./mcp.mjs";
import { WatchHub, publicWatch } from "./watch.mjs";
import { BiliEngine, biliSummary, setCurrentEngine } from "./bili.mjs";
import { allows as permissionAllows, normalizePermissions, remember as rememberPermission } from "./permissions.mjs";
import { normalizeSandbox } from "./sandbox.mjs";
import { assertCheckCommand, checkWrite, normalizeVerify } from "./verify.mjs";
import { gitTool } from "./git.mjs";
import { testTool } from "./tests.mjs";
import { allowedUser, eventText, normalizeQq, publicQq, qqRole, qqSendTool, sendPrivate, sendQqNotice, verifySecret } from "./qq.mjs";
import { publish, subscribe } from "./hub.mjs";
import { napcatStatus, normalizeNapcat, openWebui, publicNapcat, restartNapcat, startNapcat, stopNapcat } from "./napcat.mjs";
import { launchDetached, listOpeners, openWith, revealInExplorer } from "./openers.mjs";
import { writeDurable } from "./durable-write.mjs";
// 落盘优化模块（输出截断 / 备份裁剪）故意用动态 import：万一文件丢了，运行时降级也能起来，
// 而不是整个应用直接「运行失败」。降级时会在日志里留一行，npm run doctor 也能查出来。
let clampSessionDetail = () => 0;
let pruneBackups = () => ({ removedByCount: 0, removedBySize: 0, kept: 0 });
for (const optional of [
  { file: "./detail-clamp.mjs", take: (mod) => { if (typeof mod.clampSessionDetail === "function") clampSessionDetail = mod.clampSessionDetail; } },
  { file: "./retain.mjs", take: (mod) => { if (typeof mod.pruneBackups === "function") pruneBackups = mod.pruneBackups; } },
]) {
  try {
    optional.take(await import(optional.file));
  } catch (error) {
    console.warn(`[arca] ${optional.file} 加载失败，按降级模式继续：${error.message}`);
  }
}
import { directoryIdentity, followRenamedDirectory, workspaceLabel } from "./workspace-path.mjs";
import { PARALLEL_READS, toolWaves } from "./schedule.mjs";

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
    const entry = { id, question: question.slice(0, 500), options, sessionId: host.session.id };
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
  qqSendTool,
  questionTool,
  subagentTool,
  gitTool,
  testTool,
];
const tools = [...BUILTIN_TOOLS];
let config = null;

const PORT = Number(process.env.ARCA_PORT) || 3871;
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DATA = process.env.ARCA_DATA ? path.resolve(process.env.ARCA_DATA) : path.join(ROOT, "data");
fs.mkdirSync(DATA, { recursive: true });

// 一份数据只允许一个运行时：多开时各自持有旧的内存快照，会把最新对话覆盖掉。
try {
  acquireInstanceLock(DATA);
} catch (error) {
  if (error?.code === "DATA_IN_USE") {
    console.error(error.message);
    console.error("先关掉已经开着的 RUN-LITE，或结束占用这份数据的运行时，再启动。");
    process.exit(1);
  }
  throw error;
}
const CONFIG_PATH = path.join(DATA, "config.json");
const SESSIONS_PATH = path.join(DATA, "sessions.json");
const DIST = path.join(ROOT, "shell", "dist");

// 本地插件：data/plugins/<目录>/plugin.json + ESM 入口。加载失败只禁用该插件，不拖垮服务。
const PLUGIN_ROOT = path.join(DATA, "plugins");

// 聊天附件：原文件放在 data/files，会话里只记元信息，请求模型时再读盘。
const FILE_ROOT = path.join(DATA, "files");
fs.mkdirSync(FILE_ROOT, { recursive: true });
const FILE_INDEX_PATH = path.join(FILE_ROOT, "index.json");
const FILE_LIMIT = 40 * 1024 * 1024;
const TEXT_EXT = new Set([
  ".txt", ".md", ".markdown", ".json", ".jsonl", ".yaml", ".yml", ".toml", ".ini", ".csv", ".tsv",
  ".js", ".mjs", ".cjs", ".ts", ".tsx", ".jsx", ".py", ".rb", ".go", ".rs", ".java", ".kt", ".swift",
  ".c", ".h", ".cpp", ".hpp", ".cs", ".php", ".sh", ".bat", ".ps1", ".sql", ".html", ".htm", ".css",
  ".scss", ".less", ".xml", ".svg", ".log", ".env", ".gitignore", ".vue", ".svelte", ".lua", ".r",
]);
const IMAGE_EXT = {
  ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".gif": "image/gif",
  ".webp": "image/webp", ".bmp": "image/bmp", ".svg": "image/svg+xml", ".ico": "image/x-icon",
  ".avif": "image/avif",
};
const fileIndex = loadJson(FILE_INDEX_PATH, {});
const attachmentCache = new Map();

const pluginState = { plugins: [] };
const mcpHub = new McpHub(path.join(DATA, "mcp.json"));
mcpHub.load();

function syncTools() {
  const pluginTools = pluginState.plugins.filter((plugin) => plugin.enabled).flatMap((plugin) => plugin.tools);
  const mcpTools = mcpHub.toolDefs();
  tools.length = 0;
  tools.push(...BUILTIN_TOOLS, ...pluginTools, ...mcpTools);
  if (!config) return;
  let changed = false;
  for (const tool of tools) {
    if (typeof config.skills[tool.id] !== "boolean") {
      config.skills[tool.id] = true;
      changed = true;
    }
  }
  const alive = new Set(tools.map((tool) => tool.id));
  const keep = new Set(mcpHub.serverIds());
  for (const id of Object.keys(config.skills)) {
    if (alive.has(id)) continue;
    const held = [...keep].some((serverId) => id.startsWith(`mcp_${serverId}_`));
    if (held) continue;
    delete config.skills[id];
    changed = true;
  }
  if (changed) writeJson(CONFIG_PATH, config);
}

async function refreshPlugins() {
  pluginState.plugins = await loadPlugins(PLUGIN_ROOT);
  syncTools();
  return pluginState.plugins;
}
// 自带插件：仓库里的 plugins/ 在第一次启动时铺到 data/plugins；用户改过的目录不覆盖。
function seedPlugins() {
  const source = path.join(ROOT, "plugins");
  if (!fs.existsSync(source)) return;
  fs.mkdirSync(PLUGIN_ROOT, { recursive: true });
  for (const entry of fs.readdirSync(source, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const from = path.join(source, entry.name);
    const to = path.join(PLUGIN_ROOT, entry.name);
    if (fs.existsSync(to)) continue;
    try {
      fs.cpSync(from, to, { recursive: true });
    } catch {
      // 复制失败就跳过，插件页会提示缺失
    }
  }
}
seedPlugins();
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
// 等待批准的步骤对应的原始调用，用来把「总是允许」折算成一条规则。
const pendingArgs = new Map();
const questions = new Map();
// 正在跑的回合。连接断开不在这里停，只有明确停止才 abort。
const turns = new Map();
// 回合进行中用户插的话，攒到这里，模型下一个步骤开始前一次性喂进去。
const steers = new Map();
const QUEUE_LIMIT = 20;

function stopTurn(sessionId) {
  const controller = turns.get(sessionId);
  if (!controller) return false;
  controller.abort();
  return true;
}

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

// 工作模式：一轮说完之后要不要自己接着往下做。和上面的权限模式是两条轴。
const DRIVE_VALUES = ["once", "task", "create", "plan", "research"];
// 一轮最多分几段跑完：once 说完就停，task 最多四段，create 最多八段，research 检索后再写报告。
const DRIVE_LIMITS = { once: 1, plan: 1, task: 4, create: 8, research: 4 };

function normalizeDrive(value, fallback = "once") {
  return DRIVE_VALUES.includes(value) ? value : fallback;
}

const DEFAULT_PRESETS = [
  {
    id: "chat",
    name: "只聊",
    mode: "ask",
    drive: "once",
    note: "不调用工具，只回答问题。",
    custom: false,
  },
  {
    id: "approve",
    name: "批准后动手",
    mode: "approve",
    drive: "once",
    note: "每次写入、替换和命令之前，都停下来等你点头。",
    custom: false,
  },
  {
    id: "auto",
    name: "放手自动",
    mode: "auto",
    drive: "once",
    note: "工具直接执行，适合已经确认过的整理和批量任务。",
    custom: false,
  },
  {
    id: "think",
    name: "深度思考",
    mode: "approve",
    drive: "once",
    thinking: true,
    temperature: 0.7,
    effort: "high",
    note: "打开思考链，慢一点，适合拆解复杂问题。",
    custom: false,
  },
  {
    id: "task",
    name: "任务推进",
    mode: "auto",
    drive: "task",
    thinking: true,
    effort: "high",
    note: "目标没做完就自己接上，最多四段；每段先更新目标和任务再动手。",
    custom: false,
  },
  {
    id: "create",
    name: "创造模式",
    mode: "auto",
    drive: "create",
    thinking: true,
    effort: "xhigh",
    note: "自己定目标、自己找改进、自己迭代，最多八段；没有新进展会自己停。",
    custom: false,
  },
  {
    id: "plan-only",
    name: "只出方案",
    mode: "approve",
    drive: "plan",
    thinking: true,
    effort: "high",
    note: "只读文件、只写方案，不动手改任何东西。",
    custom: false,
  },
  {
    id: "research",
    name: "深研究",
    mode: "approve",
    drive: "research",
    thinking: true,
    effort: "high",
    note: "多轮检索，引用落到段落，最后给一份带来源的报告。",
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
      Number.isInteger(item.maxTokens) && item.maxTokens >= 256 && item.maxTokens <= 384_000 ? item.maxTokens : null;
    const effort = EFFORTS.includes(item.effort) ? item.effort : null;
    presets.push({
      id,
      name: String(item.name ?? "").trim().slice(0, 20) || "未命名预设",
      mode,
      drive: normalizeDrive(item.drive, "once"),
      thinking,
      temperature,
      maxTokens,
      effort,
      model: String(item.model ?? "").trim().slice(0, 120),
      note: String(item.note ?? "").trim().slice(0, 200),
      custom: Boolean(item.custom),
    });
  }
  // 内置预设按 id 补齐：老配置里没有的新模式也要能出现，用户自己建的预设不受影响。
  for (const builtin of DEFAULT_PRESETS) {
    if (presets.some((preset) => preset.id === builtin.id)) continue;
    presets.push({ ...builtin });
  }
  return presets.length ? presets : DEFAULT_PRESETS.map((item) => ({ ...item }));
}

const PROVIDER_KEYS = ["deepseek", "openai", "anthropic", "opencode", "compatible"];
// 网关模型里 “关思考” 只能靠 reasoning_effort:"none"，"max" 是更深的思考档。
const EFFORTS = ["none", "low", "medium", "high", "xhigh", "max"];
const FILE_OPEN_WAYS = ["builtin", "system", "ask"];
const PROVIDER_NAMES = { deepseek: "DeepSeek", openai: "GPT", anthropic: "Claude", opencode: "OpenCode Go", compatible: "兼容接口" };
const PROVIDER_PRESET_URLS = {
  deepseek: "https://api.deepseek.com",
  openai: "https://api.openai.com/v1",
  anthropic: "https://api.anthropic.com",
  opencode: "https://opencode.ai/inference/go/openai/v1",
};

const rawConfig = loadJson(CONFIG_PATH, {});
config = normalizeConfig(rawConfig);
// 旧配置里的「用量」快捷图标还挂在已移除的工作台页上，读入时顺手落盘迁移，免得编辑器里出现空选项。
if (rawConfig?.quickIcons && JSON.stringify(rawConfig.quickIcons) !== JSON.stringify(config.quickIcons)) {
  writeJson(CONFIG_PATH, config);
}
// 关掉「改完先问一句」就是默认保留：上一版留下的待决定快照也一并清掉，别白占磁盘。
if (!config.edits.review) {
  try {
    fs.rmSync(path.join(DATA, "edits"), { recursive: true, force: true });
  } catch {
    // 清不掉不影响启动，下一轮结束还会再清一次。
  }
}
await mcpHub.connectEnabled(config.workspace);
syncTools();
const watchHub = new WatchHub({
  getSession(id) {
    return publicWatch(findSession(id));
  },
  subscribe,
});
process.on("exit", () => {
  mcpHub.closeAll();
  watchHub.close();
});

// 上下文引擎：bili（billion-context）接管压缩和检索；不可用或用户选了本地时退回 context.mjs。
const bili = new BiliEngine({
  root: ROOT,
  dataDir: path.join(DATA, "bili"),
  port: Number(process.env.ARCA_BILI_PORT) || 18790,
});
function engineWanted() {
  return config.engine !== "local" && bili.available();
}
function engineActive() {
  return engineWanted() && bili.active();
}
function applyEngine() {
  const useBili = engineWanted();
  bili.setEnabled(useBili);
  setCurrentEngine(useBili ? bili : null);
  if (useBili) {
    bili.ensure()
      .then(() => warmEngineStats())
      .catch(() => {});
  }
}
applyEngine();

const loadedSessions = loadJson(SESSIONS_PATH, []);
const sessions = Array.isArray(loadedSessions) ? loadedSessions : [];

// 每小时留一份会话快照（最多 24 份）。.bak 只能救上一次写盘，
// 真碰上「跑着跑着整段对话没了」，一小时内的版本还能从 backups/ 里翻回来。
let snapshotHour = "";
const BACKUP_KEEP = 24;
// 一份快照就是整本 sessions.json，会话变大后 24 份能堆到上百 MB，再按体积收一道。
const BACKUP_MAX_BYTES = 40 * 1024 * 1024;

function snapshotSessions() {
  try {
    const now = new Date();
    const hour = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, "0")}${String(now.getDate()).padStart(2, "0")}-${String(now.getHours()).padStart(2, "0")}`;
    if (hour === snapshotHour) return;
    snapshotHour = hour;
    if (!fs.existsSync(SESSIONS_PATH)) return;
    const dir = path.join(DATA, "backups");
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(SESSIONS_PATH, path.join(dir, `sessions-${hour}.json`));
    pruneBackups(dir, { keep: BACKUP_KEEP, maxBytes: BACKUP_MAX_BYTES });
  } catch {
    // 快照失败不影响正常写盘
  }
}

// 写盘前先留一份上一版：真出了意外，还能把上一次的对话捞回来。
// 一轮对话里每 250 ms 就存一次；.bak 跟着每 250 ms 覆盖一遍等于没有备份，
// 真出事时它和正本只差 0.25 秒。改成最多十分钟刷一次。
const BAK_INTERVAL = 10 * 60_000;
let bakAt = 0;
function saveSessions() {
  try {
    if (fs.existsSync(SESSIONS_PATH) && Date.now() - bakAt >= BAK_INTERVAL) {
      fs.copyFileSync(SESSIONS_PATH, `${SESSIONS_PATH}.bak`);
      bakAt = Date.now();
    }
  } catch {
    // 备份失败不挡主流程
  }
  snapshotSessions();
  // 工具输出是这本账里最肥的一块（实测占一半以上），超长的只留前一段。
  for (const session of sessions) clampSessionDetail(session);
  try {
    writeJson(SESSIONS_PATH, sessions);
  } catch (error) {
    // 以前这里把错误吞了，结果内存和磁盘悄悄分叉；至少留下痕迹。
    console.error("[save] 会话写盘失败：", error?.message || error);
  }
}
for (const session of sessions) {
  if (typeof session.workspace !== "string" || !session.workspace.trim()) session.workspace = config.workspace;
  session.surface = session.surface === "editor" ? "editor" : "agent";
  session.drive = normalizeDrive(session.drive, config.drive);
  // 老会话里没记通道，靠 qqUser 补上：QQ 通道要单独统计、单独落点。
  if (!session.channel) session.channel = session.qqUser ? "qq" : "local";
  // QQ 会话按号分档：默认都落在通道自己的文件夹（一个号一个目录）；
  // 只有用户点过「换文件夹」的会话才保留自定义落点。
  if (session.channel === "qq" && session.qqUser) {
    session.qqRole = qqRole(config.qq, session.qqUser);
    if (!session.workspace || !session.workspaceCustom) session.workspace = qqAccountWorkspace(session.qqUser);
  }
  if (!Array.isArray(session.subagents)) session.subagents = [];
  if (session.status === "running" || session.status === "attention") {
    session.status = "interrupted";
    noteWarning(session, "runtime", "上次任务没有跑完（应用退出、崩溃或被重启）。可以点「继续」接着做。", {
      recoverable: true,
    });
  }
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
  session.context = applyEngineView(
    session,
    projectMessages(session, systemPrompt(session.workspace || config.workspace), {
      nudge: false,
      limit: providerProfile(config).contextLimit,
    }).view,
  );
}
// 会话里用到的目录即使不在「已打开文件夹」里（老数据、手改过的 config），
// 也补登记一次，避免文件树与工具落点各看各的。
for (const session of sessions) {
  if (session.workspace && isDirectory(session.workspace)) registerWorkspace(session.workspace);
}
// 附件、命令 spill、临时脚本没有人回收的话会一直堆。启动后清掉过期且无人引用的那部分。
setTimeout(() => {
  try {
    sweepCaches();
  } catch (error) {
    console.error("[sweep] 清理缓存失败：", error?.message || error);
  }
}, 4000).unref?.();
const usage = new UsageStore(path.join(DATA, "usage.json"));
usage.seed(sessions);

// 会话进行中也落一次盘：窗口崩溃或重启时，已经发生的消息和步骤不会全丢。
let saveTimer = null;
// 引擎刚起来时，各会话的计量缓存是空的，同步读不到就只能退回本地估算。
// 这里把最近活跃的几十个会话各刷一次，把真实数写回 session.context。
async function warmEngineStats() {
  // 先拉一次整份快照：逐会话刷新失败时，sessionSummary 还能从 statsCache 取数，
  // 面板就不会退回本地估算（本地会算到 100 万）。
  await bili.stats("").catch(() => null);
  const list = [...sessions]
    .sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0))
    .slice(0, 20);
  for (const session of list) {
    bili
      .refreshSession(`arca-${session.id}`)
      .then(() => {
        if (session.context) applyEngineView(session, session.context);
      })
      .catch(() => {});
  }
}

// 没有前端轮询时（只在 QQ 里用、窗口最小化），statsCache 会过期，
// 面板和投影就又退回本地估算。定时拉一次本机引擎，成本很低。
setInterval(() => {
  if (!engineActive()) return;
  void bili
    .stats("")
    .then(() => {
      for (const session of sessions) {
        if (session.context) applyEngineView(session, session.context);
      }
    })
    .catch(() => {});
}, 15_000).unref?.();

function saveSessionsSoon() {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try {
      saveSessions();
    } catch {
      // 写不进去不能影响对话
    }
  }, 250);
}
// 文件夹改名后，用创建时记下的 inode 把路径跟到新名字，chip 不再停在旧名。
refreshWorkspaceFaces();
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    try {
      saveSessions();
    } catch {
      // 尽力而为
    }
    try {
      bili.stop();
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

// 多个供应商各自保存地址、密钥和模型；顶层 baseUrl/model/apiKey 始终是最新一次切换后
// 物化出来的「当前连接」，请求路径和旧字段都不用跟着改。
function normalizeProviders(raw, fallback) {
  const source = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : null;
  const out = {};
  if (source) {
    for (const [key, item] of Object.entries(source)) {
      if (!item || typeof item !== "object") continue;
      const baseUrl = String(item.baseUrl ?? "").trim();
      if (!/^https?:\/\//i.test(baseUrl)) continue;
      const id = String(item.id ?? key).trim().slice(0, 40) || `custom-${Object.keys(out).length + 1}`;
      if (out[id]) continue;
      const model = String(item.model ?? "").trim().slice(0, 120);
      out[id] = {
        id,
        name: String(item.name ?? "").trim().slice(0, 40) || PROVIDER_NAMES[providerKeyOf(baseUrl)] || "供应商",
        baseUrl,
        apiKey: typeof item.apiKey === "string" ? item.apiKey : "",
        model,
        choices: normalizeModelChoices(item.choices, model),
      };
      if (Object.keys(out).length >= 20) break;
    }
  }
  if (Object.keys(out).length) return out;

  // 迁移旧配置：过去只有一份连接和按家族的模型清单，把它们拆成供应商。
  const activeKey = providerKeyOf(fallback.baseUrl);
  const pm = fallback.providerModels && typeof fallback.providerModels === "object" ? fallback.providerModels : {};
  for (const key of PROVIDER_KEYS) {
    const saved = pm[key];
    if (!saved || typeof saved !== "object") continue;
    const baseUrl = key === activeKey ? fallback.baseUrl : PROVIDER_PRESET_URLS[key] ?? "";
    if (!baseUrl) continue; // 没有地址的老条目（多半是自定义兼容接口）没法还原，留给用户重填
    out[key] = {
      id: key,
      name: PROVIDER_NAMES[key] ?? key,
      baseUrl,
      apiKey: key === activeKey ? String(fallback.apiKey ?? "") : "",
      model: String(saved.model ?? fallback.model ?? "").trim().slice(0, 120),
      choices: normalizeModelChoices(saved.choices, saved.model),
    };
  }
  if (!Object.keys(out).length) {
    out[activeKey] = {
      id: activeKey,
      name: PROVIDER_NAMES[activeKey] ?? "供应商",
      baseUrl: fallback.baseUrl,
      apiKey: String(fallback.apiKey ?? ""),
      model: String(fallback.model ?? "").trim().slice(0, 120),
      choices: normalizeModelChoices(fallback.modelChoices, fallback.model),
    };
  }
  return out;
}

function providerModelsOf(providers) {
  const out = {};
  for (const [id, provider] of Object.entries(providers)) {
    out[id] = { model: provider.model, choices: normalizeModelChoices(provider.choices, provider.model) };
  }
  return out;
}

// 把当前供应商物化回顶层字段：请求、界面和旧字段都只认这一套。
function applyActiveProvider(target, providers, activeProvider) {
  const active = providers[activeProvider] ?? Object.values(providers)[0];
  target.providers = providers;
  target.activeProvider = active?.id ?? String(activeProvider ?? "");
  if (!active) return target;
  target.baseUrl = active.baseUrl;
  target.apiKey = active.apiKey ?? "";
  if (active.model) target.model = active.model;
  target.modelChoices = normalizeModelChoices(active.choices, target.model);
  target.providerModels = providerModelsOf(providers);
  return target;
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
      if (tokens >= 256 && tokens <= 384_000) item.maxTokens = tokens;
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
  const apiKey = typeof source.apiKey === "string" ? source.apiKey : "";
  const providers = normalizeProviders(source.providers, {
    baseUrl,
    model,
    apiKey,
    modelChoices,
    providerModels: normalizeProviderModels(source.providerModels, providerKeyOf(baseUrl), model, modelChoices),
  });
  const sourceKey = providerKeyOf(baseUrl);
  const activeProvider =
    (typeof source.activeProvider === "string" && providers[source.activeProvider] ? source.activeProvider : "") ||
    (providers[sourceKey] ? sourceKey : Object.keys(providers)[0]);
  const workspaceList = [];
  for (const item of Array.isArray(source.workspaces) ? source.workspaces : []) {
    if (typeof item !== "string" || !item.trim()) continue;
    const resolved = path.resolve(item.trim());
    if (!workspaceList.includes(resolved)) workspaceList.push(resolved);
  }
  const primaryConfigured =
    typeof source.workspace === "string" && source.workspace.trim()
      ? path.resolve(source.workspace.trim())
      : defaultWorkspace;
  if (!workspaceList.length) workspaceList.push(primaryConfigured);
  else if (!workspaceList.includes(primaryConfigured)) workspaceList.unshift(primaryConfigured);
  // QQ 通道按号建的目录（D:\RUN-LITE-QQ\<号>）只是会话落点，不能当主工作区：
  // 一旦它成了主工作区，新会话全落进 QQ 文件夹，侧栏分组也会跟着错位。
  const qqRootRaw = typeof source.qq?.workspace === "string" ? source.qq.workspace.trim() : "";
  const qqRoot = qqRootRaw ? path.resolve(qqRootRaw) : "";
  const underQqRoot = (target) => Boolean(qqRoot) && (target === qqRoot || target.startsWith(`${qqRoot}${path.sep}`));
  let primaryWorkspace = primaryConfigured;
  if (underQqRoot(primaryWorkspace)) {
    primaryWorkspace = workspaceList.find((item) => !underQqRoot(item)) ?? defaultWorkspace;
  }
  // 主工作区排在列表首位，界面上「当前文件夹」也就不会乱跳。
  if (workspaceList.includes(primaryWorkspace)) {
    const index = workspaceList.indexOf(primaryWorkspace);
    if (index > 0) {
      workspaceList.splice(index, 1);
      workspaceList.unshift(primaryWorkspace);
    }
  } else {
    workspaceList.unshift(primaryWorkspace);
  }
  const out = {
    workspace: primaryWorkspace,
    workspaces: workspaceList,
    baseUrl,
    model,
    modelChoices,
    providerModels: {},
    providers,
    activeProvider,
    apiKey,
    thinking: typeof source.thinking === "boolean" ? source.thinking : null,
    temperature:
      typeof source.temperature === "number" && source.temperature >= 0 && source.temperature <= 2
        ? source.temperature
        : null,
    maxTokens:
      Number.isInteger(source.maxTokens) && source.maxTokens >= 256 && source.maxTokens <= 384_000
        ? source.maxTokens
        : null,
    effort: EFFORTS.includes(source.effort) ? source.effort : null,
    contextLimit: validWindow(source.contextLimit),
    modelProfiles: normalizeModelProfiles(source.modelProfiles),
    skills,
    quickIcons: normalizeQuickIcons(source.quickIcons),
    modePresets,
    drive: normalizeDrive(source.drive, "once"),
    // 权限规则和沙箱都是「设置一次，长期生效」的东西，单独放顶层。
    permissions: normalizePermissions(source.permissions),
    sandbox: normalizeSandbox(source.sandbox),
    verify: normalizeVerify(source.verify),
    // 每轮改完先问「保留还是回溯」是一个开关：关掉就是默认保留，不留快照。
    edits: { review: source.edits?.review === true },
    qq: normalizeQq(source.qq),
    napcat: normalizeNapcat(source.napcat),
    engine: source.engine === "local" ? "local" : "bili",
    fileOpen: FILE_OPEN_WAYS.includes(source.fileOpen) ? source.fileOpen : "builtin",
    theme: source.theme === "light" ? "light" : "runlite",
    defaultPreset: modePresets.some((preset) => preset.id === source.defaultPreset)
      ? source.defaultPreset
      : modePresets.find((preset) => preset.mode === "approve")?.id ?? modePresets[0].id,
  };
  return applyActiveProvider(out, providers, activeProvider);
}

function rootList() {
  const list = Array.isArray(config.workspaces) ? config.workspaces.filter(Boolean) : [];
  return list.length ? list : [config.workspace];
}

function samePath(a, b) {
  const norm = (value) => String(value ?? "").trim().replace(/[\\/]+$/, "").replace(/\//g, "\\").toLowerCase();
  const one = norm(a);
  return one !== "" && one === norm(b);
}

function isDirectory(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

function retargetWorkspaceList(from, to) {
  if (!from || !to || samePath(from, to)) return false;
  let changed = false;
  if (samePath(config.workspace, from)) {
    config.workspace = to;
    changed = true;
  }
  if (Array.isArray(config.workspaces)) {
    config.workspaces = config.workspaces.map((item) => {
      if (!samePath(item, from)) return item;
      changed = true;
      return to;
    });
  }
  return changed;
}

// 每个会话记住目录身份。路径失效时按 inode 找回改名后的文件夹，并改写 chip 用的路径。
function refreshWorkspaceFaces() {
  let sessionsDirty = false;
  let configDirty = false;
  for (const session of sessions) {
    const before = session.workspace;
    const next = followRenamedDirectory(before, session.workspaceId);
    if (next && next !== before && isDirectory(next)) {
      if (retargetWorkspaceList(before, next)) configDirty = true;
      session.workspace = next;
      registerWorkspace(next);
      sessionsDirty = true;
    }
    const identity = directoryIdentity(session.workspace);
    if (identity) {
      const prev = session.workspaceId;
      if (!prev || prev.ino !== identity.ino || prev.dev !== identity.dev || prev.parent !== identity.parent) {
        session.workspaceId = identity;
        sessionsDirty = true;
      }
    }
  }
  if (configDirty) {
    try {
      writeJson(CONFIG_PATH, config);
    } catch (error) {
      console.error("[workspace] 更新改名后的路径失败：", error?.message || error);
    }
  }
  if (sessionsDirty) saveSessionsSoon();
}

function sweepCaches() {
  const referenced = new Set();
  for (const session of sessions) {
    for (const message of session.messages || []) {
      for (const file of message.attachments || []) {
        if (file?.id) referenced.add(file.id);
      }
    }
  }
  const cutoff = Date.now() - 14 * 24 * 60 * 60 * 1000;
  let changed = false;
  for (const [id, entry] of Object.entries(fileIndex)) {
    if (referenced.has(id)) continue;
    if (Number(entry?.at) > cutoff) continue;
    try {
      if (entry?.file) fs.rmSync(entry.file, { force: true });
    } catch {
      // 文件已经不在也不影响索引清理
    }
    delete fileIndex[id];
    changed = true;
  }
  if (changed) writeJson(FILE_INDEX_PATH, fileIndex);
  const dropOlder = (dir, maxAge, filter) => {
    let names = [];
    try {
      names = fs.readdirSync(dir);
    } catch {
      return;
    }
    const now = Date.now();
    for (const name of names) {
      if (filter && !filter(name)) continue;
      const full = path.join(dir, name);
      try {
        const stat = fs.statSync(full);
        if (!stat.isFile() || now - stat.mtimeMs < maxAge) continue;
        fs.rmSync(full, { force: true });
      } catch {
        // 单个文件删不掉就跳过
      }
    }
  };
  const week = 7 * 24 * 60 * 60 * 1000;
  dropOlder(path.join(DATA, "spill"), week);
  dropOlder(path.join(os.tmpdir(), "runlite-spill"), week);
  dropOlder(os.tmpdir(), 24 * 60 * 60 * 1000, (name) => name.startsWith("runlite-command-") && name.endsWith(".ps1"));
}

// 会话/请求带来的工作区路径必须是绝对路径 + 真实存在的文件夹，否则工具沙箱、
// 文件树、侧栏分组全都会跟着错位（相对路径还会被解析到别的盘符上）。
function normalizeWorkspace(raw, fallback = config.workspace) {
  const text = typeof raw === "string" ? raw.trim() : "";
  if (!text) {
    if (isDirectory(fallback)) return fallback;
    throw new Error("没有可用的工作区。");
  }
  const resolved = path.resolve(text);
  if (!isDirectory(resolved)) throw new Error(`「${resolved}」不存在，或者不是一个文件夹。`);
  return resolved;
}

// 会话用到的目录自动进「已打开文件夹」列表：否则 /files、/raw 按 ws 找根时会因为
// 不在列表里而悄悄退回当前工作区，文件树显示的就成了别的目录。
function registerWorkspace(target) {
  const list = Array.isArray(config.workspaces) ? config.workspaces : [];
  if (!isDirectory(target)) return false;
  if (list.some((root) => samePath(root, target))) return false;
  config.workspaces = [...list, target];
  try {
    writeJson(CONFIG_PATH, config);
  } catch (error) {
    console.error("[workspace] 记账新目录失败：", error?.message || error);
  }
  return true;
}

function rootAt(ws) {
  const list = rootList();
  const raw = typeof ws === "string" ? ws.trim() : "";
  // 请求里的 ws 可能是「第几个文件夹」，也可能是具体路径；路径优先，找不到再回退。
  if (raw && !/^\d+$/.test(raw)) {
    const target = path.resolve(raw);
    const hit = list.find((root) => samePath(root, target));
    if (hit) return hit;
    if (isDirectory(target) && sessions.some((session) => samePath(session.workspace, target))) return target;
    return list.find((root) => samePath(root, config.workspace)) ?? list[0];
  }
  const i = Number(raw || NaN);
  if (Number.isInteger(i) && i >= 0 && i < list.length) return list[i];
  // 没指定文件夹时，先认当前工作区，而不是列表里的第一个——
  // 否则「工作区是 D:\curfirst、列表第一个是 D:\carcode」时，相对路径全会找错地方。
  return list.find((root) => samePath(root, config.workspace)) ?? list[0];
}

// 请求里的路径可以是工作区内的相对路径，也可以是某个已打开文件夹下的绝对路径。
function resolveRequestPath(asked, ws) {
  const raw = String(asked ?? "").trim();
  let base = rootAt(ws);
  if (raw && path.isAbsolute(raw)) {
    const hit = rootList().find((root) => {
      const rel = path.relative(root, raw);
      return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
    });
    if (!hit) throw new Error("这个路径不在任何已打开的文件夹里。");
    base = hit;
  }
  const rel = raw && path.isAbsolute(raw) ? path.relative(base, raw) : raw;
  // 相对路径可能属于另一个已打开的文件夹（聊天里点开的文件来自该会话自己的工作区），
  // 所以按「当前工作区 → 其它文件夹」的顺序找一个真的存在的。
  if (rel && !(raw && path.isAbsolute(raw))) {
    const order = [base, ...rootList().filter((root) => root !== base)];
    for (const root of order) {
      try {
        if (fs.existsSync(resolveInside(root, rel).full)) return { base: root, rel };
      } catch {
        // 越界的候选直接跳过，换下一个文件夹
      }
    }
  }
  return { base, rel };
}

function writeJson(file, value) {
  writeDurable(file, JSON.stringify(value, null, 2));
}

function validWindow(value) {
  const number = Number(value);
  if (!Number.isFinite(number) || number < 8000) return null;
  return Math.min(Math.round(number), 2_000_000);
}

function projection(session, mode, skipId) {
  const profile = providerProfile(config);
  const hint = [...(session.messages ?? [])].reverse().find((item) => item.role === "user" && item.content)?.content ?? "";
  const system = systemPrompt(session.workspace || config.workspace, hint);
  const defs = mode === "ask" ? [] : enabledTools();
  const withTools = defs.length > 0;
  // 工具定义和系统提示也占窗口，按字符估算进压力，否则百分比永远偏低。
  const overhead =
    estimateTokens(system) +
    (withTools
      ? estimateTokens(JSON.stringify(defs.map((tool) => ({ name: tool.name, description: tool.description, parameters: tool.parameters }))))
      : 0);
  // 引擎没接管时，快到窗口就自动收一段，别等撞满才拦。
  let compacted = null;
  if (!engineActive() && config.skills.compress !== false) {
    compacted = autoCompact(session, { limit: profile.contextLimit, overhead });
  }
  const packed = projectMessages(session, system, {
    // 接管压缩后本地不再插压缩提示，免得和引擎的指导重复。
    nudge: mode !== "ask" && config.skills.compress !== false && !engineActive(),
    skipId,
    limit: profile.contextLimit,
    keepReasoning: profile.id === "deepseek" && profile.thinking && withTools,
    overhead,
  });
  const view = packed.view;
  if (compacted) view.nudge = `已自动压缩 ${compacted.id}（原文还在，可 restore 找回）`;
  applyEngineView(session, view);
  return packed;
}

// 引擎在跑就用它的真实口径覆盖估算值，面板和提示才对得上。
// 只有 projection 会走到这儿是不够的：启动、手动压缩、restore 三处都直接调
// projectMessages，写回去的还是本地估算，面板就长期停在 90% 以上。
function applyEngineView(session, view) {
  if (!engineActive() || !view) return view;
  // 冷启动时缓存可能是几分钟前的，放宽到 10 分钟也比本地估算靠谱。
  const live = bili.sessionSummary(`arca-${session.id}`, 10 * 60_000);
  if (!live) {
    // 引擎在跑，但这个会话还没回报数字。宁可留着上一轮的引擎值，
    // 也不要把本地按字符估的几十万写回去——那会让面板凭空跳到 100%。
    const prev = session.context && session.context !== view ? session.context : null;
    if (prev?.source === "engine" && Number(prev.limit) >= 8000) {
      view.limit = prev.limit;
      view.visibleTokens = Math.min(Number(prev.visibleTokens) || 0, prev.limit);
      view.textTokens = prev.textTokens ?? view.textTokens;
      view.toolTokens = prev.toolTokens ?? view.toolTokens;
      view.summaryTokens = prev.summaryTokens ?? view.summaryTokens;
      view.rawTokens = prev.rawTokens ?? view.visibleTokens;
      view.engineBlocks = prev.engineBlocks ?? 0;
      view.source = "engine";
      view.engineStale = true;
      view.pressure = Math.round((view.visibleTokens / view.limit) * 1000) / 1000;
      view.nudge = "引擎托管：这一轮还没回报，先显示上一轮的数";
      return view;
    }
    view.source = "estimate";
    view.nudge = "引擎还没回报：这里显示本地估算";
    return view;
  }
  // 压缩前的本地估算留着，面板上能对照「压缩前 → 压缩后」。
  // 反复覆盖（定时器、每轮投影）时别把已经换过的引擎数当成压缩前，
  // 否则「压缩前」会和「压缩后」一样大，对照就没意义了。
  const before = Number(view.rawTokens) || 0;
  const wasEngine = view.source === "engine";
  view.rawTokens = wasEngine && before > 0 ? Math.max(before, Number(view.visibleTokens) || 0) : Number(view.visibleTokens) || 0;
  view.limit = live.contextWindow;
  view.visibleTokens = Math.round(Math.min(live.contextTokens, live.contextWindow));
  view.textTokens = view.visibleTokens;
  view.toolTokens = 0;
  view.summaryTokens = 0;
  view.overheadTokens = 0;
  view.pressure = Math.round((view.visibleTokens / view.limit) * 1000) / 1000;
  view.engineBlocks = live.blocks ?? 0;
  view.source = "engine";
  view.engineStale = false;
  view.nudge = view.pressure >= 0.85 ? "引擎托管：接近窗口，bili 会自己压缩" : "引擎托管";
  return view;
}

function publicMessage(message) {
  const content = stripDriveMarks(message?.content, true);
  const changed = content !== message?.content;
  if (!message?.replay && !changed && !message?.modelNote) return message;
  const copy = { ...message };
  delete copy.replay;
  delete copy.modelNote;
  if (changed) copy.content = content;
  return copy;
}

function publicEngineInfo() {
  const info = bili.info();
  return {
    state: info.state,
    version: info.version,
    port: info.port,
    running: info.running,
    enabled: info.enabled,
    available: info.available,
    error: info.error,
    entry: info.entry,
    log: info.log.slice(-10),
  };
}

function publicConfig() {
  const profile = providerProfile(config);
  const pluginOf = new Map();
  for (const plugin of pluginState.plugins) {
    for (const tool of plugin.tools) pluginOf.set(tool.id, plugin.id);
  }
  return {
    workspace: config.workspace,
    workspaces: rootList(),
    baseUrl: config.baseUrl,
    model: config.model,
    modelChoices: config.modelChoices,
    providerModels: config.providerModels,
    providers: Object.fromEntries(
      Object.values(config.providers ?? {}).map((provider) => [
        provider.id,
        {
          id: provider.id,
          name: provider.name,
          baseUrl: provider.baseUrl,
          hasKey: Boolean(provider.apiKey),
          model: provider.model,
          choices: provider.choices,
        },
      ]),
    ),
    activeProvider: config.activeProvider,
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
    drive: config.drive,
    permissions: config.permissions,
    sandbox: config.sandbox,
    verify: config.verify,
    edits: config.edits,
    qq: publicQq(config.qq),
    napcat: publicNapcat(config.napcat),
    engine: config.engine,
    fileOpen: config.fileOpen ?? "builtin",
    theme: config.theme === "light" ? "light" : "runlite",
    engineAvailable: bili.available(),
    engineRunning: bili.active(),
    engineInfo: publicEngineInfo(),
    catalog: tools.map((tool) => ({
      id: tool.id,
      name: tool.name,
      description: tool.description,
      risk: tool.risk,
      plugin: tool.mcp ? "mcp" : pluginOf.get(tool.id) ?? null,
    })),
  };
}

function noteWarning(session, kind, message, extra = {}) {  const warning = {
    id: randomUUID(),
    kind,
    message,
    at: Date.now(),
    recoverable: extra.recoverable !== false,
    ...extra,
  };
  session.lastWarning = warning;
  session.warnings = [...(Array.isArray(session.warnings) ? session.warnings : []), warning].slice(-20);
  return warning;
}

function classifyError(error) {
  const raw = error instanceof Error ? error.message : String(error ?? "运行失败");
  const text = raw.toLowerCase();
  if (/401|403|unauthorized|invalid api key|incorrect api key|密钥|api key/.test(text)) {
    return { kind: "auth", message: "模型接口没有接受密钥。请到「设置 → 模型接入」检查 Key 是否有效、是否过期。", detail: raw };
  }
  if (/429|rate limit|too many requests/.test(text)) {
    return { kind: "rate", message: "请求太频繁，被模型接口限流了。等一会儿再试。", detail: raw };
  }
  if (/timeout|timed out|超时|etimedout/.test(text)) {
    return { kind: "timeout", message: "等待模型超时，任务被中断。可以重试，或把长任务拆小。", detail: raw };
  }
  if (/fetch failed|econn|enotfound|network|连不上|连接|无法连接|网络/.test(text)) {
    return { kind: "network", message: "连不上模型接口（网络或代理问题）。检查网络后重试。", detail: raw };
  }
  if (/abort/.test(text)) {
    return { kind: "aborted", message: "任务已停止。", detail: raw };
  }
  return { kind: "model", message: `模型调用失败：${raw}`, detail: raw };
}

function publicQuestion(session) {
  if (!session.pendingQuestion) return null;
  const entry = questions.get(session.pendingQuestion);
  if (!entry?.question) return null;
  return { id: entry.id, question: entry.question, options: entry.options ?? [] };
}

function publicSession(session) {
  return {
    id: session.id,
    title: session.title,
    status: session.status,
    workspace: session.workspace,
    workspaceLabel: workspaceLabel(session.workspace).label,
    workspaceMissing: !isDirectory(session.workspace),
    updatedAt: session.updatedAt,
    messages: session.messages.map(publicMessage),
    surface: session.surface ?? "agent",
    drive: session.drive ?? "once",
    channel: session.channel ?? "local",
    qqUser: session.qqUser ?? null,
    qqRole: session.qqUser ? qqRole(config.qq, session.qqUser) : null,
    plan: session.plan,
    context: session.context ?? null,
    goal: session.goal ?? null,
    subagents: session.subagents ?? [],
    todos: session.todos ?? [],
    question: publicQuestion(session),
    lastUsage: session.lastUsage ?? null,
    warnings: Array.isArray(session.warnings) ? session.warnings.slice(-20) : [],
    lastWarning: session.lastWarning ?? null,
    review: config.edits.review ? reviewOf(session.id) : null,
    queue: publicQueue(session),
  };
}

function publicQueue(session) {
  const queue = Array.isArray(session.queue) ? session.queue : [];
  return queue.map((item) => ({ id: item.id, text: item.text, at: item.at, mode: item.mode, drive: item.drive }));
}

// ---- 目标：跟随最新输入更新当前目标，但避免把每条输入都记成历史 ----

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
  if (!session.goal || session.goal.status === "done") {
    session.goal = blankGoal(text);
  } else if (!session.goal.manual && session.goal.objective !== text) {
    session.goal.objective = text;
    session.goal.revision = (session.goal.revision || 0) + 1;
    session.goal.updatedAt = Date.now();
  }
  return session.goal ?? null;
}

function syncGoalTasks(session, plan) {
  const goal = session.goal;
  if (!goal) return;
  // 目标的任务清单归模型自己维护：它用 update_goal 写过 tasks（tasksFromPlan 为 false）
  // 就不要再被流程步骤盖掉，否则写得再认真，一收尾又变回「记下要求 / 模型流式回复」两条。
  if (goal.tasksFromPlan === false) return;
  const steps = Array.isArray(plan) ? plan : session.plan ?? [];
  goal.tasks = steps.map((step) => ({ id: step.id, label: step.label, state: step.state }));
  goal.tasksFromPlan = true;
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
    goal.tasksFromPlan = false;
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
  res.writeHead(status, corsHeaders(res, {
    "content-type": "application/json; charset=utf-8",
    // 接口给的是会话、配置、状态这类即时数据：进磁盘缓存只会越攒越大，还容易读到旧值。
    // 每个会话几分钟就几 MB，之前没有这一行，Chromium 把它们全写进了 Cache 目录。
    "cache-control": "no-store",
  }));
  res.end(JSON.stringify(body));
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

// Vite 产物带内容哈希（editor.worker-BCzxt1at.js），文件名一变内容就变，可以放心让浏览器
// 长缓存；入口 HTML 和图标必须每次回源。之前一律 no-cache，monaco 的 worker 每次启动重下。
function immutableAsset(file) {
  const rel = path.relative(DIST, file);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return false;
  const [head] = rel.split(path.sep);
  return head === "assets" && /-[A-Za-z0-9_-]{8}\.[A-Za-z0-9]+$/.test(path.basename(file));
}

function sendFile(res, file, status = 200) {
  const type = MIME[path.extname(file).toLowerCase()] ?? "application/octet-stream";
  const headers = {
    "content-type": type,
    "cache-control": immutableAsset(file) ? "public, max-age=31536000, immutable" : "no-cache",
    "x-content-type-options": "nosniff",
  };
  // 界面只在本地壳里跑，没有任何外部脚本或 CDN 依赖（katex 字体、monaco worker 全部自托管），
  // 之前一条 CSP 都没有：一旦哪天对话里渲染出注入的 HTML，浏览器没有任何第二道锁。
  if (type.startsWith("text/html")) {
    headers["content-security-policy"] = [
      "default-src 'self'",
      "script-src 'self'",
      "worker-src 'self' blob:",
      "style-src 'self' 'unsafe-inline'",
      "img-src 'self' data: blob:",
      "font-src 'self' data:",
      "connect-src 'self'",
      "frame-ancestors 'none'",
      "base-uri 'none'",
      "form-action 'none'",
    ].join("; ");
  }
  res.writeHead(status, corsHeaders(res, headers));
  fs.createReadStream(file).pipe(res);
}

// ---- 聊天附件：上传、读取、把附件内容展开给模型 ----

function readRaw(req, limit = FILE_LIMIT) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error(`文件超过 ${Math.round(limit / 1024 / 1024)} MB。`));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function safeFileName(name) {
  const base = path
    .basename(String(name || "file"))
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, "_")
    .trim();
  return (base || "file").slice(-120);
}

function mimeOf(name, given) {
  const ext = path.extname(name).toLowerCase();
  const type = String(given || "").split(";")[0].trim();
  if (type && type !== "application/octet-stream") return type;
  if (IMAGE_EXT[ext]) return IMAGE_EXT[ext];
  if (TEXT_EXT.has(ext)) return "text/plain";
  return "application/octet-stream";
}

function kindOf(name, mime) {
  const ext = path.extname(name).toLowerCase();
  if (String(mime ?? "").startsWith("image/") || IMAGE_EXT[ext]) return "image";
  if (TEXT_EXT.has(ext) || String(mime ?? "").startsWith("text/") || /json|xml|csv/.test(String(mime ?? ""))) {
    return "text";
  }
  return "other";
}

function saveAttachment(name, mime, buffer) {
  const safe = safeFileName(name);
  const ext = path.extname(safe).toLowerCase().slice(0, 12);
  const id = randomUUID();
  const target = path.join(FILE_ROOT, `${id}${ext}`);
  fs.writeFileSync(target, buffer);
  const entry = {
    id,
    name: safe,
    mime: mimeOf(safe, mime),
    size: buffer.length,
    kind: kindOf(safe, mime),
    file: target,
    at: Date.now(),
  };
  fileIndex[id] = entry;
  writeJson(FILE_INDEX_PATH, fileIndex);
  return entry;
}

function attachmentMeta(entry) {
  return {
    id: entry.id,
    name: entry.name,
    mime: entry.mime,
    size: entry.size,
    kind: entry.kind,
    url: `/api/files/${entry.id}`,
  };
}

const TEXT_ATTACHMENT_CAP = 200_000;

// 图片走 data URL、文本直接进正文、其他只给路径说明；读一次就缓存，避免每轮重复读盘。
function loadAttachment(entry) {
  const cached = attachmentCache.get(entry.id);
  if (cached) return cached;
  if (!entry.file || !fs.existsSync(entry.file)) return null;
  const raw = fs.readFileSync(entry.file);
  const base = { name: entry.name, mime: entry.mime, kind: entry.kind, size: entry.size };
  let value;
  if (entry.kind === "image" && raw.length <= 8 * 1024 * 1024) {
    const data = raw.toString("base64");
    value = { ...base, data, url: `data:${entry.mime};base64,${data}` };
  } else if (entry.kind === "text") {
    const text = raw.toString("utf8");
    value = {
      ...base,
      text:
        text.length > TEXT_ATTACHMENT_CAP
          ? `${text.slice(0, TEXT_ATTACHMENT_CAP)}\n\n（其余 ${text.length - TEXT_ATTACHMENT_CAP} 字省略。）`
          : text,
    };
  } else {
    value = {
      ...base,
      note: `【附件：${entry.name}（${entry.mime || "未知类型"}，${Math.max(1, Math.round(entry.size / 1024))} KB）】这类文件不能直接读成文字，需要时用工具按路径读：${entry.file}`,
    };
  }
  attachmentCache.set(entry.id, value);
  return value;
}

// 把消息上的 attachments 元信息展开成模型编码用的 files。
function withAttachmentContent(messages) {
  return messages.map((message) => {
    if (!Array.isArray(message.attachments) || !message.attachments.length) return message;
    const files = message.attachments
      .map((meta) => {
        const entry = fileIndex[meta?.id];
        return entry ? loadAttachment(entry) : null;
      })
      .filter(Boolean);
    if (!files.length) return message;
    return { ...message, files };
  });
}

function sendAttachment(res, entry, download) {
  if (!entry || !fs.existsSync(entry.file)) {
    sendJson(res, 404, { error: "这个附件不在了。" });
    return;
  }
  const suffix = download ? `; filename*=UTF-8''${encodeURIComponent(entry.name)}` : "";
  res.writeHead(200, corsHeaders(res, {
    "content-type": entry.mime || "application/octet-stream",
    "content-length": fs.statSync(entry.file).size,
    "cache-control": "private, max-age=86400",
    ...(download ? { "content-disposition": `attachment${suffix}` } : {}),
  }));
  fs.createReadStream(entry.file).pipe(res);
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

function reviewOf(sessionId) {
  try {
    const review = listEdits(DATA, sessionId);
    return review.files.length ? review : null;
  } catch {
    return null;
  }
}

function snapshotEdit(session, toolId, args) {
  // 关掉「改完问一句」就是默认保留：不留快照，也就不占磁盘。
  if (!config.edits.review) return;
  const workspace = session.workspace || config.workspace;
  const rel = toolId === "remember" ? ".arca/MEMORY.md" : String(args?.path ?? "").trim();
  if (!rel) return;
  try {
    const located = resolveInside(workspace, rel);
    const stored = located.rel.replace(/\\/g, "/");
    if (!stored) return;
    captureBefore(DATA, session.id, workspace, stored, located.full);
  } catch {
    // 路径不合法时让工具自己报错，这里不挡。
  }
}

async function editFollowup(workspace, rel, sandbox) {
  const parts = [];
  try {
    const rule = rulesForFile(workspace, rel);
    if (rule) parts.push(rule);
  } catch {
    // 规则读不到不影响已经写上的文件。
  }
  try {
    const hook = await runAfterEdit(workspace, rel, sandbox);
    if (hook) parts.push(hook);
  } catch (error) {
    parts.push(`编辑后钩子没有跑完：${error instanceof Error ? error.message : "失败"}`);
  }
  return parts.join("\n\n");
}

function systemPrompt(workspace = config.workspace, hint = "") {
  return [
    "你是 RUN-LITE，跑在用户自己的 Windows 上的桌面代理。",
    `当前工作区是 ${workspace}。`,
    "用中文回答，先给结论，句子短，不要寒暄。",
    "查看目录、读取文件、搜索文本、搜索符号、写入文件、替换文本、运行命令，都调用对应工具，不要编造文件内容和命令输出。",
    "问某个名字在哪定义、谁在调用，用搜索符号，不要只靠猜关键词。",
    "改已有文件时用替换文本，原文要唯一。不要为了一处修改去整文件覆盖。",
    "用户定下来的约定用记下，写进工作区记忆，下次会话还会在。",
    "路径用相对工作区的路径。只有工具结果出现之后，才能说这一步已经完成。",
    "这一轮改过的文件，用户可以保留或回溯。不要说改动无法撤回。",
    ...(config.verify?.mode === "off"
      ? []
      : ["写入或替换之后会自动验收。工具结果里如果写了验收没过，要按文件和行号改，不要停在解释上。"]),
    "图形界面这一步还没有接上，不要假装已经点击了鼠标。",
    "需要分头查文件时，调用子智能体，不要把整段历史塞给它。",
    ...tuningNotes(),
    projectMemory(workspace).block,
    rulesBlock(workspace, hint),
    skillsBlock(workspace),
  ].join("");
}

// 本地压缩工具只管 context.mjs 的摘要块；引擎接管时这些工具交给 bili，不再重复给模型。
const LOCAL_CONTEXT_TOOLS = new Set(["compress", "decompress", "search_context", "acp_status"]);

function enabledTools() {
  const managed = engineActive();
  return tools.filter(
    (tool) => config.skills[tool.id] !== false && !(managed && LOCAL_CONTEXT_TOOLS.has(tool.id)),
  );
}

function clipModel(text) {
  // 工具结果完整交给模型：读文件和命令输出都不再截断。
  return String(text ?? "");
}

async function streamModel(messages, send, _isAborted, signal, toolDefs, sendThink, sessionId = "", overrides = null) {
  // 引擎还没起来时先等它：本轮一旦直连就绕过了压缩。
  if (engineWanted() && !bili.active() && !overrides?.bypassEngine) await bili.ensure().catch(() => {});
  const result = await streamChat({ config: overrides ? { ...config, ...overrides } : config, messages, tools: toolDefs, send, sendThink, signal, sessionId });
  // 引擎自己记账：拉一次真实字节数，给上下文面板和下一轮投影用。
  if (bili.active() && sessionId) void bili.refreshSession(`arca-${sessionId}`);
  return result;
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
  const baseConfig = workspace && workspace !== config.workspace ? { ...config, workspace } : config;
  // QQ 通道用自己的沙箱档位，和桌面这边互不影响。
  const qqChannel = session.channel === "qq";
  const toolConfig = qqChannel ? { ...baseConfig, sandbox: { ...config.sandbox, ...config.qq?.sandbox } } : baseConfig;
  // 权限分级：只读工具默认不问（autoRead 可关）；点过「总是允许」的规则也不再问。
  const autoRead = config.permissions?.autoRead !== false;
  // QQ 通道默认「完全允许」：手机上弹不出审批卡，等十分钟等于把回合卡死。
  // owner 号默认信任：即使全局把 autoApprove 关了，也不让主人卡在手机上没法审批。
  const channelAuto = qqChannel && (config.qq?.autoApprove !== false || qqRole(config.qq, session.qqUser) === "owner");
  const needsApproval =
    !channelAuto &&
    mode === "approve" &&
    !(autoRead && toolDef.risk === "read") &&
    !permissionAllows(config.permissions, toolDef.id, args);
  const step = {
    id: randomUUID(),
    label: toolDef.planLabel,
    state: needsApproval ? "wait" : "run",
  };
  const replyIndex = plan.findIndex((item) => item.id === "reply");
  plan.splice(replyIndex === -1 ? plan.length : replyIndex, 0, step);
  const tool = {
    id: randomUUID(),
    name: toolDef.name,
    risk: toolDef.risk,
    state: needsApproval ? "need_approval" : "running",
    summary: safePreview(toolDef, args),
  };
  const target = toolFile(toolDef.id, args, workspace);
  if (target) tool.file = target;
  assistant.tools.push(tool);
  emit("plan", { steps: plan });
  emit("tool", tool);
  saveSessionsSoon();

  if (needsApproval) {
    session.status = "attention";
    session.pendingTool = tool.id;
    // 记住这一步是谁、要干什么：用户点「总是允许」时要拿它折算一条规则。
    pendingArgs.set(tool.id, { toolId: toolDef.id, args, sessionId: session.id });
    // 绑了 QQ 就顺手推一条，人不在电脑前也能拍板。
    if (session.qqUser) {
      void sendQqNotice(
        config.qq,
        session.qqUser,
        `需要你点头：${tool.name}\n${tool.summary ?? ""}\n\n回「1」允许，「2」拒绝。`,
      );
    }
    emit("status", { status: "attention" });
    // 人离开、连接断了，这一步继续等。只有明确停止才会打断。
    const approved = await new Promise((resolve) => {
      let settled = false;
      let timer = null;
      const finish = (value) => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        resolve(value);
      };
      // 没有人点、页面只是挂着不关时，也必须自己结束，否则会话永远卡在 attention。
      timer = setTimeout(() => finish("timeout"), 10 * 60 * 1000);
      timer.unref?.();
      waiters.set(tool.id, finish);
      const quit = () => finish("broken");
      if (signal) {
        if (signal.aborted) quit();
        else signal.addEventListener("abort", quit, { once: true });
      }
    });
    waiters.delete(tool.id);
    pendingArgs.delete(tool.id);
    session.pendingTool = null;
    if (approved === "broken") {
      tool.state = "denied";
      tool.summary = "已停止，这一步没有执行";
      step.state = "done";
      emit("tool", tool);
  saveSessionsSoon();
      emit("plan", { steps: plan });
      return { aborted: true };
    }
    if (isAborted()) return { aborted: true };
    if (approved === "timeout") {
      tool.state = "denied";
      tool.summary = "批准超时（10 分钟），这一步没有执行";
      step.state = "done";
      emit("tool", tool);
      saveSessionsSoon();
      emit("plan", { steps: plan });
      return { denied: true, context: "批准超时，用户没有回应，这一步没有执行。" };
    }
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
    if (["write_file", "replace_text", "remember"].includes(toolDef.id)) snapshotEdit(session, toolDef.id, args ?? {});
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
    let verified = result;
    if (toolDef.id === "write_file" || toolDef.id === "replace_text") {
      const report = await checkWrite(workspace, toolConfig.verify, signal, (card) => {
        tool.verify = card;
        emit("tool", tool);
        saveSessionsSoon();
      });
      if (report) {
        tool.verify = {
          state: report.state,
          label: report.label,
          summary: report.summary,
          items: report.items,
        };
        verified = {
          ...result,
          detail: [result.detail, report.detail].filter(Boolean).join("\n\n"),
          context: `${result.context}\n\n${report.context}`,
          verify: tool.verify,
        };
        if (verified.detail) tool.detail = String(verified.detail);
        emit("tool", tool);
        saveSessionsSoon();
      }
    }
    if (["write_file", "replace_text"].includes(toolDef.id) && target) {
      const extra = await editFollowup(workspace, target, toolConfig.sandbox);
      if (extra) verified = { ...verified, context: `${verified.context || ""}\n\n${extra}`.trim() };
    }
    if (["write_file", "replace_text", "remember"].includes(toolDef.id)) {
      emit("review", { review: config.edits.review ? reviewOf(session.id) : null });
    }
    emit("tool", tool);
  saveSessionsSoon();
    emit("plan", { steps: plan });
    return { ok: true, result: verified };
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

function parallelRead(name, catalog, readOnly) {
  const toolDef = catalog.find((tool) => tool.id === name);
  if (!toolDef || config.skills[name] === false) return false;
  if (readOnly && toolDef.risk !== "read") return false;
  return PARALLEL_READS.has(toolDef.id);
}

async function runCall(call, catalog, readOnly, session, assistant, plan, emit, isAborted, signal, mode, depth) {
  const toolDef = catalog.find((tool) => tool.id === call.name);
  const denied = depth ? "子智能体不能使用这个技能。" : "这个技能没有开启，或没有这个工具。";
  if (!toolDef || config.skills[call.name] === false) return { id: call.id, context: denied };
  if (readOnly && toolDef.risk !== "read") {
    return {
      id: call.id,
      context: "当前工作模式只允许只读：写文件和执行命令被禁用。把这一步写进回答里，不要执行。",
    };
  }
  let parsed = {};
  try {
    parsed = JSON.parse(call.arguments || "{}");
  } catch {
    return { id: call.id, context: "工具参数不是合法的 JSON。" };
  }
  try {
    const outcome = await performTool(session, assistant, plan, emit, isAborted, signal, mode, toolDef, parsed, depth);
    if (outcome.aborted || isAborted()) return { id: call.id, aborted: true };
    return {
      id: call.id,
      context: clipModel(outcome.result?.context || outcome.context || "没有结果。"),
      compressed: call.name === "compress",
      fault: outcome.error ? String(outcome.context || "工具失败") : "",
      verify: outcome.result?.verify?.state || "",
    };
  } catch (error) {
    if (isAborted() || error?.name === "AbortError") return { id: call.id, aborted: true };
    const message = error instanceof Error ? error.message : "这一步没有完成";
    return { id: call.id, context: `工具失败：${message}`, fault: message };
  }
}

async function runCalls(calls, catalog, readOnly, session, assistant, plan, emit, isAborted, signal, mode, depth = 0) {
  const waves = toolWaves(calls, (call) => parallelRead(call.name, catalog, readOnly));
  const results = [];
  for (const wave of waves) {
    if (isAborted()) return { aborted: true, results };
    const jobs = wave.map((call) =>
      runCall(call, catalog, readOnly, session, assistant, plan, emit, isAborted, signal, mode, depth),
    );
    const settled = wave.length > 1 ? await Promise.all(jobs) : [await jobs[0]];
    for (const item of settled) {
      results.push(item);
      if (item.aborted) return { aborted: true, results };
    }
  }
  return { aborted: false, results };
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

// 工作模式的续跑提示：不落盘，只拼进本次请求的 history，
// 让模型看到目标的当前状态，自己决定下一步，而不是每段都等我再发一句。
const VERIFY_NUDGE = "验收没过。按上一条工具结果里的文件和行号改，改完会再验一次。不要只解释。";

function rememberVerify(open, outcome) {
  const state = outcome?.result?.verify?.state;
  if (state === "fail") return true;
  if (state === "pass") return false;
  return open;
}

function verifyFollowUp(result) {
  const said = String(result?.content ?? "");
  const turn = { role: "assistant", content: said };
  if (result?.thinking) turn.reasoning_content = result.thinking;
  if (result?.replay) turn.replay = result.replay;
  const next = [];
  if (said.trim() || result?.thinking || result?.replay) next.push(turn);
  next.push({ role: "user", content: VERIFY_NUDGE });
  return next;
}

function driveNudge(drive, index, total, goal) {
  if (drive === "research") {
    if (index >= total) {
      return "这是最后一段。不要再搜索。用已经拿到的材料写报告：每个判断后面标 [n]，文末用「来源」列出编号、标题和网址。网址只能来自这次的工具结果。";
    }
    return `继续检索（第 ${index}/${total} 段，深研究）。换一个搜索词，或打开还没读的页面。不要写文件。材料够了就写带来源的报告，然后停。`;
  }
  const head = `继续推进（第 ${index}/${total} 段，工作模式：${drive === "create" ? "创造模式" : "任务推进"}）。`;
  const rules =
    drive === "create"
      ? [
          "1. 先读上面的目标和任务，自己决定下一件最有价值的改进；目标已经完成，就用 update_goal 写一个更具体的子目标接着做。",
          "2. 每一段至少落地一处具体变化（写文件、改文件或运行验证），不要只做分析。",
          "3. 需要我拍板取舍时才停下来提问；不要问「要不要继续」。",
          "4. 目标真的走完了，用 update_goal 把 status 设为 done，再用一两句中文收尾。",
        ]
      : [
          "1. 先判断目标是否需要更新：需要就调用 update_goal 写明 objective、status 和 tasks。",
          "2. 然后直接做下一件最能推进目标的事；不要问「要不要继续」。",
          "3. 目标已完成或确实没有能推进的事，就调用 update_goal 把 status 设为 done，再给一句收尾。",
        ];
  return [head, `\n当前目标：\n${renderGoal(goal ?? null)}\n`, ...rules].join("\n");
}

// 开跑前先告诉模型「这一轮可以自己接着做」，否则它还是回一句就收工。
function driveBrief(drive) {
  if (drive === "research") {
    return "（当前工作模式是「深研究」。只读：可以网页搜索、打开网页、读工作区里的文件，不能写文件，也不能跑命令。先用不同的搜索词检索，再打开最相关的几页。最后只写报告，不要再搜。报告用中文，每个关键判断后面标 [1]、[2] 这种编号，文末用「来源」列出编号、标题和网址。网址必须来自工具结果，不要编。材料不够就说明缺什么，不要用猜测补齐。）";
  }
  if (drive === "create") {
    return "（当前工作模式是「创造模式」。这不是一句话就能答完的事：先用 update_goal 把目标和任务写清楚，然后自己一段一段往下做，做到目标完成再用 update_goal 标 done。只有需要我拍板的取舍才停下来问。）";
  }
  return "（当前工作模式是「任务推进」。先用 update_goal 把目标拆成几项任务，然后直接动手做，不要说「要不要继续」。目标完成后再把 status 设为 done。）";
}

async function runModel(session, assistant, plan, emit, isAborted, signal, mode, sendToken, drive = "once") {
  // 「只出方案」只给只读工具，写操作在执行处也会被拦下。
  const readOnly = drive === "plan" || drive === "research";
  const defs =
    mode === "ask" ? [] : readOnly ? enabledTools().filter((tool) => tool.risk === "read") : enabledTools();
  let packed = projection(session, mode, assistant.id);
  session.context = packed.view;
  emit("context", packed.view);
  // 引擎托管时窗口归它管，本地估算再大也不该拦下这一轮。
  if (!engineActive() && packed.view.pressure >= 1) {
    await speak(
      sendToken,
      "可见上下文已经超过窗口估算。这一轮不请求模型。请先压缩较早的序号，例如「压缩 1-4：摘要」。当前问题会留在上下文里，原文也不会删。",
      isAborted,
    );
    return isAborted() ? "aborted" : "ok";
  }
  let history = packed.messages;
  if (readOnly) {
    history = history.concat([
      {
        role: "user",
        content:
          drive === "research"
            ? driveBrief("research")
            : "（当前工作模式是「只出方案」：只读工具可用，写文件和执行命令被禁用。请只读、只分析，把方案和要改的具体位置写清楚，不要动手改。）",
      },
    ]);
  } else if (drive === "task" || drive === "create") {
    history = history.concat([{ role: "user", content: driveBrief(drive) }]);
  }
  let hitLimit = false;
  // 输出额度被思考吃干净时，换一条不思考的通道补一次，并留下可见说明。
  let quietRetried = false;
  let cutNote = "";

  const sendThink = (chunk) => {
    if (isAborted()) return;
    assistant.thinking = `${assistant.thinking || ""}${chunk}`.slice(0, 200_000);
    emit("think", { text: chunk });
  };

  const truncated = (result) => result.finish === "length" || result.finish === "max_tokens";

  const maxRounds = 24;
  // 询问模式没有工具可用，续跑只会重复空话，直接压成一段。
  const totalSegments = mode === "ask" ? 1 : Math.max(1, DRIVE_LIMITS[drive] ?? 1);
  const autoSegments = totalSegments - 1;
  let idleSegments = 0;
  let lastReply = "";

  for (let segment = 0; segment < totalSegments; segment += 1) {
    if (isAborted()) return "aborted";
    if (segment > 0) {
      // 上一段说完就停；目标已完成，或连续两段没做事，就不再自己往下接。
      if (session.goal?.status === "done" || idleSegments >= 2) break;
      // 进度只留在计划步骤上。写进正文会被复制走，几段叠在一起还会空出大段空白。
      let step = plan.find((item) => item.id === "drive");
      const label = `继续 ${segment}/${autoSegments}`;
      if (!step) {
        step = { id: "drive", label, state: "run" };
        plan.push(step);
      } else {
        step.label = label;
        step.state = "run";
      }
      emit("plan", { steps: plan });
      if (isAborted()) return "aborted";
      history = history.concat([
        ...(lastReply ? [{ role: "assistant", content: lastReply }] : []),
        { role: "user", content: driveNudge(drive, segment, autoSegments, session.goal) },
      ]);
    }
    lastReply = "";
    const goalAtStart = session.goal?.updatedAt ?? 0;
    let segmentTools = 0;
    let verifyOpen = false;
    let verifyRepairs = 0;

    for (let round = 0; round < maxRounds; round += 1) {
      if (isAborted()) return "aborted";
      // 插话：用户在你干活时补的一句，下一个步骤开始前塞进去，不用等这一轮结束。
      const pendingSteers = steers.get(session.id);
      if (pendingSteers?.length) {
        for (const item of pendingSteers.splice(0)) {
          history = history.concat([{ role: "user", content: `（用户在你干活时插了一句）${item.text}` }]);
        }
        steers.delete(session.id);
      }
      const reply = plan.find((stepItem) => stepItem.id === "reply");
      if (reply) reply.state = "run";
      emit("plan", { steps: plan });
      let result = await streamModel(withAttachmentContent(history), sendToken, isAborted, signal, defs, sendThink, session.id);
      if (result.usage) {
        session.lastUsage = { ...result.usage, ms: result.ms ?? 0, at: Date.now() };
        emit("usage", session.lastUsage);
      }
      if (isAborted()) return "aborted";
      if (!result.toolCalls.length && !String(result.content ?? "").trim() && truncated(result) && !quietRetried) {
        // 典型形态：reasoning_content 把 max_tokens 全用光，正文一个字都没有。
        // 关掉思考、清掉思考深度重跑同一轮，让额度落到正文上。
        quietRetried = true;
        emit("think", { text: "\n\n（这一轮输出额度全被思考用掉了，正在关掉思考重试。）\n" });
        let retry = null;
        try {
          retry = await streamModel(withAttachmentContent(history), sendToken, isAborted, signal, defs, sendThink, session.id, {
            thinking: false,
            effort: "",
          });
        } catch (error) {
          if (isAborted() || error?.name === "AbortError") return "aborted";
          retry = null;
        }
        if (retry?.usage) {
          session.lastUsage = { ...retry.usage, ms: retry.ms ?? 0, at: Date.now() };
          emit("usage", session.lastUsage);
        }
        if (isAborted()) return "aborted";
        if (retry && (String(retry.content ?? "").trim() || retry.toolCalls.length)) result = retry;
        else cutNote = "\n\n这一轮模型把输出额度全用在思考上了，正文没有吐出来。可以在设置里调高「输出上限」，或把「思考深度」调低，再发一次。";
      }
      if (!result.toolCalls.length) {
        if (verifyOpen && verifyRepairs < 2) {
          verifyRepairs += 1;
          verifyOpen = false;
          history = history.concat(verifyFollowUp(result));
          continue;
        }
        if (truncated(result) && String(result.content ?? "").trim()) {
          cutNote = "\n\n（回答写到输出上限被截断了，说「接着写」我继续。）";
        }
        lastReply = String(result.content ?? "").trim();
        hitLimit = false;
        break;
      }
      segmentTools += result.toolCalls.length;
      hitLimit = round === maxRounds - 1;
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
      const batch = await runCalls(result.toolCalls, tools, readOnly, session, assistant, plan, emit, isAborted, signal, mode);
      if (batch.aborted || isAborted()) return "aborted";
      for (const item of batch.results) {
        if (item.compressed) compressed = true;
        verifyOpen = rememberVerify(verifyOpen, { result: { verify: { state: item.verify } } });
        exchange.push({ role: "tool", tool_call_id: item.id, content: item.context });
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

    // 段末结算：这一段既没动工具、也没改目标，就算空转一段。
    if (segmentTools === 0 && (session.goal?.updatedAt ?? 0) === goalAtStart) idleSegments += 1;
    else idleSegments = 0;
    if (drive === "research" && segment > 0 && segmentTools === 0 && /\[\d+\]/.test(lastReply) && /来源/.test(lastReply)) break;
    emit("goal", session.goal);
    if (session.goal?.status === "done") break;
  }

  publishContext(session, emit, mode);
  assistant.content = stripDriveMarks(assistant.content, true);
  if (hitLimit) await speak(sendToken, "\n\n连续调用工具已到上限，先停在这里。", isAborted);
  if (cutNote) await speak(sendToken, cutNote, isAborted);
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

// 子智能体独立跑：轮次要够它多读几处再下结论，压缩交给引擎。
const SUBAGENT_ROUNDS = 24;

async function runSubagent(args, signal, host) {  const task = String(args.task ?? "").trim().slice(0, 2000);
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
  const allowed = [...fileTools, ...exploreTools].filter((tool) => config.skills[tool.id] !== false);
  let speech = "";
  // 子智能体的真实用量：prompt 记输入、completion 记输出，别再按字数估。
  let used = 0;
  let usedPrompt = 0;
  let lastFault = "";
  const addUsage = (result) => {
    const usage = result?.usage;
    if (!usage) return;
    const prompt = Number(usage.prompt) || 0;
    const total = Number(usage.total) || 0;
    const completion = Number(usage.completion) || Math.max(0, total - prompt);
    usedPrompt += prompt;
    used += completion;
  };
  try {
  if (!config.apiKey) {
    agent.local = true;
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
    const memory = projectMemoryBrief(host.session?.workspace || config.workspace);
    const messages = [
      {
        role: "system",
        content:
          "你是 RUN-LITE 的子智能体。只完成这一件小事，用中文，先给结论。不要派生子智能体。手上有目录、读取、搜索、通配、正则、写入、替换和命令工具，多读几处再下结论。" +
          (memory ? `\n\n${memory}` : ""),
      },
      { role: "user", content: task },
    ];
    // 子智能体也要管上下文：轮次一多，先把较早的工具结果收短，最近的保持原样。
    const subagentTokens = () =>
      messages.reduce(
        (sum, message) => sum + estimateTokens(message.content || "") + estimateTokens(JSON.stringify(message.tool_calls || "")),
        0,
      );
    const compactSubagent = () => {
      const budget = Math.max(6000, Math.round(providerProfile(config).contextLimit * 0.55));
      if (subagentTokens() <= budget) return;
      const toolIndexes = messages.map((message, index) => (message.role === "tool" ? index : -1)).filter((index) => index >= 0);
      for (const index of toolIndexes.slice(0, Math.max(0, toolIndexes.length - 3))) {
        const message = messages[index];
        if (message.content.length > 400) {
          message.content = `${message.content.slice(0, 400)}\n…（较早的工具结果已省略，需要时重新读取）`;
        }
      }
    };
    let verifyOpen = false;
    let verifyRepairs = 0;
    for (let round = 0; round < SUBAGENT_ROUNDS; round += 1) {
      compactSubagent();
      const result = await streamModel(messages, () => {}, host.isAborted, signal, allowed, undefined, host.session?.id ?? "");
      addUsage(result);
      if (host.isAborted()) {
        const error = new Error("已停止");
        error.name = "AbortError";
        throw error;
      }
      if (!result.toolCalls.length) {
        if (verifyOpen && verifyRepairs < 1) {
          verifyRepairs += 1;
          verifyOpen = false;
          messages.push(...verifyFollowUp(result));
          continue;
        }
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
      const batch = await runCalls(
        result.toolCalls,
        allowed,
        false,
        host.session,
        host.assistant,
        host.plan,
        host.emit,
        host.isAborted,
        signal,
        host.mode,
        1,
      );
      if (batch.aborted || host.isAborted()) {
        const error = new Error("已停止");
        error.name = "AbortError";
        throw error;
      }
      for (const item of batch.results) {
        if (item.fault) lastFault = item.fault;
        verifyOpen = rememberVerify(verifyOpen, { result: { verify: { state: item.verify } } });
        messages.push({ role: "tool", tool_call_id: item.id, content: item.context });
      }
    }
    if (!speech) {
      speech = lastFault
        ? `子智能体没有收尾。原因：${lastFault}`
        : `子智能体连续调用工具到了上限（${SUBAGENT_ROUNDS} 轮）。`;
    }
  }
  const detail = speech.slice(0, 1500);
  agent.state = "done";
  agent.tokens = used;
  agent.promptTokens = usedPrompt;
  agent.summary = speech.replace(/\s+/g, " ").slice(0, 240);
  agent.detail = speech.slice(0, 4000);
  agent.diagnostic = lastFault || "";
  agent.endedAt = Date.now();
  // 记账失败不能把已经失败的结算报成成功：先记账，再告诉父级完成。
  usage.noteAgent(host.session, agent);
  host.emit("subagent", { toolId: host.toolId, ...agent, text: detail.slice(0, 600) });
  return { summary: "子智能体已返回", context: `子智能体的结果：\n${speech}`, speech, detail };
  } catch (error) {
    if (host.isAborted?.() || error?.name === "AbortError") {
      agent.state = "error";
      agent.summary = "已停止";
      agent.detail = "已停止";
      agent.diagnostic = "已停止";
      agent.endedAt = Date.now();
      host.emit("subagent", { toolId: host.toolId, ...agent, text: "已停止" });
      throw error;
    }
    const diagnostic = error instanceof Error ? error.message : "子智能体失败";
    agent.state = "error";
    agent.tokens = used;
    agent.promptTokens = usedPrompt;
    agent.summary = diagnostic.replace(/\s+/g, " ").slice(0, 240);
    agent.detail = diagnostic.slice(0, 4000);
    agent.diagnostic = diagnostic;
    agent.endedAt = Date.now();
    try {
      usage.noteAgent(host.session, agent);
    } catch {
      // 失败原因比记账更重要，记账失败不再盖住诊断
    }
    host.emit("subagent", { toolId: host.toolId, ...agent, text: diagnostic.slice(0, 600) });
    const wrapped = new Error(diagnostic);
    throw wrapped;
  }
}

async function runTurn(session, body, emit, isAborted, signal) {
  const mode = ["ask", "approve", "auto"].includes(body.mode) ? body.mode : "approve";
  const drive = normalizeDrive(body.drive, session.drive ?? config.drive);
  session.drive = drive;
  const attachmentIds = Array.isArray(body.attachments) ? body.attachments.map((item) => String(item)).slice(0, 16) : [];
  const attachmentList = attachmentIds
    .map((id) => fileIndex[id])
    .filter(Boolean)
    .map(attachmentMeta);
  let text = String(body.text ?? "").trim().slice(0, 8000);
  if (!text && !attachmentList.length) throw new Error("内容是空的");
  if (!text) text = `（发来 ${attachmentList.length} 个附件：${attachmentList.map((file) => file.name).join("、")}）`;

  const userMessage = { id: randomUUID(), role: "user", content: text, tools: [] };
  const mentionNote = expandMentions(text, session.workspace || config.workspace);
  if (mentionNote) userMessage.modelNote = mentionNote;
  if (attachmentList.length) userMessage.attachments = attachmentList;
  session.messages.push(userMessage);
  stamp(session, userMessage);
  noteGoal(session, text);
  if (session.title === "新会话") session.title = text.replace(/\s+/g, " ").slice(0, 22);
  session.updatedAt = Date.now();
  session.status = "running";
  session.lastWarning = null;

  const assistant = { id: randomUUID(), role: "assistant", content: "", thinking: "", tools: [] };
  session.messages.push(assistant);
  stamp(session, assistant);
  try {
    openTurn(DATA, session.id, assistant.id, session.workspace || config.workspace);
  } catch {
    // 上一轮快照清不掉也不拦住这一轮。留下的文件还在磁盘上。
  }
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
      ? await runModel(session, assistant, plan, emit, isAborted, signal, mode, sendToken, drive)
      : await runLocal(session, assistant, plan, emit, isAborted, signal, text, mode, sendToken);
    if (outcome === "aborted" || isAborted()) {
      assistant.content = stripDriveMarks(assistant.content, true);
      dropDriveSteps(plan);
      session.plan = plan;
      emit("plan", { steps: plan });
      noteWarning(session, "aborted", "任务已手动停止。");
      session.status = "idle";
      session.pendingTool = null;
      session.updatedAt = Date.now();
      emit("warning", session.lastWarning);
      // 中断的回合也烧了 token，先把这一轮已有的输出记进账本，否则会永久漏记。
      usage.record(session, userMessage.seq);
      saveSessions();
      return;
    }
    finish(session, plan, emit);
    usage.record(session, userMessage.seq);
    if (engineActive()) void bili.refreshSession(`arca-${session.id}`);
  } catch (error) {
    if (isAborted() || error?.name === "AbortError") {
      assistant.content = stripDriveMarks(assistant.content, true);
      dropDriveSteps(plan);
      session.plan = plan;
      emit("plan", { steps: plan });
      noteWarning(session, "aborted", "任务已中断。");
      session.status = "idle";
      session.pendingTool = null;
      session.updatedAt = Date.now();
      emit("warning", session.lastWarning);
      usage.record(session, userMessage.seq);
      saveSessions();
      return;
    }
    // 报错也要把已经产生的输出记进账本，别让 token 白烧。
    usage.record(session, userMessage.seq);
    throw error;
  }
}

function dropDriveSteps(plan) {
  for (let index = plan.length - 1; index >= 0; index -= 1) {
    const id = String(plan[index]?.id ?? "");
    if (id === "drive" || id.startsWith("drive-")) plan.splice(index, 1);
  }
}

function finish(session, plan, emit) {
  dropDriveSteps(plan);
  const reply = plan.find((step) => step.id === "reply");
  if (reply) reply.state = "done";
  session.plan = plan;
  syncGoalTasks(session, plan);
  // 没来得及在下一个步骤前喂进去的插话，转成排队消息，这一轮结束后接着处理。
  const leftover = steers.get(session.id);
  if (leftover?.length) {
    steers.delete(session.id);
    session.queue = Array.isArray(session.queue) ? session.queue : [];
    for (const item of leftover) {
      session.queue.push({
        id: randomUUID(),
        text: item.text,
        at: Date.now(),
        mode: "approve",
        drive: session.drive ?? "once",
        attachments: [],
      });
    }
  }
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
  if (!config.edits.review) {
    // 默认保留：这一轮就算中途把开关关了，也不留待决定的快照。
    try {
      keepEdits(DATA, session.id);
    } catch {
      // 快照清不掉不影响这一轮已经写完的文件。
    }
  }
  emit("done", { session: publicSession(session) });
  saveSessions();
  // 从 QQ 发起的回合，做完把结果回推到那个号上。
  if (session.qqUser) {
    const last = [...session.messages].reverse().find((message) => message.role === "assistant");
    const text = String(last?.content ?? "").trim();
    if (text) void sendQqNotice(config.qq, session.qqUser, text);
  }
}

// 排队的消息：这一轮自然结束后接着跑，用户不用守着输入框。
// 出错就停在原地，队列原样留着——自动往下跑只会把后面的消息也一起烧掉。
async function drainQueue(session) {
  // 没收走的插话先转成排队，别让它停在半路。
  const leftover = steers.get(session.id);
  if (leftover?.length) {
    steers.delete(session.id);
    const queueNow = Array.isArray(session.queue) ? session.queue : [];
    for (const item of leftover) {
      queueNow.unshift({
        id: randomUUID(),
        text: item.text,
        at: Date.now(),
        mode: "approve",
        drive: session.drive ?? "once",
        attachments: [],
      });
    }
    session.queue = queueNow;
  }
  const queue = Array.isArray(session.queue) ? session.queue : [];
  if (!queue.length || turns.has(session.id) || session.status === "running" || session.status === "attention") return;
  if (session.status === "error") return;
  const item = queue.shift();
  const guard = new AbortController();
  turns.set(session.id, guard);
  publish(session.id, "queued", { queue: publicQueue(session) });
  try {
    await runTurn(session, item, (event, data) => publish(session.id, event, data), () => guard.signal.aborted, guard.signal);
  } catch (error) {
    const info = classifyError(error);
    const text = info.message;
    const warning = noteWarning(session, info.kind, text, { detail: info.detail });
    session.status = "error";
    session.pendingTool = null;
    const last = session.messages[session.messages.length - 1];
    if (last?.role === "assistant" && !last.content) last.content = text;
    publish(session.id, "warning", warning);
    publish(session.id, "status", { status: "error" });
    publish(session.id, "error", { message: text, kind: info.kind });
    publish(session.id, "done", { session: publicSession(session) });
    saveSessions();
  } finally {
    if (turns.get(session.id) === guard) turns.delete(session.id);
    if (session.status !== "error") void drainQueue(session);
  }
}

function findSession(id) {
  return sessions.find((item) => item.id === decodeURIComponent(id));
}

// 每个 QQ 号一个自己的文件夹：<QQ 通道工作区>\<号>，这样多个号的文件不会混在一起。
function qqAccountWorkspace(userId) {
  const root = config.qq?.workspace || path.join(DATA, "qq");
  const account = String(userId ?? "").replace(/[^\d]/g, "") || "unknown";
  const dir = path.join(root, account);
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (error) {
    console.error("[qq] 建工作区失败", error);
  }
  return dir;
}

// QQ 发来一句话：找一个跟这个号绑定的会话，没有就新建，然后照常走一轮。
// 只有 owner 号能用的管理命令：改设置不用回电脑前，QQ 里一句话就行。
const QQ_ADMIN = {
  help: ["help", "帮助"],
  model: ["model", "模型"],
  drive: ["drive", "驱动"],
  engine: ["engine", "引擎"],
  approve: ["approve", "审批", "免审批"],
  allow: ["allow", "白名单"],
  role: ["role", "权限"],
  qq: ["qq"],
};

async function qqAdmin(userId, text) {
  const raw = String(text ?? "").trim();
  const hit = raw.match(/^[\/／]([^\s]+)\s*([\s\S]*)$/);
  if (!hit) return false;
  const alias = hit[1].toLowerCase();
  const rest = hit[2].trim();
  const cmd = Object.entries(QQ_ADMIN).find(([, names]) => names.includes(alias))?.[0] ?? "";
  const reply = (line) => sendPrivate(config.qq, userId, line).catch(() => {});
  const save = () => writeJson(CONFIG_PATH, config);
  const allowsOn = (value) => /^(on|1|开|打开|yes)$/i.test(String(value ?? "").trim());
  switch (cmd) {
    case "help":
      await reply(
        [
          "我是管理员命令（只有 owner 号能用）：",
          "/model [名字] — 看 / 换模型",
          "/drive [once|task|create|plan] — 看 / 换驱动",
          "/engine [on|off] — 看 / 切上下文引擎",
          "/approve [on|off] — 免审批开关",
          "/allow add|remove <号> — 白名单",
          "/role <号> owner|member — 号的权利",
          "/qq [on|off] — QQ 桥开关",
        ].join("\n"),
      );
      return true;
    case "model": {
      const choices = Array.isArray(config.modelChoices) ? config.modelChoices : [];
      const profiles = Object.keys(config.modelProfiles ?? {});
      const pool = choices.length ? choices : profiles;
      if (!rest) {
        await reply(`现在的模型：${config.model}\n可用：${pool.join("、") || "（还没配清单）"}`);
        return true;
      }
      const target = pool.find((name) => name.toLowerCase() === rest.toLowerCase());
      if (!target) {
        await reply(`没有这个模型：${rest}\n可用：${pool.join("、") || "（还没配清单）"}`);
        return true;
      }
      config.model = target;
      save();
      await reply(`模型换成 ${target} 了，下一轮生效。`);
      return true;
    }
    case "drive": {
      if (!rest) {
        await reply(`现在的驱动：${config.drive}\n可选：${DRIVE_VALUES.join(" / ")}`);
        return true;
      }
      const value = rest.toLowerCase();
      if (!DRIVE_VALUES.includes(value)) {
        await reply(`没有这个驱动：${rest}\n可选：${DRIVE_VALUES.join(" / ")}`);
        return true;
      }
      config.drive = value;
      const own = sessions.find((item) => item.qqUser === String(userId));
      if (own) own.drive = value;
      save();
      if (own) saveSessions();
      await reply(`驱动换成 ${value} 了。`);
      return true;
    }
    case "engine": {
      if (!rest) {
        await reply(`现在的引擎：${config.engine ?? "bili"}（bili = billion-context，local = 本地压缩）`);
        return true;
      }
      const local = /^(off|local|本地|关)$/i.test(rest);
      config.engine = local ? "local" : "bili";
      save();
      applyEngine();
      if (config.engine === "bili") await bili.ensure().catch(() => {});
      await reply(local ? "引擎切回本地压缩了。" : "引擎切到 billion-context 了。");
      return true;
    }
    case "approve": {
      if (!rest) {
        await reply(`免审批现在${config.qq?.autoApprove !== false ? "开着" : "关着"}。发 /approve on 或 /approve off 改。`);
        return true;
      }
      config.qq = normalizeQq({ ...config.qq, autoApprove: allowsOn(rest) });
      save();
      await reply(`免审批${config.qq.autoApprove ? "开着" : "关着"}了。`);
      return true;
    }
    case "allow": {
      const [, action, target] = rest.match(/^(add|remove|\+|删除|加|移除)?\s*([\d\s,，]*)$/i) ?? [];
      const ids = String(target ?? "").split(/[\s,，]+/).map((id) => id.replace(/[^\d]/g, "")).filter(Boolean);
      if (!ids.length) {
        await reply(`白名单：${(config.qq?.allow ?? []).join("、") || "（空）"}\n用法：/allow add 123456`);
        return true;
      }
      const list = new Set(config.qq?.allow ?? []);
      const removing = /^(remove|删除|-|移除)$/i.test(String(action ?? ""));
      for (const id of ids) {
        if (removing) list.delete(id);
        else list.add(id);
      }
      config.qq = normalizeQq({ ...config.qq, allow: [...list] });
      save();
      await reply(`白名单：${config.qq.allow.join("、") || "（空）"}`);
      return true;
    }
    case "role": {
      const [targetId, role] = rest.split(/\s+/).map((part) => part.trim());
      const id = String(targetId ?? "").replace(/[^\d]/g, "");
      const value = String(role ?? "").toLowerCase();
      if (!id || !["owner", "member"].includes(value)) {
        await reply(
          `现在：${(config.qq?.users ?? []).map((item) => `${item.id}=${item.role}`).join("、") || "（都是 member）"}\n用法：/role 123456 owner`,
        );
        return true;
      }
      const users = (config.qq?.users ?? []).filter((item) => item.id !== id);
      users.push({ id, role: value });
      config.qq = normalizeQq({ ...config.qq, users });
      save();
      // 已经存在的会话跟着换落点，不然改完权限还得等新会话才生效。
      const own = sessions.find((item) => item.qqUser === id);
      if (own) {
        own.qqRole = value;
        if (!own.workspaceCustom) own.workspace = qqAccountWorkspace(id);
        saveSessions();
      }
      await reply(`${id} 现在是 ${value} 了。`);
      return true;
    }
    case "qq": {
      if (!rest) {
        await reply(`QQ 桥现在${config.qq?.enabled ? "开着" : "关着"}。`);
        return true;
      }
      config.qq = normalizeQq({ ...config.qq, enabled: allowsOn(rest) });
      save();
      await reply(config.qq.enabled ? "QQ 桥打开了。" : "QQ 桥关掉了。");
      return true;
    }
    default:
      await reply("没认出来这条命令，发 /help 看看。");
      return true;
  }
}

// QQ 发来一句话：找一个跟这个号绑定的会话，没有就新建，然后照常走一轮。
async function qqTurn(userId, text) {
  const id = String(userId);
  const role = qqRole(config.qq, id);
  let session = sessions.find((item) => item.qqUser === id);
  if (!session) {
    // 每个号一个文件夹（QQ-Lite 自己的落点）；需要主目录时在界面上点「换文件夹」。
    session = {
      id: randomUUID(),
      title: `QQ · ${id}`,
      status: "idle",
      surface: "agent",
      workspace: qqAccountWorkspace(id),
      channel: "qq",
      qqRole: role,
      updatedAt: Date.now(),
      messages: [],
      plan: [],
      qqUser: id,
    };
    if (config.drive) session.drive = config.drive;
    sessions.unshift(session);
    saveSessions();
  }
  session.qqRole = role;
  const answer = String(text ?? "").trim();
  // 管理员命令：先拦下来，别当成问题喂给模型。
  if (/^[\/／]/.test(answer)) {
    if (role === "owner") {
      if (await qqAdmin(id, answer)) return;
    } else {
      await sendPrivate(config.qq, id, "这个号没有管理员权限。要改设置，让主人发 /help。").catch(() => {});
      return;
    }
  }
  // 「1 / 2」是回答等待中的审批，别把它当成新问题喂给模型。
  const waiting = session.pendingTool ? waiters.get(session.pendingTool) : null;
  if (waiting && /^(1|2|允许|同意|拒绝|不许|yes|no)$/i.test(answer)) {
    const approved = answer === "1" || /^(允许|同意|yes)$/i.test(answer);
    waiting(approved);
    await sendPrivate(config.qq, id, approved ? "好，继续。" : "好，停下。").catch(() => {});
    return;
  }
  if (session.status === "running" || turns.has(session.id)) {
    await sendPrivate(config.qq, id, "上一轮还在跑，等它收尾我再接这句。").catch(() => {});
    return;
  }
  // 从 QQ 来的回合没人盯着屏幕，按「批准」走；过程和结果都发到会话总线上，桌面同步可见。
  const emit = (event, data) => publish(session.id, event, data);
  // QQ 这条也要占住会话：桌面端同时发一句时，两个回合只能有一个成立。
  const guard = new AbortController();
  turns.set(session.id, guard);
  try {
    await runTurn(session, { text: answer, mode: "approve", drive: session.drive ?? config.drive }, emit, () => guard.signal.aborted, guard.signal);
  } finally {
    if (turns.get(session.id) === guard) turns.delete(session.id);
  }
}

// ---- 跨源访问白名单 ----
// 之前每个响应都硬写 `access-control-allow-origin: *`，浏览器里任意站点的脚本都能
// fetch(http://127.0.0.1:3871/sessions) 拿走全部会话。现在只回显白名单里的 Origin：
// 没有 Origin（curl、同源、桌面壳的部分请求）照常放行且不加这个头；白名单外的 Origin 直接 403。
const CORS_ALLOWED = new Set([
  "null", // Electron 里 file:// 页面发起的 fetch，Origin 就是字符串 "null"
  `http://localhost:${PORT}`,
  `http://127.0.0.1:${PORT}`,
  "http://localhost:5173", // vite dev
  "http://127.0.0.1:5173",
]);

function corsHeaders(res, extra = {}) {
  if (!res.corsOrigin) return extra;
  return { ...extra, "access-control-allow-origin": res.corsOrigin, vary: "Origin" };
}

// 每个窗口/标签页自己报一次心跳。新开的页面看到已有窗口时，不再接走对方正在用的会话。
const liveTabs = new Map();
function touchTab(id) {
  const key = String(id || "").trim().slice(0, 80);
  if (!/^[A-Za-z0-9_-]{8,80}$/.test(key)) return 0;
  const now = Date.now();
  liveTabs.set(key, now);
  for (const [tab, at] of liveTabs) {
    if (now - at > 20_000) liveTabs.delete(tab);
  }
  let peers = 0;
  for (const [tab, at] of liveTabs) {
    if (tab !== key && now - at < 20_000) peers += 1;
  }
  return peers;
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", `http://127.0.0.1:${PORT}`);
  // 桌面窗口直接从运行时加载界面，路径会是 /api/xxx；vite 代理过来时则是 /xxx。两种都认。
  if (url.pathname === "/api" || url.pathname.startsWith("/api/")) {
    url.pathname = url.pathname.slice(4) || "/";
  }

  const origin = req.headers.origin;
  const fromSandboxedFrame = origin === "null" && req.headers["sec-fetch-site"] === "cross-site";
  if (origin && (!CORS_ALLOWED.has(origin) || fromSandboxedFrame)) {
    res.writeHead(403, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ error: "跨源请求被拒绝：Origin 不在白名单里" }));
    return;
  }
  res.corsOrigin = origin || "";

  // 桌面壳退出前先打这个：落盘再退，避免 taskkill /F 截断正在写的 sessions.json。
  // 只认自定义头：浏览器跨源请求要先过预检，而 OPTIONS 的 allow-headers 里没有它。
  if (req.method === "POST" && url.pathname === "/shutdown") {
    if (req.headers["x-arca-shutdown"] !== "1") {
      res.writeHead(403, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify({ error: "forbidden" }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json; charset=utf-8" });
    res.end(JSON.stringify({ ok: true }));
    try {
      saveSessions();
    } catch {
      // 落盘失败也要退
    }
    setTimeout(() => process.exit(0), 50);
    return;
  }

  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders(res, {
      "access-control-allow-methods": "GET,POST,PUT,PATCH,DELETE,OPTIONS",
      "access-control-allow-headers": "content-type",
    }));
    res.end();
    return;
  }

  try {
    if (req.method === "POST" && url.pathname === "/complete") {
      const body = await readBody(req);
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 12_000);
      const stop = () => controller.abort();
      req.on("close", stop);
      try {
        const text = await completeInline(config, body, controller.signal);
        if (!res.writableEnded) sendJson(res, 200, { text });
      } catch {
        if (!res.writableEnded) sendJson(res, 200, { text: "" });
      } finally {
        clearTimeout(timer);
        req.off?.("close", stop);
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/memory") {
      const body = await readBody(req);
      const text = String(body.text ?? "").trim();
      if (!text) {
        sendJson(res, 400, { error: "没有要记下的内容。" });
        return;
      }
      const session = body.sessionId ? findSession(String(body.sessionId)) : null;
      const workspace = session?.workspace || config.workspace;
      try {
        appendMemory(workspace, text);
      } catch (error) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : "没有记下" });
        return;
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, {
        ok: true,
        busy: turns.size > 0,
        startedAt: Date.now() - Math.round(process.uptime() * 1000),
      });
      return;
    }

    if (req.method === "GET" && url.pathname === "/config") {
      sendJson(res, 200, publicConfig());
      return;
    }

    if (req.method === "GET" && url.pathname === "/engine") {
      const session = new URL(req.url, "http://127.0.0.1").searchParams.get("session");
      const stats = await bili.stats(session ? `arca-${session}` : "");
      // 会话刚建还没调过模型、或前端给的是列表短号时，退到最近会话，别让面板归零。
      const brief = biliSummary(stats) ?? biliSummary(await bili.stats(""));
      sendJson(res, 200, {
        ...publicEngineInfo(),
        // 前端上下文面板读的是 stats，历史上这个字段叫 bili；两个都给，免得旧壳子拿不到数。
        bili: brief,
        stats: brief,
        session: session ? `arca-${session}` : "",
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/engine") {
      const body = await readBody(req);
      config.engine = body.enabled === false ? "local" : "bili";
      writeJson(CONFIG_PATH, config);
      applyEngine();
      if (config.engine === "bili") await bili.ensure().catch(() => {});
      sendJson(res, 200, publicConfig());
      return;
    }

    // NapCat（OneBot 11）反向上报：在 QQ 里说一句就开一个回合，回「1 / 2」还能拍板。
    if (req.method === "POST" && url.pathname === "/qq/event") {
      const body = await readBody(req);
      if (!verifySecret(config.qq, req.headers.authorization ?? req.headers["x-arca-qq-secret"])) {
        sendJson(res, 403, { error: "校验串不对" });
        return;
      }
      const event = body && typeof body === "object" ? body : {};
      if (event.post_type !== "message") {
        sendJson(res, 200, { ok: true, ignored: event.post_type ?? "unknown" });
        return;
      }
      // 只接私聊。群里刷屏的每条消息都会走到这里（NapCat 会把所在群的消息全推过来），
      // 以前不分群聊/私聊，结果群里随口一句话也会被当成指令开一个回合。
      const messageType = event.message_type ?? "private";
      if (messageType !== "private") {
        sendJson(res, 200, { ok: true, ignored: "not-private" });
        return;
      }
      const userId = String(event.user_id ?? "");
      if (!config.qq.enabled) {
        sendJson(res, 200, { ok: true, ignored: "qq-disabled" });
        return;
      }
      if (!allowedUser(config.qq, userId)) {
        sendJson(res, 403, { error: "这个号不在白名单里" });
        return;
      }
      const text = eventText(event);
      if (!text) {
        sendJson(res, 200, { ok: true, ignored: "empty" });
        return;
      }
      // OneBot 那边等不了太久，先回执，真正干活放到后台。
      sendJson(res, 200, { ok: true });
      void qqTurn(userId, text).catch((error) => {
        const message = error instanceof Error ? error.message : String(error);
        void sendPrivate(config.qq, userId, `出错了：${message}`).catch(() => {});
      });
      return;
    }

    // 设置页点「发一条测试」：验证地址、token、白名单三件事是不是都通。
    if (req.method === "POST" && url.pathname === "/qq/test") {
      // 测试消息会真的发到 QQ 上：只认自定义头，挡掉浏览器里的跨源调用（和退出接口同一套做法）。
      if (req.headers["x-arca-qq-test"] !== "1") {
        sendJson(res, 403, { error: "forbidden" });
        return;
      }
      const body = await readBody(req);
      if (!config.qq.enabled) throw new Error("先把 QQ 打开再测。");
      const target = String(body.userId ?? config.qq.allow[0] ?? "").replace(/[^\d]/g, "");
      if (!target) throw new Error("先在白名单里填一个 QQ 号。");
      await sendPrivate(config.qq, target, "这是 RUN-LITE 的测试消息。收到了就说明地址、token 和白名单都通了。");
      sendJson(res, 200, { ok: true, userId: target });
      return;
    }

    // NapCat 本体：状态与起停。起停要提权，会弹 UAC，由用户在桌面上点确认。
    if (req.method === "GET" && url.pathname === "/napcat/status") {
      sendJson(res, 200, await napcatStatus(config.qq, config.napcat));
      return;
    }
    if (req.method === "POST" && url.pathname === "/napcat/start") {
      sendJson(res, 200, await startNapcat(config.qq, config.napcat));
      return;
    }
    if (req.method === "POST" && url.pathname === "/napcat/stop") {
      sendJson(res, 200, await stopNapcat(config.napcat));
      return;
    }
    if (req.method === "POST" && url.pathname === "/napcat/restart") {
      sendJson(res, 200, await restartNapcat(config.qq, config.napcat));
      return;
    }
    if (req.method === "POST" && url.pathname === "/napcat/open") {
      sendJson(res, 200, openWebui(config.napcat));
      return;
    }

    if (req.method === "PUT" && url.pathname === "/config") {
      const body = await readBody(req);
      const next = { ...config, skills: { ...config.skills }, modelChoices: [...(config.modelChoices ?? [])], providerModels: { ...(config.providerModels ?? {}) } };
      if (Array.isArray(body.workspaces)) {
        const list = [];
        for (const item of body.workspaces) {
          if (typeof item !== "string" || !item.trim()) continue;
          const resolved = path.resolve(item.trim());
          if (!fs.existsSync(resolved) || !fs.statSync(resolved).isDirectory()) {
            sendJson(res, 400, { error: `「${resolved}」不存在，或者不是一个文件夹。` });
            return;
          }
          if (!list.includes(resolved)) list.push(resolved);
        }
        if (!list.length) {
          sendJson(res, 400, { error: "至少要留一个文件夹。" });
          return;
        }
        next.workspaces = list;
        // 删掉或重排文件夹时不要把当前工作区硬改成列表第一个：
        // 当前工作区还在列表里就留着，不在了才退到第一个。
        if (!list.includes(next.workspace)) next.workspace = list[0];
      }
      if (typeof body.workspace === "string" && body.workspace.trim()) {
        const workspace = path.resolve(body.workspace.trim());
        if (!fs.existsSync(workspace) || !fs.statSync(workspace).isDirectory()) {
          sendJson(res, 400, { error: "工作区不存在，或不是一个文件夹。" });
          return;
        }
        next.workspace = workspace;
        if (!Array.isArray(body.workspaces)) {
          // 只切「当前文件夹」时保留其它已挂的根，并确保它自己在列表里。
          const kept = (Array.isArray(next.workspaces) ? next.workspaces : [])
            .filter((item) => typeof item === "string" && item.trim())
            .map((item) => path.resolve(item));
          if (!kept.includes(workspace)) kept.unshift(workspace);
          next.workspaces = kept;
        }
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
      if (body.engine === "bili" || body.engine === "local") next.engine = body.engine;
      if (FILE_OPEN_WAYS.includes(body.fileOpen)) next.fileOpen = body.fileOpen;
      if (body.theme === "light" || body.theme === "runlite") next.theme = body.theme;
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
        if (!Number.isFinite(value) || value < 256 || value > 384_000) {
          sendJson(res, 400, { error: "最大输出需要在 256 和 384000 之间，留空则用模型默认值。" });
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
      if (typeof body.drive === "string" && DRIVE_VALUES.includes(body.drive)) next.drive = body.drive;
      if (body.permissions && typeof body.permissions === "object") {
        next.permissions = normalizePermissions(body.permissions);
      }
      if (body.sandbox && typeof body.sandbox === "object") {
        next.sandbox = normalizeSandbox(body.sandbox);
      }
      if (body.edits && typeof body.edits === "object") {
        next.edits = { review: body.edits.review === true };
      }
      if (body.verify && typeof body.verify === "object") {
        const verify = normalizeVerify(body.verify);
        if (verify.mode === "command") {
          try {
            verify.command = assertCheckCommand(verify.command);
          } catch (error) {
            sendJson(res, 400, { error: error instanceof Error ? error.message : "验收命令不能用。" });
            return;
          }
        }
        next.verify = verify;
      }
      if (body.qq && typeof body.qq === "object") {
        // token / secret 没出现在这次提交里就沿用旧值，免得改个开关把密钥清空。
        const merged = { ...next.qq, ...body.qq };
        if (!("token" in body.qq)) merged.token = next.qq.token;
        if (!("secret" in body.qq)) merged.secret = next.qq.secret;
        next.qq = normalizeQq(merged);
        // QQ 通道要自己的落点：保存时就把目录建出来，省得第一次跑工具才发现没有。
        if (next.qq.workspace) {
          try {
            fs.mkdirSync(next.qq.workspace, { recursive: true });
          } catch (error) {
            console.error("[qq] 建工作区失败", error);
          }
        }
      }
      if (body.napcat && typeof body.napcat === "object") {
        // 安装目录、快速登录号、QQ 路径都可以从设置页改；缺省字段沿用旧值。
        next.napcat = normalizeNapcat({ ...next.napcat, ...body.napcat });
      }
      if (typeof body.defaultPreset === "string") {
        if (next.modePresets.some((preset) => preset.id === body.defaultPreset)) next.defaultPreset = body.defaultPreset;
        else {
          sendJson(res, 400, { error: "找不到这个预设。" });
          return;
        }
      }
      // 供应商：整表提交时保留条目里没带的旧密钥；只提交单个字段时落到当前供应商。
      let providers = { ...(config.providers ?? {}) };
      if (body.providers && typeof body.providers === "object" && !Array.isArray(body.providers)) {
        const previous = config.providers ?? {};
        const incoming = {};
        for (const [key, item] of Object.entries(body.providers)) {
          if (!item || typeof item !== "object") continue;
          const id = String(item.id ?? key).trim().slice(0, 40) || `custom-${Object.keys(incoming).length + 1}`;
          const baseUrl = String(item.baseUrl ?? previous[id]?.baseUrl ?? "").trim();
          if (!/^https?:\/\//i.test(baseUrl)) {
            sendJson(res, 400, { error: "供应商的接口地址需要以 http 或 https 开头。" });
            return;
          }
          incoming[id] = {
            id,
            name:
              String(item.name ?? previous[id]?.name ?? "").trim().slice(0, 40) ||
              PROVIDER_NAMES[providerKeyOf(baseUrl)] ||
              "供应商",
            baseUrl,
            model: String(item.model ?? previous[id]?.model ?? "").trim().slice(0, 120),
            choices: normalizeModelChoices(item.choices, item.model ?? previous[id]?.model),
            apiKey: typeof item.apiKey === "string" ? item.apiKey.trim() : previous[id]?.apiKey ?? "",
          };
          if (Object.keys(incoming).length >= 20) break;
        }
        if (!Object.keys(incoming).length) {
          sendJson(res, 400, { error: "至少要留一个供应商。" });
          return;
        }
        providers = incoming;
      } else {
        const targetId =
          (typeof body.activeProvider === "string" && providers[body.activeProvider] ? body.activeProvider : "") ||
          config.activeProvider;
        const active = providers[targetId];
        if (active) {
          const patched = { ...active };
          if (typeof body.baseUrl === "string" && body.baseUrl.trim()) patched.baseUrl = body.baseUrl.trim();
          if (typeof body.model === "string" && body.model.trim()) patched.model = body.model.trim();
          if (typeof body.apiKey === "string") patched.apiKey = body.apiKey.trim();
          if (Array.isArray(body.modelChoices)) patched.choices = normalizeModelChoices(body.modelChoices, patched.model);
          providers[active.id] = patched;
        }
      }
      const activeProvider =
        (typeof body.activeProvider === "string" && providers[body.activeProvider] ? body.activeProvider : "") ||
        (providers[config.activeProvider] ? config.activeProvider : Object.keys(providers)[0]);
      applyActiveProvider(next, providers, activeProvider);
      // 换模型（或刚调过档位）时，把该模型的调优值物化到全局字段，请求和界面都按新模型生效。
      const switchedModel = next.model !== config.model;
      if ((switchedModel || body.modelProfiles !== undefined) && next.modelProfiles?.[next.model]) {
        applyModelProfile(next, next.modelProfiles[next.model]);
      }
      Object.assign(config, next);
      writeJson(CONFIG_PATH, config);
      applyEngine();
      sendJson(res, 200, publicConfig());
      return;
    }


    if (req.method === "POST" && url.pathname === "/models") {
      const body = await readBody(req);
      const stored = typeof body.providerId === "string" ? config.providers[body.providerId] : null;
      const trial = {
        ...config,
        baseUrl:
          typeof body.baseUrl === "string" && body.baseUrl.trim()
            ? body.baseUrl.trim()
            : stored?.baseUrl || config.baseUrl,
      };
      if (typeof body.apiKey === "string" && body.apiKey.trim()) trial.apiKey = body.apiKey.trim();
      else if (stored?.apiKey) trial.apiKey = stored.apiKey;
      if (!trial.apiKey) {
        sendJson(res, 400, { error: "先填写密钥。" });
        return;
      }
      try {
        const models = await fetchModels(trial);
        sendJson(res, 200, { models });
      } catch (error) {
        const message = error instanceof Error ? error.message : "拉取失败";
        // 密钥还在时，清单失败不能表现成「账号不可用 / 去填 API key」。
        const loggedIn = Boolean(trial.apiKey);
        sendJson(res, 400, {
          error: loggedIn ? `模型清单没拉下来（${message}）。密钥还在，不必重新填写。` : message,
        });
      }
      return;
    }

    if (req.method === "POST" && url.pathname === "/config/test") {
      const body = await readBody(req);
      const stored = typeof body.providerId === "string" ? config.providers[body.providerId] : null;
      const trial = {
        ...config,
        baseUrl:
          typeof body.baseUrl === "string" && body.baseUrl.trim()
            ? body.baseUrl.trim()
            : stored?.baseUrl || config.baseUrl,
        model:
          typeof body.model === "string" && body.model.trim() ? body.model.trim() : stored?.model || config.model,
        thinking: typeof body.thinking === "boolean" ? body.thinking : config.thinking,
        contextLimit: body.contextLimit === null || body.contextLimit === "" ? null : validWindow(body.contextLimit) ?? config.contextLimit,
      };
      if (typeof body.apiKey === "string" && body.apiKey.trim()) trial.apiKey = body.apiKey.trim();
      else if (stored?.apiKey) trial.apiKey = stored.apiKey;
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

    if (req.method === "POST" && url.pathname === "/files") {
      const name = url.searchParams.get("name") || "file";
      try {
        const buffer = await readRaw(req);
        if (!buffer.length) {
          sendJson(res, 400, { error: "这个文件是空的。" });
          return;
        }
        const entry = saveAttachment(name, req.headers["content-type"], buffer);
        sendJson(res, 201, attachmentMeta(entry));
      } catch (error) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : "文件没有存下来。" });
      }
      return;
    }

    const attachmentRoute = url.pathname.match(/^\/files\/([A-Za-z0-9-]{6,64})$/);
    if (attachmentRoute && req.method === "GET") {
      sendAttachment(res, fileIndex[attachmentRoute[1]], url.searchParams.get("download") === "1");
      return;
    }

    if (req.method === "GET" && url.pathname === "/files") {
      try {
        const { base, rel } = resolveRequestPath(url.searchParams.get("path") ?? "", url.searchParams.get("ws"));
        sendJson(res, 200, listTree({ ...config, workspace: base }, rel));
      } catch (error) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : "读不了这个文件夹。" });
      }
      return;
    }

    if (req.method === "GET" && url.pathname === "/raw") {
      let target;
      try {
        const { base, rel } = resolveRequestPath(url.searchParams.get("path") || "", url.searchParams.get("ws"));
        target = resolveInside(base, rel).full;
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
        res.writeHead(206, corsHeaders(res, {
          ...headers,
          "content-range": `bytes ${start}-${end}/${stat.size}`,
          "content-length": String(end - start + 1),
        }));
        fs.createReadStream(target, { start, end }).pipe(res);
        return;
      }
      res.writeHead(200, corsHeaders(res, { ...headers, "content-length": String(stat.size) }));
      fs.createReadStream(target).pipe(res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/openers") {
      // 「打开方式」下拉里列出这台机器上真装了的程序，前端不用自己猜
      let probe = "";
      try {
        const { base, rel } = resolveRequestPath(url.searchParams.get("path") || "", url.searchParams.get("ws") || undefined);
        probe = resolveInside(base, rel).full;
      } catch (error) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : "路径不对。" });
        return;
      }
      sendJson(res, 200, { apps: listOpeners(probe).map(({ id, name }) => ({ id, name })) });
      return;
    }

    if (req.method === "POST" && url.pathname === "/open") {
      const body = await readBody(req);
      const href = typeof body.href === "string" && /^https?:\/\//i.test(body.href) ? body.href : "";
      let target = "";
      if (!href) {
        try {
          const { base, rel } = resolveRequestPath(body.path || "", body.ws);
          target = resolveInside(base, rel).full;
        } catch (error) {
          sendJson(res, 400, { error: error instanceof Error ? error.message : "路径不对。" });
          return;
        }
      }
      if (href) {
        // 不能交给 cmd start：URL 里的 & | 会被 cmd 当成命令分隔符，等于本机任意命令执行。
        // 先按 URL 规范解析（非法 host 之类直接拒），再交给系统协议处理器。
        let safeHref = "";
        try {
          safeHref = new URL(href).href;
        } catch {
          safeHref = "";
        }
        if (!safeHref) {
          sendJson(res, 400, { error: "链接不对。" });
          return;
        }
        if (process.platform === "win32") {
          launchDetached("rundll32.exe", ["url.dll,FileProtocolHandler", safeHref], { hideConsole: true });
        } else {
          launchDetached(process.platform === "darwin" ? "open" : "xdg-open", [href]);
        }
        sendJson(res, 200, { ok: true });
        return;
      }
      if (!fs.existsSync(target)) {
        sendJson(res, 400, { error: "这个文件不在。" });
        return;
      }
      if (body.mode === "explorer") {
        revealInExplorer(target);
        sendJson(res, 200, { ok: true, mode: "explorer" });
        return;
      }
      if (typeof body.app === "string" && body.app) {
        try {
          const opener = openWith(target, body.app);
          sendJson(res, 200, { ok: true, app: opener.id });
        } catch (error) {
          sendJson(res, 400, { error: error instanceof Error ? error.message : "没有打开成功。" });
        }
        return;
      }
      if (process.platform === "win32") {
        // 文件名里可能带 & | 之类字符，同样不能交给 cmd 解析。
        launchDetached("rundll32.exe", ["url.dll,FileProtocolHandler", target], { hideConsole: true });
      } else {
        launchDetached(process.platform === "darwin" ? "open" : "xdg-open", [target]);
      }
      sendJson(res, 200, { ok: true });
      return;
    }

    if (req.method === "GET" && url.pathname === "/files/find") {
      const query = (url.searchParams.get("q") ?? "").trim().toLowerCase();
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
      const includeDirs = url.searchParams.get("dirs") === "1";
      const files = [];
      for (const base of rootList()) {
        let root;
        try {
          root = resolveInside(base, "").full;
        } catch {
          continue;
        }
        walkRoot(root);
      }
      function walkRoot(root) {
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
          const rel = path.relative(root, full).replace(/\\/g, "/");
          const matched = entry.name.toLowerCase().includes(query) || rel.toLowerCase().includes(query);
          if (entry.isDirectory()) {
            if (includeDirs && matched && !skip.has(entry.name)) {
              files.push({ path: full.replace(/\\/g, "/"), rel, name: entry.name, size: 0, kind: "dir" });
            }
            if (!skip.has(entry.name)) walk(full, depth + 1);
          } else if (entry.isFile() && matched) {
            // Dirent 不带 size，要 stat 一次；失败就按 0 算，别让一个坏条目打断整个搜索。
            let size = 0;
            try {
              size = fs.statSync(full).size;
            } catch {
              size = 0;
            }
            files.push({ path: full.replace(/\\/g, "/"), rel, name: entry.name, size, kind: "file" });
          }
          if (files.length >= 60) return;
        }
      };
      walk(root, 0);
      }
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
        const { base, rel } = resolveRequestPath(asked, url.searchParams.get("ws"));
        const located = resolveInside(base, rel);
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
          mtimeMs: stat.mtimeMs,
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
      // 编辑器打开时的 mtime。给了就说明「我知道自己改的是哪一版」，磁盘上已经变了就拒绝，
      // 免得把别人（或另一个窗口、模型自己）刚写进去的内容悄悄盖掉。
      const baseMtime = typeof body?.baseMtime === "number" ? body.baseMtime : null;
      try {
        const { base, rel } = resolveRequestPath(asked, body?.ws);
        const located = resolveInside(base, rel);
        if (baseMtime !== null) {
          let stat = null;
          try {
            stat = fs.statSync(located.full);
          } catch {
            stat = null;
          }
          if (!stat || !stat.isFile()) {
            sendJson(res, 409, { error: "这个文件已经不在了，可能被删掉或改名了。", gone: true });
            return;
          }
          if (Math.abs(stat.mtimeMs - baseMtime) > 1) {
            sendJson(res, 409, { error: "文件在你编辑期间被改过。", mtimeMs: stat.mtimeMs });
            return;
          }
        }
        writeDurable(located.full, text);
        sendJson(res, 200, {
          ok: true,
          path: located.rel.replace(/\\/g, "/"),
          size: Buffer.byteLength(text, "utf8"),
          mtimeMs: fs.statSync(located.full).mtimeMs,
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

    if (req.method === "GET" && url.pathname === "/skills") {
      const workspace = rootAt(url.searchParams.get("ws"));
      const { root, skills } = listSkills(workspace);
      sendJson(res, 200, {
        workspace,
        root,
        skills: skills.map(({ name, description, rel }) => ({ name, description, path: rel })),
      });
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
          filter: (file) => !/(^|[\\/])(node_modules|\.git)([\\/]|$)/.test(file) && !/\.tmp$/.test(file),
        });
        // 装完一律先禁用：入口 import 时就执行插件顶层代码，
        // 不能在用户看清权限、明确点开之前就跑起来。
        const installed = JSON.parse(fs.readFileSync(path.join(destination, "plugin.json"), "utf8"));
        installed.enabled = false;
        writeJson(path.join(destination, "plugin.json"), installed);
        await refreshPlugins();
        sendJson(res, 200, {
          root: PLUGIN_ROOT,
          plugins: publicPlugins(pluginState.plugins),
          note: "已安装，但还没启用。确认权限后再打开。",
        });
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
        // 启用等于允许它立刻执行入口代码：必须带 confirm，免得一个开关点下去就开始跑。
        if (body?.enabled === true && body?.confirm !== true) {
          sendJson(res, 400, { error: "启用插件会立即执行它的入口代码。确认清楚它的权限后，带上 confirm: true 再启用。" });
          return;
        }
        manifest.enabled = Boolean(body?.enabled);
        manifest.enabledAt = body?.enabled ? Date.now() : 0;
        writeJson(manifestPath, manifest);
        await refreshPlugins();
        sendJson(res, 200, { root: PLUGIN_ROOT, plugins: publicPlugins(pluginState.plugins) });
      } catch (error) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : "改不了这个插件。" });
      }
      return;
    }

    if (req.method === "GET" && url.pathname === "/mcp") {
      sendJson(res, 200, { path: mcpHub.file, servers: mcpHub.listPublic() });
      return;
    }

    if (req.method === "POST" && url.pathname === "/mcp") {
      const body = await readBody(req);
      try {
        const servers = await mcpHub.add(body ?? {}, config.workspace);
        syncTools();
        sendJson(res, 200, { path: mcpHub.file, servers });
      } catch (error) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : "加不上这个服务器。" });
      }
      return;
    }

    const mcpReload = url.pathname.match(/^\/mcp\/([^/]+)\/reload$/);
    if (req.method === "POST" && mcpReload) {
      const id = decodeURIComponent(mcpReload[1]);
      if (!validMcpId(id)) {
        sendJson(res, 400, { error: "服务器 id 不合法。" });
        return;
      }
      try {
        const servers = await mcpHub.update(id, {}, config.workspace);
        syncTools();
        sendJson(res, 200, { path: mcpHub.file, servers });
      } catch (error) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : "重连失败。" });
      }
      return;
    }

    const mcpOne = url.pathname.match(/^\/mcp\/([^/]+)$/);
    if (mcpOne && (req.method === "PATCH" || req.method === "DELETE")) {
      const id = decodeURIComponent(mcpOne[1]);
      if (!validMcpId(id)) {
        sendJson(res, 400, { error: "服务器 id 不合法。" });
        return;
      }
      try {
        const servers =
          req.method === "DELETE"
            ? await mcpHub.remove(id)
            : await mcpHub.update(id, await readBody(req), config.workspace);
        syncTools();
        sendJson(res, 200, { path: mcpHub.file, servers });
      } catch (error) {
        sendJson(res, 404, { error: error instanceof Error ? error.message : "改不了这个服务器。" });
      }
      return;
    }

    if (req.method === "GET" && url.pathname === "/usage") {
      sendJson(res, 200, usage.snapshot(sessions.map((session) => session.id)));
      return;
    }

    if (req.method === "POST" && url.pathname === "/tabs") {
      const body = await readBody(req);
      const peers = touchTab(body.id);
      sendJson(res, 200, { peers });
      return;
    }

    if (req.method === "GET" && url.pathname === "/sessions") {
      refreshWorkspaceFaces();
      // 面板一打开就该看到引擎口径：引擎在跑但还没回报过数字时，先同步拉一次整份 stats。
      // 否则首帧显示本地估算（长会话按字符估能到 100%），过一两秒才跳回来。
      if (engineActive() && sessions.some((item) => item.context && item.context.source !== "engine" && item.context.pressure >= 0.5)) {
        await bili.stats("").catch(() => null);
        for (const item of sessions) if (item.context) applyEngineView(item, item.context);
      }
      const listed = [...sessions].sort((a, b) => b.updatedAt - a.updatedAt).map(publicSession);
      sendJson(res, 200, listed);
      return;
    }

    if (req.method === "POST" && url.pathname === "/sessions") {
      const body = await readBody(req);
      let workspace;
      try {
        workspace = normalizeWorkspace(body.workspace, config.workspace);
      } catch (error) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : "工作区不对" });
        return;
      }
      registerWorkspace(workspace);
      const session = {
        id: randomUUID(),
        title:
          typeof body.title === "string" && body.title.trim()
            ? body.title.trim().slice(0, 40)
            : "新会话",
        status: "idle",
        surface: body.surface === "editor" ? "editor" : "agent",
        workspace,
        workspaceId: directoryIdentity(workspace),
        updatedAt: Date.now(),
        messages: [],
        plan: [],
      };
      sessions.push(session);
      saveSessions();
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
        saveSessions();
        sendJson(res, 200, { ok: true });
        return;
      }
      const body = await readBody(req);
      const title = String(body.title ?? "").trim().replace(/\s+/g, " ").slice(0, 40);
      if (body.surface === "agent" || body.surface === "editor") {
        session.surface = body.surface;
      }
      if (title) session.title = title;
      if (body.workspace !== undefined) {
        // 换文件夹：只许换成真实存在的绝对目录，并把它记进「已打开文件夹」。
        try {
          const workspace = normalizeWorkspace(body.workspace, config.workspace);
          registerWorkspace(workspace);
          session.workspace = workspace;
          session.workspaceId = directoryIdentity(workspace);
          // 记一笔「用户亲手选的」：QQ 会话在启动时默认会回到自己的号目录，
          // 只有明确改过落点的才保留，不然重启一次又弹回去。
          const channelDefault = session.channel === "qq" && session.qqUser ? qqAccountWorkspace(session.qqUser) : "";
          session.workspaceCustom = channelDefault ? !samePath(workspace, channelDefault) : true;
        } catch (error) {
          sendJson(res, 400, { error: error instanceof Error ? error.message : "工作区不对" });
          return;
        }
      }
      if (!title && !body.surface && body.workspace === undefined) {
        sendJson(res, 400, { error: "没有要改的内容" });
        return;
      }
      session.updatedAt = Date.now();
      saveSessions();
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
      saveSessions();
      sendJson(res, 200, publicSession(session));
      return;
    }

    const watchRoute = url.pathname.match(/^\/sessions\/([^/]+)\/watch$/);
    if (watchRoute && (req.method === "POST" || req.method === "DELETE")) {
      const session = findSession(watchRoute[1]);
      if (!session) {
        sendJson(res, 404, { error: "找不到会话" });
        return;
      }
      try {
        if (req.method === "DELETE") {
          watchHub.revoke(session.id);
          sendJson(res, 200, { ok: true });
          return;
        }
        sendJson(res, 200, await watchHub.share(session.id));
      } catch (error) {
        sendJson(res, 400, { error: error instanceof Error ? error.message : "旁观链接没有生成。" });
      }
      return;
    }

    const compactRoute = url.pathname.match(/^\/sessions\/([^/]+)\/compact$/);
    if (req.method === "POST" && compactRoute) {
      const session = findSession(compactRoute[1]);
      if (!session) {
        sendJson(res, 404, { error: "找不到会话" });
        return;
      }
      if (session.status === "running" || session.status === "attention") {
        sendJson(res, 409, { error: "这个会话还在进行，等它停下来再压缩。" });
        return;
      }
      const profile = providerProfile(config);
      const compacted = autoCompact(session, { force: true, limit: profile.contextLimit, keepRecent: 4 });
      session.updatedAt = Date.now();
      session.context = applyEngineView(
        session,
        projectMessages(session, systemPrompt(session.workspace || config.workspace), {
          nudge: false,
          limit: profile.contextLimit,
        }).view,
      );
      saveSessions();
      sendJson(res, 200, {
        compacted: compacted ? { id: compacted.id, start: compacted.start, end: compacted.end } : null,
        session: publicSession(session),
      });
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
      session.context = applyEngineView(
        session,
        projectMessages(session, systemPrompt(session.workspace || config.workspace), {
          nudge: false,
          limit: providerProfile(config).contextLimit,
        }).view,
      );
      saveSessions();
      sendJson(res, 200, publicSession(session));
      return;
    }

    // 对话交接：导出一份 Markdown，或直接开一个带着这份文档的新会话（对齐 bili export）。
    const handoffRoute = url.pathname.match(/^\/sessions\/([^/]+)\/handoff$/);
    if (handoffRoute && (req.method === "GET" || req.method === "POST")) {
      const session = findSession(handoffRoute[1]);
      if (!session) {
        sendJson(res, 404, { error: "找不到会话" });
        return;
      }
      const profile = providerProfile(config);
      let full = false;
      if (req.method === "POST") {
        const body = await readBody(req);
        full = Boolean(body?.full);
      } else {
        full = url.searchParams.get("full") === "1" || url.searchParams.get("full") === "true";
      }
      const document = exportHandoff(session, {
        full,
        limit: profile.contextLimit,
        meta: {
          title: session.title,
          model: config.model,
          provider: profile.label,
          workspace: session.workspace ?? config.workspace,
        },
      });
      if (req.method === "GET") {
        sendJson(res, 200, document);
        return;
      }
      const handoff = document.markdown.slice(0, 60_000);
      const next = {
        id: randomUUID(),
        title: `接手：${String(session.title || "会话").replace(/\s+/g, " ").slice(0, 34)}`,
        status: "idle",
        surface: session.surface === "editor" ? "editor" : "agent",
        workspace: session.workspace ?? config.workspace,
        updatedAt: Date.now(),
        messages: [
          {
            id: randomUUID(),
            role: "user",
            content: `以下是上一个会话的交接文档。先把它读完，再按里面的「目标与进度」接着做。\n\n---\n\n${handoff}`,
            tools: [],
          },
        ],
        plan: [],
        handedFrom: { id: session.id, title: session.title, at: Date.now() },
      };
      ensureSurface(next);
      stamp(next, next.messages[0]);
      next.context = projectMessages(next, systemPrompt(next.workspace || config.workspace), { nudge: false, limit: profile.contextLimit }).view;
      sessions.push(next);
      saveSessions();
      sendJson(res, 201, {
        session: publicSession(next),
        filename: document.filename,
        chars: document.chars,
        stats: document.stats,
      });
      return;
    }

    const decide = url.pathname.match(/^\/sessions\/([^/]+)\/decide$/);
    if (req.method === "POST" && decide) {
      const body = await readBody(req);
      const resolve = waiters.get(body.toolId);
      const pending = pendingArgs.get(body.toolId);
      // toolId 是 UUID，但还是要认会话：别的会话不能替这边拍板。
      if (!resolve || !pending || pending.sessionId !== decide[1]) {
        sendJson(res, 409, { error: "没有等待批准的步骤" });
        return;
      }
      let rule = null;
      if (body.remember && body.approved) {
        const meta = pending;
        if (meta) {
          config.permissions = rememberPermission(config.permissions, meta.toolId, meta.args);
          writeJson(CONFIG_PATH, config);
          rule = config.permissions.always[config.permissions.always.length - 1] ?? null;
        }
      }
      resolve(Boolean(body.approved));
      sendJson(res, 200, { ok: true, rule });
      return;
    }

    const reviewRoute = url.pathname.match(/^\/sessions\/([^/]+)\/review$/);
    if (req.method === "POST" && reviewRoute) {
      const session = findSession(reviewRoute[1]);
      if (!session) {
        sendJson(res, 404, { error: "找不到会话" });
        return;
      }
      if (session.status === "running" || session.status === "attention") {
        sendJson(res, 409, { error: "这一轮还在跑，先停下来再决定留不留。" });
        return;
      }
      const body = await readBody(req);
      const paths = Array.isArray(body.paths) ? body.paths.map((item) => String(item)) : [];
      const result = body.action === "discard" ? discardEdits(DATA, session.id, paths) : keepEdits(DATA, session.id);
      sendJson(res, 200, { session: publicSession(session), ...result });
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
      // 提问 id 同样是 UUID，同样按会话校验：别的会话不能替这边回答。
      if (!entry || typeof entry.settle !== "function" || entry.sessionId !== answerRoute[1]) {
        sendJson(res, 409, { error: "没有在等回答的问题" });
        return;
      }
      entry.settle(String(body.answer ?? ""));
      sendJson(res, 200, { ok: true });
      return;
    }

    // 会话长连接：进会话就挂上，QQ 回合、别的窗口的回合都会推过来。
    const liveStream = url.pathname.match(/^\/sessions\/([^/]+)\/stream$/);
    if (req.method === "GET" && liveStream) {
      const session = findSession(liveStream[1]);
      if (!session) {
        sendJson(res, 404, { error: "找不到会话" });
        return;
      }
      res.writeHead(200, corsHeaders(res, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      }));
      res.write(`event: hello\ndata: ${JSON.stringify({ session: publicSession(session) })}\n\n`);
      const unwatch = subscribe(session.id, (event, data) => {
        if (res.writableEnded) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      });
      // 心跳：长连接空太久会被中间层掐掉，桌面会以为会话死了。
      const beat = setInterval(() => {
        if (!res.writableEnded) res.write(": ping\n\n");
      }, 15000);
      const close = () => {
        clearInterval(beat);
        unwatch();
      };
      res.on("close", close);
      res.on("error", close);
      return;
    }

    const stop = url.pathname.match(/^\/sessions\/([^/]+)\/stop$/);
    if (req.method === "POST" && stop) {
      const session = findSession(stop[1]);
      if (!session) {
        sendJson(res, 404, { error: "找不到会话" });
        return;
      }
      sendJson(res, 200, { ok: true, stopped: stopTurn(session.id) });
      return;
    }

    const queueRoute = url.pathname.match(/^\/sessions\/([^/]+)\/queue(?:\/([^/]+))?$/);
    if (queueRoute) {
      const session = findSession(queueRoute[1]);
      if (!session) {
        sendJson(res, 404, { error: "找不到会话" });
        return;
      }
      if (req.method !== "DELETE") {
        sendJson(res, 405, { error: "只支持 DELETE" });
        return;
      }
      const drop = queueRoute[2] ? decodeURIComponent(queueRoute[2]) : "";
      const before = Array.isArray(session.queue) ? session.queue.length : 0;
      session.queue = (Array.isArray(session.queue) ? session.queue : []).filter((item) => !drop || item.id !== drop);
      session.updatedAt = Date.now();
      publish(session.id, "queued", { queue: publicQueue(session) });
      saveSessions();
      sendJson(res, 200, { removed: before - session.queue.length, queue: publicQueue(session) });
      return;
    }

    const message = url.pathname.match(/^\/sessions\/([^/]+)\/messages$/);
    if (req.method === "POST" && message) {
      const session = findSession(message[1]);
      if (!session) {
        sendJson(res, 404, { error: "找不到会话" });
        return;
      }
      // 占位必须发生在 readBody 的 await 之前：两发几乎同时到达时会一起通过状态检查，
      // 各自跑一个回合，后到的 turns.set 把先到的覆盖掉，前一个回合就再也停不下来。
      // 回合进行中不再一律 409：插话直接喂给正在跑的模型，排队等这一轮结束再跑。
      if (session.status === "running" || session.status === "attention" || turns.has(session.id)) {
        const body = await readBody(req);
        const text = String(body.text ?? "").trim().slice(0, 8000);
        if (!text) {
          sendJson(res, 400, { error: "内容是空的" });
          return;
        }
        if (session.qqUser) {
          void sendPrivate(config.qq, session.qqUser, `【桌面】\n${text.slice(0, 900)}`).catch(() => {});
        }
        if (body.interject) {
          const message = { id: randomUUID(), role: "user", content: text, tools: [] };
          session.messages.push(message);
          stamp(session, message);
          message.steer = true;
          session.updatedAt = Date.now();
          const pending = steers.get(session.id) ?? [];
          if (pending.length < 8) pending.push({ text });
          steers.set(session.id, pending);
          publish(session.id, "steer", { message: publicMessage(message) });
          saveSessionsSoon();
          sendJson(res, 202, { steered: true, message: publicMessage(message) });
          return;
        }
        session.queue = Array.isArray(session.queue) ? session.queue : [];
        if (session.queue.length >= QUEUE_LIMIT) {
          sendJson(res, 409, { error: `排队已经 ${QUEUE_LIMIT} 条了，等这一轮跑完再说。` });
          return;
        }
        const item = {
          id: randomUUID(),
          text,
          at: Date.now(),
          mode: ["ask", "approve", "auto"].includes(body.mode) ? body.mode : "approve",
          drive: normalizeDrive(body.drive, session.drive ?? config.drive),
          attachments: Array.isArray(body.attachments) ? body.attachments.map((x) => String(x)).slice(0, 16) : [],
        };
        session.queue.push(item);
        session.updatedAt = Date.now();
        publish(session.id, "queued", { queue: publicQueue(session) });
        saveSessionsSoon();
        sendJson(res, 202, { queued: publicQueue(session).find((entry) => entry.id === item.id), queue: publicQueue(session) });
        return;
      }
      const guard = new AbortController();
      turns.set(session.id, guard);
      let released = false;
      const release = () => {
        if (released) return;
        released = true;
        if (turns.get(session.id) === guard) turns.delete(session.id);
      };
      let body;
      try {
        body = await readBody(req);
      } catch (error) {
        release();
        throw error;
      }
      // 桌面在 QQ 会话里说的话也推到那个号上：两端看的是同一份对话。
      if (session.qqUser && String(body.text ?? "").trim()) {
        void sendPrivate(config.qq, session.qqUser, `【桌面】\n${String(body.text).trim().slice(0, 900)}`).catch(() => {});
      }
      res.writeHead(200, corsHeaders(res, {
        "content-type": "text/event-stream; charset=utf-8",
        "cache-control": "no-cache, no-transform",
        connection: "keep-alive",
        "x-accel-buffering": "no",
      }));
      let detached = false;
      const signal = guard;
      res.on("close", () => {
        detached = true;
      });
      // 统一走会话总线：这条响应只是订阅者之一，别的窗口和 QQ 通道看到的是同一串事件。
      // 人关掉这条连接，回合继续。停止走 /sessions/:id/stop。
      const unwatch = subscribe(session.id, (event, data) => {
        if (detached || res.writableEnded) return;
        res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
      });
      // 心跳：模型想得久、工具跑得久时这里也会空着，别让中间层把连接掐了。
      const beat = setInterval(() => {
        if (!detached && !res.writableEnded) res.write(": ping\n\n");
      }, 15000);
      const emit = (event, data) => publish(session.id, event, data);
      try {
        await runTurn(session, body, emit, () => signal.signal.aborted, signal.signal);
      } catch (error) {
        const info = classifyError(error);
        const text = info.message;
        const warning = noteWarning(session, info.kind, text, { detail: info.detail });
        session.status = "error";
        session.pendingTool = null;
        const last = session.messages[session.messages.length - 1];
        if (last?.role === "assistant" && !last.content) last.content = text;
        emit("warning", warning);
        emit("status", { status: "error" });
        emit("error", { message: text, kind: info.kind });
        emit("done", { session: publicSession(session) });
        saveSessions();
      } finally {
        clearInterval(beat);
        release();
        unwatch();
        if (!res.writableEnded) res.end();
        // 排队里的下一条：这一轮刚停（正常收尾或出错），接着往下跑。
        void drainQueue(session);
      }
      return;
    }

    if (serveStatic(res, url.pathname, req.method)) return;

    sendJson(res, 404, { error: "没有这个接口" });
  } catch (error) {
    if (error instanceof Error) console.error(`[request] ${error.stack || error.message}`);
    if (res.headersSent) {
      res.end();
      return;
    }
    sendJson(res, 400, { error: error instanceof Error ? error.message : "请求无法处理" });
  }
});

// 先等引擎就绪再对外服务：否则应用首帧拿到的还是本地估算（长会话按字符估直接 100%），
// 一两秒后才跳成引擎口径。引擎起不来最多等 5 秒，不能把整个 runtime 拖死。
async function bootstrap() {
  if (engineWanted()) {
    await Promise.race([
      bili
        .ensure()
        .then(() => warmEngineStats())
        .catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 5000)),
    ]);
  }
  server.listen(PORT, "127.0.0.1", () => {
    console.log(`runtime http://127.0.0.1:${PORT}`);
  });
}
void bootstrap();
server.on("error", (error) => {
  if (error?.code === "EADDRINUSE") {
    console.error(`端口 ${PORT} 已被占用，运行时退出。`);
  } else {
    console.error("[server] 启动失败：", error?.stack || error);
  }
  process.exit(1);
});
