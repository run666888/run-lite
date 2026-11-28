import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// 项目记忆：和 Claude Code / Codex / DSH 一样，从工作区往上找 AGENTS.md / ARCA.md，
// 每层都可以写自己的约定；最近的一层排在最后，权重最高。文件改了会按 mtime 重新读。
const FILE_NAMES = ["AGENTS.md", "ARCA.md"];
const GLOBAL_FILE = path.join(os.homedir(), ".arca", "AGENTS.md");
const MAX_PER_FILE = 12_000;
const MAX_TOTAL = 24_000;

const cache = new Map();

function readInstruction(file) {
  try {
    const stat = fs.statSync(file);
    if (!stat.isFile()) return "";
    const hit = cache.get(file);
    if (hit && hit.mtime === stat.mtimeMs) return hit.text;
    const text = fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n").trim();
    const clipped = text.length > MAX_PER_FILE ? `${text.slice(0, MAX_PER_FILE)}\n…（超长已截断）` : text;
    cache.set(file, { mtime: stat.mtimeMs, text: clipped });
    return clipped;
  } catch {
    return "";
  }
}

function ancestors(dir) {
  const list = [];
  let current = path.resolve(dir || ".");
  for (let depth = 0; depth < 12; depth += 1) {
    list.push(current);
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return list.reverse();
}

// 返回 { block, files, chars }。block 为空串表示没有记忆文件。
export function projectMemory(workspace, extraDirs = []) {
  const dirs = ancestors(workspace);
  for (const extra of extraDirs) {
    const resolved = path.resolve(extra || ".");
    if (!dirs.includes(resolved)) dirs.push(resolved);
  }
  const files = [];
  let total = 0;
  const push = (file, label) => {
    const text = readInstruction(file);
    if (!text) return;
    if (total + text.length > MAX_TOTAL) return;
    total += text.length;
    files.push({ file, label, text });
  };

  push(GLOBAL_FILE, "全局");
  for (const dir of dirs) {
    for (const name of FILE_NAMES) push(path.join(dir, name), path.relative(workspace || dir, path.join(dir, name)) || name);
    push(path.join(dir, ".arca", "AGENTS.md"), path.join(path.relative(workspace || dir, dir) || ".", ".arca", "AGENTS.md"));
  }

  if (!files.length) return { block: "", files: [], chars: 0 };
  const parts = ["## 项目记忆", "下面这些是仓库里维护的约定，和用户的话一起遵守；和用户当前指令冲突时以用户为准。"];
  for (const item of files) {
    parts.push(`### ${item.label}\n${item.text}`);
  }
  return { block: parts.join("\n\n"), files: files.map((item) => item.file), chars: total };
}

// 给子智能体用的紧凑版：只给文件清单和内容，不带标题层级。
export function projectMemoryBrief(workspace) {
  const memory = projectMemory(workspace);
  if (!memory.files.length) return "";
  return `项目记忆：\n${memory.block.replace(/^## 项目记忆\n\n?/, "")}`;
}
