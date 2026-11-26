import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

const skipDirs = new Set(["node_modules", ".git", "dist", ".vite"]);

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
        .filter((entry) => !entry.isSymbolicLink() && !skipDirs.has(entry.name))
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
    description: "完整读取工作区内的文本文件，不截断。不要用它读目录。",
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
      const lines = text ? text.split(/\r?\n/).length : 0;
      const excerpt = text;
      const spoken = text;
      return {
        summary: `${lines} 行 · ${located.rel}`,
        context: `工具「读取文件」的结果：${located.rel}，${lines} 行。\n${excerpt}`,
        speech: `${located.rel} 共 ${lines} 行。\n\n${spoken || "文件是空的。"}`,
      };
    },
  },
  {
    id: "search_text",
    name: "搜索文本",
    description: "在工作区的文本文件里查找一段文字，跳过依赖目录。",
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
      const shown = hits.join("\n");
      return {
        summary: `${hits.length} 处 · ${query}`,
        context: hits.length
          ? `工具「搜索文本」的结果：${query} 找到 ${hits.length} 处。\n${hits.join("\n")}`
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
      const temporary = `${located.full}.arca-tmp`;
      fs.writeFileSync(temporary, args.content, "utf8");
      fs.renameSync(temporary, located.full);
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
      const temporary = `${located.full}.arca-tmp`;
      fs.writeFileSync(temporary, updated, "utf8");
      fs.renameSync(temporary, located.full);
      return {
        summary: `已替换 · ${located.rel}`,
        context: `工具「替换文本」的结果：${located.rel} 里的一段原文已换成新文字。`,
        speech: `已替换 ${located.rel} 里的一段原文。`,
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
      assertCommandInside(command, cwd);
      const result = await runPowerShell(command, cwd, signal);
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
    .filter((entry) => !entry.isSymbolicLink() && !skipDirs.has(entry.name))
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
    if (entry.isSymbolicLink() || skipDirs.has(entry.name)) continue;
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

function assertCommandInside(command, root) {
  if (/\\\\/.test(command)) throw new Error("不能访问工作区外的网络路径。");
  const found = command.match(/[A-Za-z]:[\\/][^\s"'`|;,]*/g) ?? [];
  for (const raw of found) {
    const full = path.resolve(raw);
    if (!within(root, full)) throw new Error("命令里有工作区外面的路径。");
  }
}

function runPowerShell(command, cwd, signal) {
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
    });
    const chunks = [];
    const take = (chunk) => {
      chunks.push(chunk);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    let settled = false;
    const timer = setTimeout(() => child.kill(), 120_000);
    const onAbort = () => child.kill();
    if (signal?.aborted) child.kill();
    else signal?.addEventListener("abort", onAbort);
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      if (temporary) {
        try { fs.rmSync(temporary, { force: true }); } catch { /* 临时脚本删不掉也不影响结果 */ }
      }
      fn();
    };
    child.on("error", (error) => finish(() => reject(error)));
    child.on("close", (code) => {
      finish(() => {
        if (signal?.aborted) {
          const error = new Error("已停止");
          error.name = "AbortError";
          reject(error);
          return;
        }
        if (code === null) {
          reject(new Error("命令超过 120 秒，已停止。"));
          return;
        }
        const text = stripNoise(decodeOutput(Buffer.concat(chunks)).replace(/\u0000/g, ""));
        resolve({ code, out: text });
      });
    });
  });
}
