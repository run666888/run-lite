import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

// RUN-LITE 的 ops 工具集：把 DSH（DeepSeek Harness）里常用的四件套搬过来。
// 约定和 arca 内置工具一致：handler(args, { config, signal, host, workspace }) → { summary, context, speech?, detail? }

const OUTPUT_LIMIT = 64 * 1024;
const SKIP_DIRS = new Set(["node_modules", ".git", "dist", ".vite", "release", "build", ".next", "target", ".cache"]);
const MAX_FILE = 2 * 1024 * 1024;

function roots(ctx) {
  const workspace = (ctx?.workspace && String(ctx.workspace)) || ctx?.config?.workspace || process.cwd();
  return path.resolve(workspace);
}

// 只允许工作区内的路径：绝对路径要在工作区下面，相对路径不能跳出。
function inside(root, asked) {
  const raw = String(asked ?? "").trim();
  const full = raw ? (path.isAbsolute(raw) ? path.resolve(raw) : path.resolve(root, raw)) : root;
  const rel = path.relative(root, full);
  if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) return full;
  throw new Error(`「${asked}」不在工作区 ${root} 里。`);
}

function clip(text, limit = OUTPUT_LIMIT) {
  const body = String(text ?? "");
  if (body.length <= limit) return body;
  const head = body.slice(0, Math.floor(limit * 0.6));
  const tail = body.slice(-Math.floor(limit * 0.3));
  return `${head}\n\n…（中间省略 ${body.length - head.length - tail.length} 个字符）…\n\n${tail}`;
}

function globToRegExp(glob) {
  let out = "^";
  for (let i = 0; i < glob.length; i += 1) {
    const ch = glob[i];
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        out += ".*";
        i += 1;
        if (glob[i + 1] === "/") i += 1;
      } else out += "[^/]*";
    } else if (ch === "?") out += "[^/]";
    else if (".+^${}()|[]\\".includes(ch)) out += `\\${ch}`;
    else if (ch === "/") out += "/";
    else out += ch;
  }
  return new RegExp(`${out}$`, "i");
}

function matcher(patterns) {
  const list = (Array.isArray(patterns) ? patterns : [patterns]).filter((item) => typeof item === "string" && item.trim());
  if (!list.length) return () => true;
  const positive = list.filter((item) => !item.startsWith("!")).map(globToRegExp);
  const negative = list.filter((item) => item.startsWith("!")).map((item) => globToRegExp(item.slice(1)));
  return (rel) => {
    if (negative.some((re) => re.test(rel))) return false;
    if (!positive.length) return true;
    return positive.some((re) => re.test(rel));
  };
}

function walk(root, start, opts, visitor) {
  const seen = new Set();
  const queue = [start];
  while (queue.length) {
    const dir = queue.pop();
    if (seen.has(dir)) continue;
    seen.add(dir);
    let entries;
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      const rel = path.relative(root, full).replace(/\\/g, "/");
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        if (SKIP_DIRS.has(entry.name)) continue;
        if (opts.dirs) visitor(full, rel, true);
        queue.push(full);
      } else if (entry.isFile()) {
        visitor(full, rel, false);
      }
    }
  }
}

function readText(full) {
  let stat;
  try {
    stat = fs.statSync(full);
  } catch {
    return null;
  }
  if (!stat.isFile() || stat.size > MAX_FILE) return null;
  const buffer = fs.readFileSync(full);
  if (buffer.subarray(0, 8000).includes(0)) return null;
  return buffer.toString("utf8");
}

function bashPath() {
  const candidates = [
    process.env.ARCA_BASH,
    "C:/Program Files/Git/bin/bash.exe",
    "C:/Program Files/Git/usr/bin/bash.exe",
    "C:/msys64/usr/bin/bash.exe",
  ].filter(Boolean);
  for (const candidate of candidates) {
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // 继续找
    }
  }
  return "bash";
}

// —— 子进程防线 ——
// runtime/sandbox.mjs 里有同一套规则；插件会复制到 data/plugins，不能跨目录 import，
// 所以这里内联一份精简版，改规则时两边一起改。
const ENV_KEEP = new Set([
  "PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC",
  "TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES",
  "PROGRAMFILES(X86)", "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE",
  "USERNAME", "USERDOMAIN", "USERPROFILE", "HOMEDRIVE", "HOMEPATH",
  "LANG", "LC_ALL", "HOME", "PWD", "TERM", "COLORTERM",
]);
const ENV_SECRET = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH)/i;

// API key、ARCA_ 配置不跟着命令跑进子进程；config.env 是用户显式给的，由调用处叠加。
export function opsEnv(base = process.env) {
  const out = {};
  for (const [name, value] of Object.entries(base ?? {})) {
    if (typeof value !== "string") continue;
    const upper = name.toUpperCase();
    if (!ENV_KEEP.has(upper) || ENV_SECRET.test(upper) || upper.startsWith("ARCA_")) continue;
    out[name] = value;
  }
  return out;
}

const DENY = [
  { test: /\b(?:format(?:\.com)?\s+[a-z]:|mkfs|diskpart|bcdedit|vssadmin)\b/i, reason: "不允许改磁盘、分区或引导记录。" },
  { test: /\b(?:shutdown|restart-computer|stop-computer)\b/i, reason: "不允许关机或重启。" },
  { test: /\breg\s+delete\b|remove-item\s+hklm:/i, reason: "不允许删注册表。" },
  { test: /\bnet\s+user\s+\S+\s+\/delete\b/i, reason: "不允许删除系统账户。" },
  { test: /\b(?:curl|wget|iwr|invoke-webrequest)\b[^|;]*\|\s*(?:ba|z|k|da)?sh\b/i, reason: "不允许把下载内容直接交给 shell 执行。" },
  { test: /(?:^|[\s;|&])(?:invoke-expression|-encodedcommand)\b/i, reason: "不允许动态执行字符串或编码命令。" },
  { test: /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, reason: "不允许 fork 炸弹。" },
  {
    test: /\brm\b(?=[^;&|\n]*(?:-[a-z]*[rf]|--recursive|--force))[^;&|\n]*\s(?:\/|~|\$HOME)(?:\s|$)/i,
    reason: "不允许递归或强制删除根目录、主目录。",
  },
  {
    test: /\b(?:takeown|icacls)\b[^;&|\n]*(?:[a-z]:\\windows|\\system32\b)/i,
    reason: "不允许改系统目录的所有权或权限。",
  },
  {
    test: /\bschtasks\b[^;&|\n]*\/(?:create|delete|change)\b/i,
    reason: "不允许改计划任务。",
  },
  {
    test: /\bsc(?:\.exe)?\s+(?:delete|stop|config)\b/i,
    reason: "不允许改系统服务。",
  },
];

export function checkOpsCommand(command) {
  const text = String(command ?? "");
  if (!text.trim()) return { ok: false, reason: "command 不能为空。" };
  for (const rule of DENY) {
    if (rule.test.test(text)) return { ok: false, reason: rule.reason };
  }
  return { ok: true };
}

// bash 里的 cd 能走到任何地方：显式的绝对路径出界就拒绝；相对路径留给权限模式判断。
export function guardCwd(root, command) {
  const re = /(?:^|[;&|]|\n)\s*cd\s+([^\s;&|]+)/gi;
  let match;
  while ((match = re.exec(String(command ?? "")))) {
    const asked = match[1].replace(/^['"]|['"]$/g, "");
    if (!asked || asked.startsWith("-")) continue;
    let full = null;
    const msys = asked.match(/^\/([a-z])(\/.*)?$/i);
    if (msys) full = `${msys[1].toUpperCase()}:${(msys[2] ?? "/").replace(/\//g, "\\")}`;
    else if (asked.startsWith("~")) full = path.join(require_homedir(), asked.slice(1));
    else if (path.isAbsolute(asked) || /^[a-z]:/i.test(asked)) full = asked;
    if (!full) continue;
    const rel = path.relative(root, path.resolve(full));
    if (rel !== "" && (rel.startsWith("..") || path.isAbsolute(rel))) {
      throw new Error(`不能切到工作区外面：${asked}`);
    }
  }
}

function require_homedir() {
  return process.env.USERPROFILE || process.env.HOME || process.cwd();
}

async function opsBash(args, ctx) {
  const command = String(args.command ?? "").trim();
  if (!command) throw new Error("command 不能为空。");
  const verdict = checkOpsCommand(command);
  if (!verdict.ok) throw new Error(verdict.reason);
  const root = roots(ctx);
  guardCwd(root, command);
  const cwd = inside(root, args.workdir ?? "");
  const timeout = Math.min(Math.max(Number(args.timeoutMs) || 120_000, 1000), 600_000);
  const shell = bashPath();
  return await new Promise((resolve) => {
    let stdout = "";
    let stderr = "";
    let done = false;
    const child = spawn(shell, ["-lc", command], {
      cwd,
      windowsHide: true,
      env: { ...opsEnv(process.env), ...(ctx?.config?.env ?? {}) },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const finish = (code, extra = "") => {
      if (done) return;
      done = true;
      const out = clip(`${stdout}${stderr ? `\n[stderr]\n${stderr}` : ""}${extra}`.trim());
      const ok = code === 0;
      resolve({
        summary: ok ? `命令完成（退出码 ${code}）` : `命令失败（退出码 ${code}）`,
        context: `工具「ops_bash」在 ${path.relative(root, cwd) || "."} 里执行：\n$ ${command}\n\n${out || "（没有输出）"}`,
        speech: ok ? "命令已完成。" : `命令失败（退出码 ${code}）。`,
        detail: out,
      });
    };
    child.stdout.on("data", (chunk) => {
      if (stdout.length < OUTPUT_LIMIT * 2) stdout += chunk.toString("utf8");
    });
    child.stderr.on("data", (chunk) => {
      if (stderr.length < OUTPUT_LIMIT * 2) stderr += chunk.toString("utf8");
    });
    child.on("error", (error) => finish(-1, `\n[启动失败] ${error.message}`));
    child.on("exit", (code, signal) => finish(code ?? -1, signal ? `\n[被信号 ${signal} 结束]` : ""));
    const killer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // 已经退了
      }
      finish(-1, `\n[超时 ${timeout}ms，已结束进程]`);
    }, timeout);
    killer.unref?.();
    ctx?.signal?.addEventListener?.("abort", () => {
      try {
        child.kill();
      } catch {
        // 已经退了
      }
      finish(-1, "\n[已停止]");
    }, { once: true });
  });
}

function opsGrep(args, ctx) {
  const root = roots(ctx);
  const pattern = String(args.pattern ?? "");
  if (!pattern) throw new Error("pattern 不能为空。");
  let re;
  try {
    re = new RegExp(pattern, args.caseInsensitive ? "i" : "");
  } catch (error) {
    throw new Error(`正则写错了：${error.message}`);
  }
  const start = inside(root, args.path ?? "");
  const keep = matcher(args.glob ?? []);
  const mode = ["content", "files_with_matches", "count"].includes(args.outputMode) ? args.outputMode : "content";
  const limit = Math.min(Math.max(Number(args.limit) || 100, 1), 500);
  const withLines = args.lineNumbers !== false;
  const hits = [];
  const counts = new Map();
  walk(root, start, { dirs: false }, (full, rel) => {
    if (hits.length >= limit && mode === "content") return;
    if (!keep(rel)) return;
    const text = readText(full);
    if (text == null) return;
    let matched = 0;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i += 1) {
      if (!re.test(lines[i])) continue;
      matched += 1;
      if (mode === "content") {
        if (hits.length < limit) hits.push(withLines ? `${rel}:${i + 1}: ${lines[i].slice(0, 300)}` : `${rel}: ${lines[i].slice(0, 300)}`);
      }
    }
    if (matched) counts.set(rel, matched);
  });
  const files = [...counts.keys()];
  const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
  if (!files.length) {
    return {
      summary: "没有命中",
      context: `工具「ops_grep」在 ${path.relative(root, start) || "."} 搜索 ${pattern}：没有命中。`,
      detail: "",
    };
  }
  let body;
  if (mode === "content") body = hits.join("\n");
  else if (mode === "count") body = files.map((file) => `${file}: ${counts.get(file)}`).join("\n");
  else body = files.join("\n");
  const context = `工具「ops_grep」在 ${path.relative(root, start) || "."} 搜索 ${pattern}：${files.length} 个文件，${total} 处命中。\n\n${body}`;
  return {
    summary: `命中 ${files.length} 个文件 / ${total} 处`,
    context,
    speech: `搜索完成：${files.length} 个文件命中。`,
    detail: body,
  };
}

function opsGlob(args, ctx) {
  const root = roots(ctx);
  const start = inside(root, args.path ?? "");
  const keep = matcher(args.pattern ?? []);
  const kind = ["file", "directory", "all"].includes(args.kind) ? args.kind : "file";
  const limit = Math.min(Math.max(Number(args.limit) || 100, 1), 1000);
  const found = [];
  walk(root, start, { dirs: true }, (_full, rel, isDir) => {
    if (found.length >= limit) return;
    if (isDir && kind === "file") return;
    if (!isDir && kind === "directory") return;
    if (keep(rel)) found.push(isDir ? `${rel}/` : rel);
  });
  found.sort();
  return {
    summary: found.length ? `找到 ${found.length} 条` : "没有找到",
    context: `工具「ops_glob」在 ${path.relative(root, start) || "."} 找文件：\n\n${found.join("\n") || "（没有匹配）"}`,
    detail: found.join("\n"),
  };
}

function opsInspect(args, ctx) {
  const root = roots(ctx);
  const full = inside(root, args.path ?? "");
  const stat = fs.statSync(full);
  if (stat.isDirectory()) throw new Error("这是一个目录，不是文件。");
  const limit = Math.min(Math.max(Number(args.limit) || 200, 1), 2000);
  const offset = Math.max(Number(args.offset) || 1, 1);
  const rel = path.relative(root, full).replace(/\\/g, "/");
  if (args.view === "hex") {
    const buffer = fs.readFileSync(full);
    const rows = [];
    const startByte = (offset - 1) * 16;
    for (let i = startByte; i < Math.min(buffer.length, startByte + limit * 16); i += 16) {
      const line = buffer.subarray(i, i + 16);
      const hex = [...line].map((byte) => byte.toString(16).padStart(2, "0")).join(" ");
      const ascii = [...line].map((byte) => (byte >= 32 && byte < 127 ? String.fromCharCode(byte) : ".")).join("");
      rows.push(`${(i / 16 + 1).toString().padStart(6)}  ${hex.padEnd(47)}  ${ascii}`);
    }
    return {
      summary: `${rel} 十六进制 ${rows.length} 行`,
      context: `工具「ops_inspect_local_file」读取 ${rel}（十六进制，从第 ${offset} 行起）：\n\n${rows.join("\n")}`,
      detail: rows.join("\n"),
    };
  }
  const text = fs.readFileSync(full, "utf8");
  const lines = text.split(/\r?\n/);
  const slice = lines.slice(offset - 1, offset - 1 + limit);
  const numbered = slice.map((line, index) => `${offset + index}: ${line}`).join("\n");
  return {
    summary: `${rel} 第 ${offset}-${offset + slice.length - 1} 行（共 ${lines.length} 行）`,
    context: `工具「ops_inspect_local_file」读取 ${rel} 第 ${offset}-${offset + slice.length - 1} 行，共 ${lines.length} 行：\n\n${numbered}`,
    detail: numbered,
    speech: `已读取 ${rel} 的 ${slice.length} 行。`,
  };
}

export const tools = {
  ops_bash: opsBash,
  ops_grep: opsGrep,
  ops_glob: opsGlob,
  ops_inspect_local_file: opsInspect,
};
