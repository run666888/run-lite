// 写入之后的验收：只跑类型检查或 lint，不跑整套测试。
// 命令收成白名单，避免「验收」变成任意 shell。
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { sandboxEnv } from "./sandbox.mjs";

export const VERIFY_MODES = ["off", "auto", "command"];
const SCRIPT_ORDER = ["typecheck", "type-check", "lint", "check"];
const MANAGERS = new Set(["npm", "pnpm", "yarn", "bun"]);
const CHECKERS = new Set(["tsc", "eslint", "biome", "oxlint", "vue-tsc"]);
const SHELL_META = /[;&|`\n\r<>]|\$\(/;
const TIMEOUT_MS = 120_000;
const OUTPUT_LIMIT = 256 * 1024;

export function normalizeVerify(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const mode = VERIFY_MODES.includes(source.mode) ? source.mode : "auto";
  const command = typeof source.command === "string" ? source.command.trim().slice(0, 200) : "";
  return { mode, command };
}

export function assertCheckCommand(command) {
  const raw = String(command ?? "").trim();
  if (!raw) throw new Error("指定验收时要写一条命令。");
  if (raw.length > 200) throw new Error("验收命令太长。");
  if (SHELL_META.test(raw)) throw new Error("验收命令里不能带 ; & | > < 这类连接符，一次只跑一条。");
  const words = raw.split(/\s+/);
  const bin = words[0].toLowerCase().replace(/^.*[\\/]/, "");
  const rest = words.slice(1);
  if (MANAGERS.has(bin)) {
    const script = rest[0] === "run" ? rest[1] : "";
    if (script && /^[\w:.-]+$/.test(script)) return raw;
    throw new Error(`${bin} 只允许 run <脚本名>，例如 \`${bin} run typecheck\`。`);
  }
  if (bin === "npx" || bin === "pnpx") {
    const tool = (rest[0] ?? "").toLowerCase();
    if (CHECKERS.has(tool)) return raw;
    throw new Error(`npx 只允许 ${[...CHECKERS].join(" / ")}。`);
  }
  if (CHECKERS.has(bin)) return raw;
  throw new Error(`不认识的验收命令：${bin}。用 npm run typecheck，或 tsc / eslint / biome。`);
}

function readPackage(workspace) {
  try {
    return JSON.parse(fs.readFileSync(path.join(workspace, "package.json"), "utf8"));
  } catch {
    return null;
  }
}

export function detectCheck(workspace) {
  const root = String(workspace ?? "");
  const pkg = readPackage(root);
  if (!pkg) return null;
  const scripts = pkg.scripts && typeof pkg.scripts === "object" ? pkg.scripts : {};
  for (const name of SCRIPT_ORDER) {
    const body = typeof scripts[name] === "string" ? scripts[name].trim() : "";
    if (!body || /no test specified/i.test(body)) continue;
    return { command: `npm run ${name}`, label: name };
  }
  const deps = { ...(pkg.devDependencies ?? {}), ...(pkg.dependencies ?? {}) };
  if (deps.typescript && fs.existsSync(path.join(root, "tsconfig.json"))) {
    return { command: "npx tsc --noEmit --pretty false", label: "tsc" };
  }
  return null;
}

export function planCheck(workspace, verify) {
  const settings = normalizeVerify(verify);
  if (settings.mode === "off") return null;
  if (settings.mode === "command") {
    return { command: assertCheckCommand(settings.command), label: settings.command };
  }
  return detectCheck(workspace);
}

function stripAnsi(text) {
  return String(text ?? "").replace(/\u001b\[[0-9;]*m/g, "");
}

function relativize(file, root) {
  let value = String(file ?? "").trim().replace(/^["']|["']$/g, "");
  if (!value || value === "stdin") return "";
  const abs = path.isAbsolute(value) ? path.resolve(value) : path.resolve(root, value);
  const rel = path.relative(root, abs);
  if (!rel || rel.startsWith("..") || path.isAbsolute(rel)) return "";
  const slash = rel.replace(/\\/g, "/");
  if (slash.split("/").includes("node_modules")) return "";
  return slash;
}

export function parseDiagnostics(text, workspace) {
  const root = path.resolve(String(workspace ?? "."));
  const items = [];
  let more = false;
  let current = "";
  const push = (file, line, column, message) => {
    const rel = relativize(file, root);
    const note = String(message ?? "").replace(/\s+/g, " ").trim();
    if (!rel || !note) return;
    if (items.length >= 12) {
      more = true;
      return;
    }
    items.push({
      file: rel,
      line: Number(line) || 1,
      column: Number(column) || 1,
      message: note.slice(0, 180),
    });
  };
  for (const raw of stripAnsi(text).split("\n")) {
    const line = raw.replace(/\r$/, "");
    const tsc = line.match(/^(.+?)\((\d+),(\d+)\):\s*error\s+TS\d+:\s*(.+)$/);
    if (tsc) {
      push(tsc[1], tsc[2], tsc[3], tsc[4]);
      current = "";
      continue;
    }
    const dashed = line.match(/^(.+?):(\d+):(\d+)\s+-\s+error\s+\S+:\s*(.+)$/);
    if (dashed && /[\\/.]/.test(dashed[1])) {
      push(dashed[1], dashed[2], dashed[3], dashed[4]);
      current = "";
      continue;
    }
    const unix = line.match(/^(.+?):(\d+):(\d+):\s+(.+)$/);
    if (unix && /[\\/.]/.test(unix[1]) && !/^\d+$/.test(unix[1])) {
      push(unix[1], unix[2], unix[3], unix[4]);
      current = "";
      continue;
    }
    if (!/^\s/.test(line) && /[\\/]|\.\w+$/.test(line.trim()) && !line.includes(": error")) {
      current = line.trim();
      continue;
    }
    const stylish = line.match(/^\s+(\d+):(\d+)\s+error\s+(.+?)\s{2,}\S+\s*$/);
    if (stylish && current) push(current, stylish[1], stylish[2], stylish[3]);
  }
  return { items, more };
}

function tail(text, max = 4000) {
  const value = stripAnsi(text).trim();
  if (value.length <= max) return value;
  return `…\n${value.slice(value.length - max)}`;
}

function report({ state, label, summary, items = [], detail, context }) {
  return { state, label, summary, items, detail, context };
}

export function assessOutput(spec, result, workspace) {
  const label = spec?.label || "验收";
  if (result?.aborted) {
    const error = new Error("已停止");
    error.name = "AbortError";
    throw error;
  }
  if (result?.timedOut) {
    return report({
      state: "error",
      label,
      summary: "超过 120 秒",
      detail: "验收超过 120 秒，先停了。",
      context: `验收（${label}）超过 120 秒，没有跑完。不要把它当成类型错误。`,
    });
  }
  if (result?.error) {
    return report({
      state: "error",
      label,
      summary: "没有跑起来",
      detail: result.out || "验收没有跑起来。",
      context: `验收（${label}）没有跑起来：${result.out || "未知原因"}`,
    });
  }
  if (result?.code === 0) {
    return report({
      state: "pass",
      label,
      summary: "通过",
      detail: tail(result.out, 1200) || "通过",
      context: `验收（${label}）通过。`,
    });
  }
  const parsed = parseDiagnostics(result?.out ?? "", workspace);
  const count = parsed.items.length;
  const summary = count ? (parsed.more ? `${count} 处，后面还有` : `${count} 处`) : `退出 ${result?.code ?? "?"}`;
  const lines = parsed.items.map((item) => `- ${item.file}:${item.line} ${item.message}`);
  const listed = lines.length ? `\n${lines.join("\n")}` : `\n${tail(result?.out ?? "", 1200) || "没有解析出文件和行号。"}`;
  return report({
    state: "fail",
    label,
    summary,
    items: parsed.items,
    detail: tail(result?.out ?? "") || summary,
    context: `验收（${label}）没过。按这些位置改，改完会再验一次。${listed}`,
  });
}

function spawnCheck(command, cwd, signal) {
  return new Promise((resolve) => {
    const child = spawn(command, {
      cwd,
      shell: true,
      windowsHide: true,
      env: sandboxEnv(),
    });
    let bytes = 0;
    const chunks = [];
    let dropped = false;
    const take = (chunk) => {
      if (bytes >= OUTPUT_LIMIT) {
        dropped = true;
        return;
      }
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      bytes += buf.length;
      chunks.push(buf);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    let settled = false;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, TIMEOUT_MS);
    const onAbort = () => child.kill();
    if (signal?.aborted) child.kill();
    else signal?.addEventListener("abort", onAbort, { once: true });
    const finish = (value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      resolve(value);
    };
    child.on("error", (error) => finish({ code: null, out: error.message, error: true }));
    child.on("close", (code) => {
      const text = Buffer.concat(chunks).toString("utf8");
      finish({
        code,
        out: dropped ? `${text}\n…（输出过长，后面省略了）` : text,
        timedOut,
        aborted: Boolean(signal?.aborted),
        error: false,
      });
    });
  });
}

export async function runPlanned(spec, workspace, signal) {
  if (signal?.aborted) {
    const error = new Error("已停止");
    error.name = "AbortError";
    throw error;
  }
  const result = await spawnCheck(spec.command, workspace, signal);
  return assessOutput(spec, result, workspace);
}

export async function checkWrite(workspace, verify, signal, onStart) {
  let planned;
  try {
    planned = planCheck(workspace, verify);
  } catch (error) {
    const message = error instanceof Error ? error.message : "验收命令不能用。";
    return report({
      state: "error",
      label: "验收",
      summary: "命令不能用",
      detail: message,
      context: `验收没有跑起来：${message}`,
    });
  }
  if (!planned) return null;
  onStart?.({ state: "running", label: planned.label, summary: "正在验收", items: [] });
  return runPlanned(planned, workspace, signal);
}
