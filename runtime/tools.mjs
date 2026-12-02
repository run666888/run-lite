import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { checkCommand, normalizeSandbox, sandboxEnv } from "./sandbox.mjs";
import { appendMemory } from "./memory.mjs";
import { formatSymbols, searchSymbols } from "./symbols.mjs";
import { writeDurable } from "./durable-write.mjs";

const skipDirs = new Set(["node_modules", ".git", "dist", ".vite"]);
// 写盘的临时文件（<name>.<pid>.<uuid>.tmp）对用户和模型都不可见；崩溃留下的残片也不该被读进来。
const isTempName = (name) => name.endsWith(".tmp") || name.includes(".arca-tmp");
// 命令输出和搜索结果都直接进上下文：不设上限的话，一条 `while ($true) { echo 1 }`
// 能在 120 秒里攒出几百 MB，先撑爆内存再撑爆窗口。
const OUTPUT_LIMIT = 4 * 1024 * 1024;
const HITS_LIMIT = 200;
const OUTPUT_TAIL = 64 * 1024;

// 超时只说超时。进程还没起来就失败时保留原始错误码，不要记成「被取消」。
export function describeCommandStop({ spawnError, timedOut, aborted, code, timeoutMs }) {
  if (spawnError && !timedOut) {
    const codeName = spawnError.code ? `${spawnError.code}：` : "";
    return { kind: "spawn", message: `命令没有启动（${codeName}${spawnError.message}）` };
  }
  if (aborted && !timedOut) return { kind: "abort", message: "已停止" };
  if (timedOut || code === null) {
    const seconds = Math.round(Number(timeoutMs) / 1000) || 0;
    return { kind: "timeout", message: `命令超过 ${seconds} 秒，已停止。这是超时，不是内存不足。` };
  }
  return null;
}

// 超限时留给模型的是末尾（报错和汇总通常在尾部），完整内容另落一个 spill 文件。
export function formatCommandOutput(text, { truncated, spillPath, limitBytes } = {}) {
  if (!truncated) return text;
  const mb = Math.max(1, Math.round(Number(limitBytes || 0) / 1024 / 1024));
  const where = spillPath ? `完整内容：${spillPath}` : "完整内容没能落盘";
  return `…（输出超过 ${mb} MB，这里只保留末尾。${where}）\n${text}`;
}

// 新增能力时在这个数组里加一项。对话循环只认 id、risk、parameters、preview 和 run。
export const tools = [
  {
    id: "list_dir",
    name: "查看目录",
    description: "列出工作区内某个文件夹的第一层。path 省略时列出工作区根目录。",
    risk: "read",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "相对工作区的目录。空字符串表示根目录。" },
      },
    },
    planLabel: "查看目录",
    preview(args, config) {
      const located = resolveInside(config.workspace, args.path);
      return located.rel || located.root;
    },
    run(args, config) {
      const located = resolveInside(config.workspace, args.path);
      if (!fs.existsSync(located.full) || !fs.statSync(located.full).isDirectory()) {
        throw new Error("这不是工作区里的文件夹。");
      }
      const names = fs
        .readdirSync(located.full, { withFileTypes: true })
        .filter((entry) => !entry.isSymbolicLink() && !skipDirs.has(entry.name) && !isTempName(entry.name))
        .map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name))
        .sort((a, b) => a.localeCompare(b, "zh"));
      const place = located.rel || located.root;
      return {
        summary: `${names.length} 项 · ${place}`,
        context: `工具「查看目录」的结果：${place} 共 ${names.length} 项。${names.join("、")}`,
        speech: `${place} 有 ${names.length} 项：${names.join("、")}。\n\n这一步只列出名字，没有改文件。`,
      };
    },
  },
  {
    id: "read_file",
    name: "读取文件",
    description: "读取工作区内的文本文件。默认只返回前 2000 行，长文件用 offset/limit 接着读。不要用它读目录。",
    risk: "read",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "相对工作区的文件路径。" },
      },
      required: ["path"],
    },
    planLabel: "读取文件",
    preview(args, config) {
      const located = resolveInside(config.workspace, args.path);
      if (!located.rel) throw new Error("请给出文件路径。");
      return located.rel;
    },
    run(args, config) {
      const located = resolveInside(config.workspace, args.path);
      if (!located.rel) throw new Error("请给出文件路径。");
      if (!fs.existsSync(located.full) || !fs.statSync(located.full).isFile()) {
        throw new Error("找不到这个文件。");
      }
      const buffer = fs.readFileSync(located.full);
      if (buffer.subarray(0, 8000).includes(0)) throw new Error("这不是文本文件。");
      const text = buffer.toString("utf8").replace(/^\uFEFF/, "");
      const all = text ? text.split(/\r?\n/) : [];
      const lines = all.length;
      const offset = Math.max(0, Math.trunc(Number(args.offset) || 0));
      const limit = Math.min(4000, Math.max(1, Math.trunc(Number(args.limit) || 2000)));
      const slice = all.slice(offset, offset + limit);
      const shown = slice.join("\n");
      const rest = Math.max(0, all.length - offset - slice.length);
      const excerpt = shown;
      const spoken = shown;
      return {
        summary: `${lines} 行${rest ? `（本次 ${offset + 1}-${offset + slice.length}）` : ""} · ${located.rel}`,
        context: `工具「读取文件」的结果：${located.rel}，共 ${lines} 行。${rest ? `已显示第 ${offset + 1}-${offset + slice.length} 行，还有 ${rest} 行没显示，继续读请传 offset=${offset + slice.length}。` : ""}\n${excerpt}`,
        speech: `${located.rel} 共 ${lines} 行${rest ? `，这次显示前 ${slice.length} 行` : ""}。\n\n${spoken || "文件是空的。"}`,
      };
    },
  },
  {
    id: "search_symbol",
    name: "搜索符号",
    description: "按符号名找定义和引用。问某个类型、函数、类在哪定义、谁在调用时用它，不要只靠全文搜索猜关键词。",
    risk: "read",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "符号名，至少 2 个字符。大小写不确定时用小写。" },
      },
      required: ["query"],
    },
    planLabel: "搜索符号",
    preview(args) {
      const query = String(args.query ?? "").trim();
      if (query.length < 2) throw new Error("符号名至少 2 个字符。");
      return query.slice(0, 80);
    },
    run(args, config) {
      const found = searchSymbols(config.workspace, args.query);
      const text = formatSymbols(found);
      return {
        summary: `定义 ${found.defs.length} · 引用 ${found.refs.length} · ${found.query}`,
        context: `工具「搜索符号」的结果：\n${text}`,
        speech: text,
      };
    },
  },
  {
    id: "search_text",
    name: "搜索文本",
    description: "在工作区的文本文件里查找一段文字，跳过依赖目录。找定义和调用关系时用搜索符号。",
    risk: "read",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "要查找的文字，至少 2 个字符。" },
      },
      required: ["query"],
    },
    planLabel: "搜索文本",
    preview(args) {
      const query = String(args.query ?? "").trim();
      if (query.length < 2) throw new Error("搜索词至少 2 个字符。");
      return query.slice(0, 80);
    },
    run(args, config) {
      const query = String(args.query ?? "").trim();
      if (query.length < 2) throw new Error("搜索词至少 2 个字符。");
      const root = resolveInside(config.workspace, "").full;
      const files = [];
      walkFiles(root, files, 0);
      const needle = query.toLowerCase();
      const hits = [];
      for (const file of files) {
        let buffer;
        try {
          const stat = fs.statSync(file);
          if (!stat.isFile() || stat.size > 400_000) continue;
          buffer = fs.readFileSync(file);
        } catch {
          continue;
        }
        if (buffer.subarray(0, 2000).includes(0)) continue;
        const lines = buffer.toString("utf8").split(/\r?\n/);
        for (let index = 0; index < lines.length; index += 1) {
          if (!lines[index].toLowerCase().includes(needle)) continue;
          const rel = path.relative(root, file).replace(/\\/g, "/");
          const line = lines[index].trim();
          hits.push(`${rel}:${index + 1}: ${line}`);
        }
      }
      const shown = hits.slice(0, HITS_LIMIT).join("\n");
      return {
        summary: `${hits.length} 处 · ${query}`,
        context: hits.length
          ? `工具「搜索文本」的结果：${query} 找到 ${hits.length} 处。${hits.length > HITS_LIMIT ? `只列前 ${HITS_LIMIT} 处。` : ""}\n${shown}`
          : `工具「搜索文本」的结果：工作区里没有找到「${query}」。`,
        speech: hits.length ? `找到 ${hits.length} 处「${query}」。\n\n${shown}` : `工作区里没有找到「${query}」。`,
      };
    },
  },
  {
    id: "write_file",
    name: "写入文件",
    description: "把文本写入工作区内的文件。会覆盖已有文件。只能写工作区里面。",
    risk: "write",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "相对工作区的文件路径。" },
        content: { type: "string", description: "完整的新文件内容。" },
      },
      required: ["path", "content"],
    },
    planLabel: "写入文件",
    preview(args, config) {
      const located = resolveInside(config.workspace, args.path);
      if (!located.rel) throw new Error("请给出文件路径。");
      const content = typeof args.content === "string" ? args.content : "";
      const exists = fs.existsSync(located.full);
      return `${exists ? "覆盖" : "新建"} ${located.rel} · ${Buffer.byteLength(content)} 字节`;
    },
    run(args, config) {
      const located = resolveInside(config.workspace, args.path);
      if (!located.rel) throw new Error("请给出文件路径。");
      if (typeof args.content !== "string") throw new Error("没有要写入的内容。");
      if (fs.existsSync(located.full) && fs.statSync(located.full).isDirectory()) {
        throw new Error("这个路径是文件夹。");
      }
      const existed = fs.existsSync(located.full);
      fs.mkdirSync(path.dirname(located.full), { recursive: true });
      // 唯一临时名 + fsync 后改名：两个会话同时写同一路径也不会互相覆盖中间文件。
      writeDurable(located.full, args.content);
      const bytes = Buffer.byteLength(args.content);
      return {
        summary: `${existed ? "已覆盖" : "已新建"} · ${located.rel}`,
        context: `工具「写入文件」的结果：${existed ? "覆盖" : "新建"} ${located.rel}，${bytes} 字节。`,
        speech: `${existed ? "已覆盖" : "已写入"} ${located.rel}，${bytes} 字节。`,
      };
    },
  },
  {
    id: "replace_text",
    name: "替换文本",
    description: "在工作区的一个文本文件里，把一段唯一的原文换成新文字。原文必须正好出现一次。改已有文件时用它，不要整文件覆盖。",
    risk: "write",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "相对工作区的文件路径。" },
        old: { type: "string", description: "要被换掉的原文，必须在文件里只出现一次。" },
        new: { type: "string", description: "换上的新文字。" },
      },
      required: ["path", "old", "new"],
    },
    planLabel: "替换文本",
    preview(args, config) {
      const located = resolveInside(config.workspace, args.path);
      if (!located.rel) throw new Error("请给出文件路径。");
      const old = String(args.old ?? "");
      if (!old) throw new Error("没有要替换的原文。");
      return `${located.rel} · ${old.slice(0, 40)}`;
    },
    run(args, config) {
      const located = resolveInside(config.workspace, args.path);
      if (!located.rel) throw new Error("请给出文件路径。");
      const old = String(args.old ?? "");
      const next = String(args.new ?? "");
      if (!old) throw new Error("没有要替换的原文。");
      if (old === next) throw new Error("原文和新文字一样。");
      if (!fs.existsSync(located.full) || !fs.statSync(located.full).isFile()) throw new Error("找不到这个文件。");
      const buffer = fs.readFileSync(located.full);
      if (buffer.subarray(0, 8000).includes(0)) throw new Error("这不是文本文件。");
      const text = buffer.toString("utf8").replace(/^\uFEFF/, "");
      const times = countExact(text, old);
      if (times === 0) throw new Error("文件里没有这段原文。");
      if (times > 1) throw new Error(`这段原文出现了 ${times} 次，请写得更具体。`);
      const updated = text.replace(old, next);
      writeDurable(located.full, updated);
      return {
        summary: `已替换 · ${located.rel}`,
        context: `工具「替换文本」的结果：${located.rel} 里的一段原文已换成新文字。`,
        speech: `已替换 ${located.rel} 里的一段原文。`,
      };
    },
  },
  {
    id: "remember",
    name: "记下",
    description: "把一条约定写进工作区 .arca/MEMORY.md。用户定过的做法、偏好、不要做的事用它留下，下次会话还会在。不要把临时任务写进去。",
    risk: "write",
    parameters: {
      type: "object",
      properties: {
        text: { type: "string", description: "一句话约定。" },
      },
      required: ["text"],
    },
    planLabel: "记下",
    preview(args) {
      const text = String(args.text ?? "").trim();
      if (!text) throw new Error("没有要记下的内容。");
      return text.slice(0, 80);
    },
    run(args, config) {
      const text = String(args.text ?? "").trim();
      if (!text) throw new Error("没有要记下的内容。");
      appendMemory(config.workspace, text);
      return {
        summary: "已记下",
        context: `工具「记下」的结果：已写入 .arca/MEMORY.md。下次会话还会读到。内容：${text}`,
        speech: `已记下：${text}`,
      };
    },
  },
  {
    id: "run_command",
    name: "运行命令",
    description: "在工作区里用 PowerShell 运行一条命令。带盘符并且落在工作区外的路径会被拒绝，cd 也不能离开工作区。用 .NET 直接读写文件仍可能越界，批准前要看清命令。",
    risk: "write",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "一条 PowerShell 命令。" },
      },
      required: ["command"],
    },
    planLabel: "运行命令",
    preview(args) {
      const command = String(args.command ?? "").trim();
      if (!command) throw new Error("没有要运行的命令。");
      return command;
    },
    async run(args, config, signal) {
      const command = String(args.command ?? "").trim();
      if (!command) throw new Error("没有要运行的命令。");
      const cwd = resolveInside(config.workspace, "").full;
      const sandbox = normalizeSandbox(config.sandbox);
      const verdict = checkCommand(command, sandbox);
      if (!verdict.ok) throw new Error(`沙箱拦住了这条命令：${verdict.reason}`);
      assertCommandInside(command, cwd);
      const result = await runPowerShell(command, cwd, signal, sandbox);
      const output = result.out || "没有输出。";
      const lines = output.trim() ? output.trim().split(/\r?\n/).length : 0;
      return {
        summary: `退出 ${result.code} · ${lines} 行输出`,
        detail: `${output}\n\n—\n$ ${command}\n工作目录 ${cwd}`,
        context: `工具「运行命令」的结果：工作目录 ${cwd}。命令：${command}\n退出码 ${result.code}\n${output}`,
        speech: `退出码 ${result.code}。\n\n${output}`,
      };
    },
  },
];

export function localIntent(text) {
  if (/(子智能体|子代理)/.test(text)) {
    const task = text.replace(/请|帮我|派一个|派个|子智能体|子代理|去|一下/g, " ").replace(/\s+/g, " ").trim();
    return { id: "subagent", args: { task: (task || text).slice(0, 2000) } };
  }
  const quoted = text.match(/`([^`]+)`/)?.[1]?.trim();
  const quotedParts = [...text.matchAll(/`([^`]+)`/g)].map((match) => match[1].trim());
  if (quotedParts.length >= 3 && /(替换|改成|换成)/.test(text)) {
    return { id: "replace_text", args: { path: quotedParts[0], old: quotedParts[1], new: quotedParts[2] } };
  }
  if (quoted && /(写入|写到|创建文件|新建文件)/.test(text)) {
    const rest = text.slice(text.indexOf(quoted) + quoted.length);
    const content = rest.replace(/^[\s`]*[:：,，]+/, "").replace(/^(的)?内容(是|为)?/, "").trim();
    if (content) return { id: "write_file", args: { path: quoted, content } };
  }
  if (quoted && /(运行|执行)/.test(text)) {
    return { id: "run_command", args: { command: quoted } };
  }
  if (/(在哪定义|谁在调用|谁调用|搜索符号)/.test(text)) {
    const query = (quoted || text.replace(/在哪定义|谁在调用|谁调用|搜索符号|一下/g, " ")).trim().split(/\s+/).filter(Boolean).pop() ?? "";
    if (query.length >= 2) return { id: "search_symbol", args: { query: query.slice(0, 80) } };
  }
  if (/(记住|记下)/.test(text) && !/(文件|目录|这段|原文)/.test(text)) {
    const body = text.replace(/请|帮我|记住|记下|一下/g, " ").replace(/\s+/g, " ").trim();
    if (body.length >= 2) return { id: "remember", args: { text: body.slice(0, 2000) } };
  }
  if (/(搜索|查找)/.test(text)) {
    const query = (quoted || text.replace(/搜索|查找|一下/g, " ")).trim().replace(/\s+/g, " ");
    if (query.length >= 2) return { id: "search_text", args: { query: query.slice(0, 80) } };
  }
  if (quoted && /\.[A-Za-z0-9]{1,8}$/.test(quoted) && /(看看|读取|打开|读)/.test(text)) {
    return { id: "read_file", args: { path: quoted } };
  }
  if (/(读取|读一下|打开文件)/.test(text)) {
    const file = quoted || text.match(/[A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,8}/)?.[0];
    if (file) return { id: "read_file", args: { path: file } };
  }
  if (/(目录|文件夹|工作区|列出|有什么|看看)/.test(text)) {
    return { id: "list_dir", args: quoted ? { path: quoted } : {} };
  }
  return null;
}

export function listTree(config, rel) {
  const located = resolveInside(config.workspace, rel);
  if (!fs.existsSync(located.full) || !fs.statSync(located.full).isDirectory()) {
    throw new Error("这个路径不是文件夹。");
  }
  const entries = fs
    .readdirSync(located.full, { withFileTypes: true })
    .filter((entry) => !entry.isSymbolicLink() && !skipDirs.has(entry.name) && !isTempName(entry.name))
    .map((entry) => {
      let size = 0;
      if (entry.isFile()) {
        try {
          size = fs.statSync(path.join(located.full, entry.name)).size;
        } catch {
          size = 0;
        }
      }
      return { name: entry.name, kind: entry.isDirectory() ? "dir" : "file", size };
    })
    .sort((a, b) => (a.kind === b.kind ? a.name.localeCompare(b.name, "zh") : a.kind === "dir" ? -1 : 1));
  const slash = located.rel.replace(/\\/g, "/");
  const parent = slash ? path.posix.dirname(slash) : null;
  return {
    path: slash,
    parent: parent === "." ? "" : parent,
    entries: entries.slice(0, 200),
    truncated: entries.length > 200,
  };
}

export function resolveInside(workspace, input) {
  const root = fs.realpathSync(path.resolve(workspace));
  const raw = String(input ?? "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\/+/, "");
  if (!raw || raw === ".") return { root, full: root, rel: "" };
  if (raw.split("/").some((part) => part === "..")) throw new Error("路径超出了工作区。");
  const parts = raw.split("/").filter(Boolean);
  let current = root;
  for (let index = 0; index < parts.length; index += 1) {
    const next = path.join(current, parts[index]);
    if (fs.existsSync(next)) {
      const real = fs.realpathSync(next);
      if (!within(root, real)) throw new Error("路径超出了工作区。");
      current = real;
    } else {
      const rest = parts.slice(index);
      const full = path.join(current, ...rest);
      if (!within(root, full)) throw new Error("路径超出了工作区。");
      return { root, full, rel: path.relative(root, full) };
    }
  }
  return { root, full: current, rel: path.relative(root, current) };
}

function within(root, candidate) {
  const base = root.endsWith(path.sep) ? root : root + path.sep;
  return candidate === root || candidate.toLowerCase().startsWith(base.toLowerCase());
}

function walkFiles(dir, files, depth) {
  if (depth > 6 || files.length >= 1500) return;
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (files.length >= 1500) return;
    if (entry.isSymbolicLink() || skipDirs.has(entry.name) || isTempName(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkFiles(full, files, depth + 1);
    else if (entry.isFile()) files.push(full);
  }
}

function stripNoise(text) {
  return String(text ?? "")
    .replace(/#<\s*CLIXML[\s\S]*$/i, "")
    .replace(/<Objs[\s\S]*<\/Objs>/gi, "")
    .trim();
}

function decodeOutput(buffer) {
  if (buffer.length >= 2 && buffer[0] === 0xff && buffer[1] === 0xfe) {
    return buffer.toString("utf16le").replace(/^\uFEFF/, "");
  }
  const sample = Math.min(buffer.length, 240);
  let zeros = 0;
  for (let index = 1; index < sample; index += 2) if (buffer[index] === 0) zeros += 1;
  if (sample > 8 && zeros > sample / 8) return buffer.toString("utf16le").replace(/^\uFEFF/, "");
  return buffer.toString("utf8");
}

function countExact(text, needle) {
  let count = 0;
  let from = 0;
  while (from <= text.length) {
    const at = text.indexOf(needle, from);
    if (at < 0) return count;
    count += 1;
    from = at + needle.length;
  }
  return count;
}

// 引号里的内容单独看：'\\release\\' 是正则，不是 UNC 路径。
const QUOTED = /'(?:[^']|'')*'|"(?:[^"`]|`[\s\S])*"/g;

function blankQuoted(command) {
  return command.replace(QUOTED, (match) => " ".repeat(match.length));
}

export function assertCommandInside(command, root) {
  const text = String(command ?? "");
  const bare = blankQuoted(text);

  // 1) UNC：引号外只在片段开头才算，免得把正则里的两个反斜杠当成网络路径。
  if (/(^|[\s(=,;|&{[])\\\\[^\s"'`]/i.test(bare)) throw new Error("不能访问工作区外的网络路径。");
  // 2) 引号里整段就是 UNC 的，也要拦。
  for (const quoted of text.match(QUOTED) ?? []) {
    if (/^['"]\\\\[^\\'"\s]+\\[^\\'"]/.test(quoted)) throw new Error("不能访问工作区外的网络路径。");
  }

  // 3) 盘符绝对路径：引号内外都算。
  const absolute = text.match(/[A-Za-z]:[\\/][^\s"'`|;,]*/g) ?? [];
  if (/(^|[\s(=,;|&{'"])file:\/\//i.test(text)) throw new Error("命令里不能出现 file:// 路径。");
  for (const raw of absolute) {
    // 盘符正则会把 http://host 里的 "p:/" 当成 P 盘，URL 片段直接跳过。
    if (/^[a-z]:\/\//i.test(raw)) continue;
    if (!within(root, path.resolve(raw))) throw new Error("命令里有工作区外面的路径。");
  }

  // 4) 用别的方式绕出工作区的入口：主目录、环境变量、改位置。
  if (/(^|[\s(=,;|&{])~($|[\s'"\\/])/.test(bare)) throw new Error("不能访问工作区外的路径：~ 指向用户主目录。");
  if (/\$(env:)?(userprofile|home|homedrive|homepath)\b/i.test(bare)) throw new Error("不能访问工作区外的路径：环境变量指向用户目录。");
  if (/%(userprofile|homedrive|homepath)%/i.test(bare)) throw new Error("不能访问工作区外的路径：环境变量指向用户目录。");
  if (/(^|[;&|]\s*)(push-location|popd|new-psdrive|set-psdrive|sl)\s/i.test(bare)) {
    throw new Error("不支持 Push-Location / New-PSDrive 这类换位置的写法，请直接写工作区内的相对路径。");
  }

  // 5) 相对路径：只有 .. 真成了一段才判，避开正则里的 \.. 和 file..txt。
  // PowerShell 的范围运算符（0..10、[0..5]、$a..$b）不是路径，先抹掉再扫。
  const pathText = bare.replace(/(\$[\w.\[\]]+|\d+|\)|\])\.\.(\$|\(|\[|\d+)/g, "$1 __arca_range__ $2");
  for (const chunk of [pathText]) {
    for (const token of chunk.match(/[^\s"'`|;,()]+/g) ?? []) {
      const clean = token.replace(/^['"]|['"]$/g, "");
      if (!clean.split(/[\\/]+/).includes("..")) continue;
      if (!within(root, path.resolve(root, clean))) throw new Error(`命令里的相对路径跳出了工作区：${clean}`);
    }
  }
}
export function runSandboxed(command, cwd, sandbox) {
  return runPowerShell(command, cwd, undefined, normalizeSandbox(sandbox));
}

function runPowerShell(command, cwd, signal, sandbox = normalizeSandbox(null)) {
  const timeoutMs = sandbox.timeoutMs;
  const outputBytes = sandbox.outputBytes;
  const root = cwd.replace(/'/g, "''");
  const script = `
$ProgressPreference = 'SilentlyContinue'
$__utf8 = New-Object System.Text.UTF8Encoding $false
[Console]::OutputEncoding = $__utf8
$OutputEncoding = $__utf8
$__arcaRoot = '${root}'
function global:__ArcaEnter {
  $target = [string]$args[-1]
  if (-not $target) { throw '路径超出了工作区。' }
  $full = [System.IO.Path]::GetFullPath((Join-Path (Get-Location).Path $target))
  $base = $__arcaRoot.TrimEnd('\\') + '\\'
  if (-not ($full.Equals($__arcaRoot, [StringComparison]::OrdinalIgnoreCase) -or $full.StartsWith($base, [StringComparison]::OrdinalIgnoreCase))) {
    throw '路径超出了工作区。'
  }
  Microsoft.PowerShell.Management\\Set-Location -LiteralPath $full
}
function global:Set-Location { __ArcaEnter @args }
function global:cd { __ArcaEnter @args }
Microsoft.PowerShell.Management\\Set-Location -LiteralPath $__arcaRoot
try {
${command}
} catch {
  Write-Output $_.Exception.Message
  exit 1
}
`;
  const encoded = Buffer.from(script, "utf16le").toString("base64");
  // Windows 的命令行总长上限约 32K 字符，长命令写成临时脚本再走 -File。
  let temporary = "";
  let args;
  if (encoded.length > 24_000) {
    temporary = path.join(os.tmpdir(), `runlite-command-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.ps1`);
    fs.writeFileSync(temporary, `\uFEFF${script}`, "utf8");
    args = ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", temporary];
  } else {
    args = ["-NoProfile", "-NonInteractive", "-EncodedCommand", encoded];
  }
  return new Promise((resolve, reject) => {
    const child = spawn("powershell.exe", args, {
      cwd,
      windowsHide: true,
      // 只把系统级环境变量交给命令：API key、ARCA_ 配置不会跟着子进程跑出去。
      env: sandboxEnv(),
    });
    const chunks = [];
    let bytes = 0;
    let spill = null;
    let spillPath = "";
    let tail = Buffer.alloc(0);
    const take = (chunk) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buf.length;
      if (!spill && bytes <= outputBytes) {
        chunks.push(buf);
        return;
      }
      if (!spill) {
        spillPath = path.join(os.tmpdir(), "runlite-spill", `spill-${Date.now()}-${Math.random().toString(16).slice(2, 8)}.log`);
        fs.mkdirSync(path.dirname(spillPath), { recursive: true });
        spill = fs.createWriteStream(spillPath);
        for (const part of chunks) spill.write(part);
        tail = Buffer.concat(chunks);
        chunks.length = 0;
      }
      spill.write(buf);
      tail = Buffer.concat([tail, buf]);
      if (tail.length > OUTPUT_TAIL) tail = tail.subarray(tail.length - OUTPUT_TAIL);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    let settled = false;
    let timedOut = false;
    let spawnError = null;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, timeoutMs);
    const onAbort = () => child.kill();
    if (signal?.aborted) child.kill();
    else signal?.addEventListener("abort", onAbort);
    const endSpill = () => {
      if (!spill) return;
      const stream = spill;
      spill = null;
      stream.end();
    };
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      endSpill();
      if (temporary) {
        try { fs.rmSync(temporary, { force: true }); } catch { /* 临时脚本删不掉也不影响结果 */ }
      }
      fn();
    };
    const failStart = () => {
      const stop = describeCommandStop({ spawnError, timedOut, aborted: false, code: null, timeoutMs });
      reject(new Error(stop?.message || spawnError?.message || "命令没有启动"));
    };
    child.on("error", (error) => {
      if (timedOut) return;
      spawnError = error;
      setTimeout(() => {
        if (!settled) finish(failStart);
      }, 30);
    });
    child.on("close", (code) => {
      // 让 error 事件先落到 spawnError，避免「还没启动」被记成超时或被取消。
      setImmediate(() => finish(() => {
        const stop = describeCommandStop({
          spawnError,
          timedOut,
          aborted: Boolean(signal?.aborted),
          code,
          timeoutMs,
        });
        if (stop?.kind === "abort") {
          const error = new Error(stop.message);
          error.name = "AbortError";
          reject(error);
          return;
        }
        if (stop) {
          reject(new Error(stop.message));
          return;
        }
        const raw = spillPath ? tail : Buffer.concat(chunks);
        const text = stripNoise(decodeOutput(raw).replace(/\u0000/g, ""));
        resolve({
          code,
          out: formatCommandOutput(text, { truncated: Boolean(spillPath), spillPath, limitBytes: outputBytes }),
        });
      }));
    });
  });
}
