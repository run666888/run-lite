// 一条命令查清「为什么应用起不来 / 为什么回答老被打断」。
// 只读，不改任何东西；有 FAIL 时退出码 1。
//   npm run doctor
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const results = [];

function add(level, title, detail = "") {
  results.push({ level, title, detail });
}

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

function dataDir() {
  return process.env.ARCA_DATA || path.join(ROOT, "data");
}

function port() {
  if (process.env.ARCA_PORT) return Number(process.env.ARCA_PORT);
  const config = readJson(path.join(dataDir(), "config.json"));
  const value = Number(config?.port);
  return Number.isFinite(value) && value > 0 ? value : 3871;
}

// ---------- 1. 关键文件 ----------
const REQUIRED = [
  "runtime/server.mjs",
  "runtime/detail-clamp.mjs",
  "runtime/retain.mjs",
  "runtime/providers.mjs",
  "desktop/main.mjs",
  "desktop/hot-rules.mjs",
  "desktop/preload.cjs",
  "shell/src/motion.css",
  "docs/中断排查.md",
  "docs/apple-motion.md",
  "docs/技术文档.md",
];
const missing = REQUIRED.filter((rel) => !fs.existsSync(path.join(ROOT, rel)));
if (missing.length) add("fail", "关键文件", `缺少 ${missing.join("、")}`);
else add("ok", "关键文件", `${REQUIRED.length} 个都在`);

// ---------- 2. 相对 import 是否都能解析 ----------
function walk(dir, out = []) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (entry.name === "node_modules" || entry.name.startsWith(".")) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (/\.(mjs|cjs|js)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const brokenImports = [];
for (const file of [...walk(path.join(ROOT, "runtime")), ...walk(path.join(ROOT, "desktop")), ...walk(path.join(ROOT, "scripts"))]) {
  const text = fs.readFileSync(file, "utf8");
  for (const match of text.matchAll(/from\s+"(\.[^"]+)"/g)) {
    const target = path.resolve(path.dirname(file), match[1]);
    if (!fs.existsSync(target)) brokenImports.push(`${path.relative(ROOT, file)} → ${match[1]}`);
  }
}
if (brokenImports.length) add("fail", "import 自检", `断链 ${brokenImports.join("；")}`);
else add("ok", "import 自检", "相对 import 全部指向存在的文件");

// ---------- 3. npm scripts 与它们指向的文件 ----------
const pkg = readJson(path.join(ROOT, "package.json")) || {};
const scripts = pkg.scripts || {};
const scriptProblems = [];
for (const name of ["test", "doctor", "runtime", "build", "package"]) {
  if (!scripts[name]) scriptProblems.push(`缺 script: ${name}`);
}
for (const [name, command] of Object.entries(scripts)) {
  for (const match of String(command).matchAll(/node\s+(scripts\/[\w.-]+\.mjs)/g)) {
    if (!fs.existsSync(path.join(ROOT, match[1]))) scriptProblems.push(`${name} 指向不存在的 ${match[1]}`);
  }
}
if (scriptProblems.length) add("fail", "npm scripts", scriptProblems.join("；"));
else add("ok", "npm scripts", `${Object.keys(scripts).length} 条，引用都在`);

// ---------- 4. 打包清单 ----------
const buildFiles = pkg.build?.files || [];
const buildProblems = [];
for (const entry of buildFiles) {
  if (entry.includes("*")) continue; // glob 交给 electron-builder，这里只查具体文件
  if (!fs.existsSync(path.join(ROOT, entry))) buildProblems.push(entry);
}
if (!buildFiles.includes("desktop/hot-rules.mjs")) buildProblems.push("build.files 缺 desktop/hot-rules.mjs");
if (buildProblems.length) add("fail", "打包清单", buildProblems.join("、"));
else add("ok", "打包清单", `${buildFiles.length} 条，hot-rules 在列`);

// ---------- 5. 桌面进程 ----------
let electronCount = 0;
try {
  const out = execFileSync("tasklist", ["/FI", "IMAGENAME eq electron.exe", "/NH"], { encoding: "utf8" });
  electronCount = out.split("\n").filter((line) => /electron\.exe/i.test(line)).length;
} catch {
  electronCount = 0;
}
if (electronCount === 0) add("warn", "桌面进程", "没在跑（只看界面时正常）");
else add("ok", "桌面进程", `${electronCount} 个 electron 进程`);

// ---------- 6. 运行时 /health ----------
const activePort = port();
let health = null;
try {
  const response = await fetch(`http://127.0.0.1:${activePort}/health`, { signal: AbortSignal.timeout(2_000) });
  health = await response.json();
} catch {
  health = null;
}
if (!health) add("fail", "运行时 /health", `端口 ${activePort} 没有响应，运行时可能没起来`);
else if (!("busy" in health)) add("fail", "运行时 /health", "返回里没有 busy 字段，跑的是旧代码");
else if (!health.ok) add("fail", "运行时 /health", `ok=${health.ok}，运行时状态异常`);
else add("ok", "运行时 /health", `port ${activePort}，busy=${health.busy}`);

// ---------- 6c. 改过的运行时代码是否还没生效 ----------
let staleRuntime = false;
// 热重载要等回合结束，常出现「改了却没生效」；这里直接比 mtime 和进程启动时间。
if (health?.ok) {
  if (!health.startedAt) {
    add("warn", "代码生效", "/health 没有 startedAt，跑的是旧代码，重启一次才能查这项");
  } else {
    const fresh = walk(path.join(ROOT, "runtime"))
      .filter((file) => file.endsWith(".mjs"))
      .map((file) => {
        try {
          return { file, mtime: fs.statSync(file).mtimeMs };
        } catch {
          return null;
        }
      })
      .filter((entry) => entry && entry.mtime > health.startedAt);
    if (fresh.length) {
      staleRuntime = true;
      const names = fresh
        .sort((a, b) => b.mtime - a.mtime)
        .slice(0, 3)
        .map((entry) => path.relative(ROOT, entry.file));
      add(
        "warn",
        "代码生效",
        `${fresh.length} 个 runtime 文件在进程启动后改过（${names.join("、")}）：这一轮跑完后热重载会自动重启，或手动重启一次`,
      );
    } else {
      add("ok", "代码生效", "runtime 下没有比进程启动更新的文件");
    }
  }
}

// ---------- 6b. 上下文面板的数据源 ----------
// 面板靠 GET /engine 的 stats 字段；这里断了界面会显示 0 token，看着像引擎没干活。
let engineBrief = null;
if (health?.ok) {
  try {
    const response = await fetch(`http://127.0.0.1:${activePort}/engine`, { signal: AbortSignal.timeout(3_000) });
    const payload = await response.json();
    engineBrief = payload?.stats ?? payload?.bili ?? null;
    if (!engineBrief) add("fail", "上下文面板", "/engine 没带 stats 字段，面板会一直显示 0 token");
    else if (!engineBrief.contextTokens) add("warn", "上下文面板", "stats 全零：当前会话还没调过模型，或短号没对上");
    else
      add(
        "ok",
        "上下文面板",
        `${engineBrief.contextTokens} token / ${engineBrief.blocks ?? 0} 块 / 命中 ${engineBrief.cacheHitPct ?? "-"}%`,
      );
  } catch {
    add("warn", "上下文面板", "拿不到 /engine，运行时没起来时查不了这项");
  }
}

// ---------- 7. 界面产物 ----------
function newest(dir) {
  let best = 0;
  for (const file of walk(dir)) {
    try {
      best = Math.max(best, fs.statSync(file).mtimeMs);
    } catch {
      // 忽略并发删除
    }
  }
  return best;
}
const dist = path.join(ROOT, "shell/dist");
const src = path.join(ROOT, "shell/src");
if (!fs.existsSync(dist)) add("fail", "界面产物", "shell/dist 不存在，先 npm run build");
else {
  const distAt = newest(dist);
  const srcAt = newest(src);
  const fmt = (ms) => new Date(ms).toLocaleString("zh-CN", { hour12: false });
  if (srcAt > distAt) add("warn", "界面产物", `dist 比源码旧（dist ${fmt(distAt)} / src ${fmt(srcAt)}），界面改动没生效`);
  else add("ok", "界面产物", `dist ${fmt(distAt)}，比源码新`);
}

// ---------- 7b. 前端错误通道 ----------
// EventSource 自己断线时也派发 error，这种事件没有 data；被当成业务错误就只剩「运行失败」。
const apiText = (() => {
  try {
    return fs.readFileSync(path.join(ROOT, "shell/src/api.ts"), "utf8");
  } catch {
    return "";
  }
})();
const appText = (() => {
  try {
    return fs.readFileSync(path.join(ROOT, "shell/src/App.tsx"), "utf8");
  } catch {
    return "";
  }
})();
const transportGuard = apiText.includes('typeof raw !== "string"');
const emptyGuard = /Object\.keys\(data\)\.length === 0/.test(appText);
if (transportGuard && emptyGuard) add("ok", "错误通道", "连接层的 error 不冒充运行失败，空 payload 已兜底");
else {
  const gaps = [];
  if (!transportGuard) gaps.push("api.ts 少了连接层守卫");
  if (!emptyGuard) gaps.push("App.tsx 少了空 payload 兜底");
  add("fail", "错误通道", `${gaps.join("；")}：界面会把断线显示成「运行失败」`);
}

// ---------- 8. 热重载守卫 ----------
const logFile = path.join(dataDir(), "electron/launch.log");
let guardLine = -1;
let logLines = [];
try {
  logLines = fs.readFileSync(logFile, "utf8").split(/\r?\n/);
} catch {
  logLines = [];
}
for (let i = logLines.length - 1; i >= 0; i--) {
  if (logLines[i].includes("hot guard v2 已装载")) {
    guardLine = i;
    break;
  }
}
const logSize = (() => {
  try {
    return fs.statSync(logFile).size;
  } catch {
    return 0;
  }
})();
if (!logLines.length) add("warn", "热重载守卫", "没有 launch.log，应用还没启动过");
else if (logSize > 2 * 1024 * 1024) add("warn", "launch.log 体积", `${(logSize / 1024 / 1024).toFixed(1)} MB，旧版本没有轮转，可以删掉`);
else if (guardLine < 0) add("fail", "热重载守卫", "日志里没有装载记录，跑的是旧守卫");
else {
  const after = logLines.slice(guardLine + 1);
  const noisy = after.filter((line) => /watch .*(\.test\.mjs|\.arca-tmp|\.tmp|\.bak|\.log)/.test(line)).length;
  const reloads = after.filter((line) => line.includes("hot reload runtime")).length;
  const stamp = logLines[guardLine].split(" ")[0];
  const detail = `${stamp} 起，测试/临时文件触发 ${noisy} 次，热重载 ${reloads} 次`;
  // 主进程的改动只有重启才生效：main.mjs 比装载行新，说明跑的仍是上一版代码
  const mainAt = (() => {
    try {
      return fs.statSync(path.join(ROOT, "desktop/main.mjs")).mtimeMs;
    } catch {
      return 0;
    }
  })();
  const guardAt = Date.parse(stamp);
  const stale = mainAt && guardAt && mainAt > guardAt + 2000;
  if (noisy > 0) add("warn", "热重载守卫", detail + "（应过滤测试文件）");
  else if (stale) add("warn", "热重载守卫", `main.mjs 改于 ${new Date(mainAt).toLocaleString("zh-CN", { hour12: false })}，晚于装载时间，重启一次才生效`);
  else if (reloads > 0) add("warn", "热重载守卫", detail + "（保存源码后重启属正常）");
  else add("ok", "热重载守卫", detail);
}

// ---------- 9. 会话警告 ----------
const sessions = readJson(path.join(dataDir(), "sessions.json"));
const list = Array.isArray(sessions?.sessions) ? sessions.sessions : Array.isArray(sessions) ? sessions : [];
let warnings = 0;
for (const session of list) {
  const items = Array.isArray(session?.warnings) ? session.warnings : [];
  warnings += items.filter((item) => String(item?.message ?? item?.text ?? "").includes("上次任务没有跑完")).length;
}
if (warnings === 0) add("ok", "会话警告", "没有「上次任务没有跑完」的记录");
else add("warn", "会话警告", `${warnings} 条历史中断记录（旧账，不是新故障）`);

// ---------- 9b. 并行会话 ----------
let liveList = null;
try {
  const response = await fetch(`http://127.0.0.1:${activePort}/sessions`, { signal: AbortSignal.timeout(2_000) });
  if (response.ok) liveList = await response.json();
} catch {
  liveList = null;
}
if (Array.isArray(liveList)) {
  const running = liveList.filter((item) => item?.status === "running");
  const label = (item) => `${String(item.title ?? item.id).slice(0, 18)}（${String(item.id).slice(0, 8)}）`;
  if (running.length > 1) {
    add("warn", "并行会话", `${running.length} 个会话同时在跑：${running.map(label).join("、")}。两个窗口改同一个工作区会互相覆盖文件，关掉多余的窗口`);
  } else if (running.length === 1) {
    add("ok", "并行会话", `1 个在跑：${label(running[0])}`);
  } else {
    add("ok", "并行会话", "没有会话在跑");
  }
} else {
  add("warn", "并行会话", "拿不到 /sessions，运行时没起来时查不了这项");
}

// ---------- 9c. 面板数字与引擎口径 ----------
// 引擎托管时面板该显示 bili 的真实用量（几万 token）。两处差一个数量级，
// 说明本地按全文算的估算又覆盖回来了——面板会显示 90% 以上，看着像没压缩。
if (engineBrief?.contextTokens && Array.isArray(liveList) && liveList.length) {
  const candidates = liveList.filter((item) => Number(item?.context?.visibleTokens) > 0);
  const live = candidates.find((item) => item.status === "running") ?? candidates[0];
  if (!live) add("warn", "上下文口径", "会话里还没有面板数据");
  else {
    const shown = Math.round(Number(live.context.visibleTokens) || 0);
    const source = String(live.context.source ?? "");
    const real = Number(engineBrief.contextTokens) || 0;
    const ratio = real > 0 ? shown / real : 0;
    if (ratio >= 3 && (staleRuntime || source === "estimate")) {
      const gap = "面板 " + shown + "，引擎 " + real + "（" + ratio.toFixed(1) + " 倍）";
      // 进程跑的还是改前的代码时这一项必然对不上；别让人以为改坏了。
      if (staleRuntime) add("warn", "上下文口径", gap + "：进程还是旧代码（见「代码生效」），重启后再看");
      else add("warn", "上下文口径", gap + "：这一轮引擎还没回报，面板先显示估算");
    } else if (ratio >= 3) {
      add("fail", "上下文口径", `面板 ${shown}，引擎真实 ${real}（${ratio.toFixed(1)} 倍）：本地估算又覆盖了引擎数字`);
    } else {
      add("ok", "上下文口径", `面板 ${shown} ≈ 引擎 ${real}`);
    }
  }
}

// ---------- 10. 自检测试 ----------
function runTests(args) {
  try {
    const out = execFileSync(process.execPath, ["--test", ...args], { cwd: ROOT, encoding: "utf8", stdio: "pipe" });
    return { ok: true, out };
  } catch (error) {
    return { ok: false, out: `${error.stdout || ""}${error.stderr || ""}` };
  }
}
const importTest = runTests(["runtime/imports.test.mjs"]);
const hotTest = runTests(["runtime/hot-rules.test.mjs"]);
if (importTest.ok && hotTest.ok) add("ok", "自检测试", "import 自检 + 热重载规则 全过");
else {
  const failed = [];
  if (!importTest.ok) failed.push("imports.test.mjs");
  if (!hotTest.ok) failed.push("hot-rules.test.mjs");
  add("fail", "自检测试", `${failed.join("、")} 没过`);
}

// ---------- 11. 数据体积 ----------
function dirSize(dir) {
  let total = 0;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) total += dirSize(full);
    else {
      try {
        total += fs.statSync(full).size;
      } catch {
        // 忽略并发删除
      }
    }
  }
  return total;
}
const dataSize = dirSize(dataDir());
add("ok", "数据目录", `${(dataSize / 1024 / 1024).toFixed(1)} MB（${path.relative(ROOT, dataDir()) || "data"}）`);

// ---------- 输出 ----------
const icon = { ok: "✔", warn: "▲", fail: "✘" };
for (const item of results) {
  console.log(`${icon[item.level]} ${item.title}${item.detail ? `：${item.detail}` : ""}`);
}
const failures = results.filter((item) => item.level === "fail").length;
const warns = results.filter((item) => item.level === "warn").length;
console.log(`\n${results.length} 项：${results.length - failures - warns} ✔ / ${warns} ▲ / ${failures} ✘`);
process.exit(failures ? 1 : 0);
