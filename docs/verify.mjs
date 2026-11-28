// 文档自检：行号是否越界、快照 SHA 是否漂移、按钮统计是否对得上。
// 用法：node docs/verify.mjs [--verbose]
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const root = path.resolve(import.meta.dirname, "..");
const verbose = process.argv.includes("--verbose");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const exists = (rel) => fs.existsSync(path.join(root, rel));
const countLines = (rel) => read(rel).split("\n").length;
const sha16 = (rel) => crypto.createHash("sha256").update(fs.readFileSync(path.join(root, rel))).digest("hex").slice(0, 16);

const problems = [];
const notes = [];

// ---- 1. 技术文档里的 文件:行号 ----
const doc = read("docs/技术文档.md");
const refs = new Map();
for (const m of doc.matchAll(/([\w./-]+\.(?:mjs|tsx|ts|cjs)):(\d+)/g)) {
  const key = `${m[1]}:${m[2]}`;
  refs.set(key, (refs.get(key) ?? 0) + 1);
}
const resolve = (file) => {
  if (file.includes("/")) return exists(file) ? file : "";
  for (const dir of ["runtime", "shell/src", "desktop"]) {
    if (exists(`${dir}/${file}`)) return `${dir}/${file}`;
  }
  return "";
};
let checked = 0;
for (const key of refs.keys()) {
  const at = key.lastIndexOf(":");
  const file = resolve(key.slice(0, at));
  const line = Number(key.slice(at + 1));
  if (!file) {
    problems.push(`找不到文件：${key}`);
    continue;
  }
  const total = countLines(file);
  checked += 1;
  if (!Number.isFinite(line) || line < 1 || line > total) {
    problems.push(`行号越界：${key}（${file} 共 ${total} 行）`);
  } else if (verbose) {
    notes.push(`ok ${key} -> ${file}:${line}/${total}`);
  }
}

// ---- 2. line-index 快照 SHA ----
const index = read("docs/line-index.md");
const snap = new Map();
for (const m of index.matchAll(/\| `([^`]+)` \| (\d+) \| (\d+) \| `([0-9a-f]{16})` \|/g)) {
  snap.set(m[1], { lines: Number(m[2]), bytes: Number(m[3]), sha: m[4] });
}
for (const [file, recorded] of snap) {
  if (!exists(file)) {
    problems.push(`快照文件不存在：${file}`);
    continue;
  }
  const now = sha16(file);
  if (now !== recorded.sha) {
    problems.push(`快照已漂移：${file}（记录 ${recorded.sha}，当前 ${now}）`);
  }
  const lines = countLines(file);
  if (lines !== recorded.lines) {
    problems.push(`行数已变：${file}（记录 ${recorded.lines}，当前 ${lines}）`);
  }
}

// ---- 3. buttons 统计 ----
const buttons = read("docs/buttons.md");
const byFile = new Map();
for (const m of buttons.matchAll(/^\| `shell\/src\/([^`:]+):\d+-\d+` \|/gm)) {
  byFile.set(m[1], (byFile.get(m[1]) ?? 0) + 1);
}
const actualByFile = new Map();
for (const file of fs.readdirSync(path.join(root, "shell/src"))) {
  if (!file.endsWith(".tsx")) continue;
  const n = (read(`shell/src/${file}`).match(/<button\b/g) ?? []).length;
  if (n) actualByFile.set(file, n);
}
const listed = [...byFile.values()].reduce((a, b) => a + b, 0);
const actual = [...actualByFile.values()].reduce((a, b) => a + b, 0);
if (listed !== actual) problems.push(`按钮数不一致：buttons.md ${listed}，源码 ${actual}`);
for (const [file, n] of actualByFile) {
  const doc = byFile.get(file) ?? 0;
  if (doc !== n) problems.push(`按钮分布不一致：${file}（buttons.md ${doc}，源码 ${n}）`);
}

// ---- 输出 ----
console.log(`检查 ${checked} 处行号引用，${snap.size} 个快照文件，${actual} 个按钮。`);
if (verbose) console.log(notes.join("\n"));
if (problems.length) {
  console.log(`\n发现 ${problems.length} 个问题：`);
  for (const item of problems) console.log(`- ${item}`);
  process.exitCode = 1;
} else {
  console.log("文档与源码一致。");
}
