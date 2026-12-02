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
    const here = path.relative(workspace || dir, dir) || ".";
    push(path.join(dir, ".arca", "AGENTS.md"), path.join(here, ".arca", "AGENTS.md"));
    push(path.join(dir, ".arca", "MEMORY.md"), path.join(here, ".arca", "MEMORY.md"));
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

function parseFront(text) {
  const normalized = String(text ?? "").replace(/\r\n/g, "\n");
  const match = normalized.match(/^---\n([\s\S]*?)\n---\n?/);
  let apply = "";
  const globs = [];
  let body = normalized.trim();
  if (match) {
    body = normalized.slice(match[0].length).trim();
    for (const line of match[1].split("\n")) {
      const split = line.indexOf(":");
      if (split < 0) continue;
      const key = line.slice(0, split).trim();
      const value = line.slice(split + 1).trim();
      if (key === "apply") apply = value;
      if (key === "globs") globs.push(...value.split(",").map((item) => item.trim()).filter(Boolean));
    }
  }
  if (!["always", "auto", "manual"].includes(apply)) apply = globs.length ? "auto" : "always";
  return { apply, globs, body };
}

function globToRegExp(pattern) {
  let source = "";
  let index = 0;
  while (index < pattern.length) {
    if (pattern.startsWith("**/", index)) {
      source += "(?:.*/)?";
      index += 3;
      continue;
    }
    if (pattern.startsWith("**", index)) {
      source += ".*";
      index += 2;
      continue;
    }
    if (pattern[index] === "*") {
      source += "[^/]*";
      index += 1;
      continue;
    }
    source += pattern[index].replace(/[.+^${}()|[\]\\]/g, "\\$&");
    index += 1;
  }
  return new RegExp(`^${source}$`, "i");
}

export function globMatch(glob, rel) {
  const norm = String(rel ?? "").replace(/\\/g, "/").replace(/^\.\//, "");
  let pattern = String(glob ?? "").trim().replace(/\\/g, "/").replace(/^\.\//, "");
  if (!pattern || !norm) return false;
  if (!pattern.includes("/")) pattern = `**/${pattern}`;
  return globToRegExp(pattern).test(norm);
}

function loadRules(workspace) {
  const dir = path.join(workspace || "", ".arca", "rules");
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((name) => name.endsWith(".md")).sort((a, b) => a.localeCompare(b, "zh"));
  } catch {
    return [];
  }
  return names
    .map((name) => {
      const parsed = parseFront(readInstruction(path.join(dir, name)));
      return { name, file: `.arca/rules/${name}`, ...parsed };
    })
    .filter((rule) => rule.body);
}

function hintedPaths(hint) {
  const found = [];
  const re = /(?:@|`)([A-Za-z0-9_./\\-]+\.[A-Za-z0-9]{1,12})/g;
  for (const match of String(hint ?? "").matchAll(re)) found.push(match[1].replace(/\\/g, "/"));
  return found;
}

// always 每次带上，auto 只在这次提到了匹配文件时带上，manual 只留在目录里等模型自己读。
export function rulesBlock(workspace, hint = "") {
  const rules = loadRules(workspace);
  if (!rules.length) return "";
  const paths = hintedPaths(hint);
  const parts = ["\n\n## 规则"];
  let budget = 8000;
  const take = (text) => {
    if (budget <= 0) return;
    const clip = text.length > budget ? `${text.slice(0, budget)}\n…（规则超长已截断）` : text;
    budget -= clip.length;
    parts.push(clip);
  };
  const always = rules.filter((rule) => rule.apply === "always");
  const autos = rules.filter((rule) => rule.apply === "auto");
  const manuals = rules.filter((rule) => rule.apply === "manual");
  if (always.length) {
    parts.push("下面这些每次都要遵守。");
    for (const rule of always) take(`### ${rule.file}\n${rule.body}`);
  }
  const hit = autos.filter((rule) => paths.some((file) => rule.globs.some((glob) => globMatch(glob, file))));
  const pending = autos.filter((rule) => !hit.includes(rule));
  if (hit.length) {
    parts.push("下面这些和这次提到的文件对得上。");
    for (const rule of hit) take(`### ${rule.file}\n${rule.body}`);
  }
  const catalog = [
    ...pending.map((rule) => `${rule.file}（${rule.globs.join("、") || "按文件"}，改到匹配文件时再附上）`),
    ...manuals.map((rule) => `${rule.file}（需要时自己去读）`),
  ];
  if (catalog.length) parts.push(`还没展开的规则：${catalog.join("；")}。`);
  return parts.length > 1 ? parts.join("\n\n") : "";
}

export function rulesForFile(workspace, rel) {
  const rules = loadRules(workspace).filter(
    (rule) => rule.apply === "auto" && rule.globs.some((glob) => globMatch(glob, rel)),
  );
  if (!rules.length) return "";
  const body = rules.map((rule) => `### ${rule.file}\n${rule.body}`).join("\n\n");
  const clip = body.length > 4000 ? `${body.slice(0, 4000)}\n…（规则超长已截断）` : body;
  const shown = String(rel).replace(/\\/g, "/");
  return `改 \`${shown}\` 时要遵守这些规则：\n${clip}`;
}

export function appendMemory(workspace, text) {
  const body = String(text ?? "").trim().replace(/\s+/g, " ");
  if (!body) throw new Error("没有要记下的内容。");
  const dir = path.join(workspace, ".arca");
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, "MEMORY.md");
  const line = `- ${new Date().toISOString().slice(0, 10)} ${body.slice(0, 2000)}\n`;
  if (!fs.existsSync(file)) fs.writeFileSync(file, `# 记忆\n\n${line}`, "utf8");
  else fs.appendFileSync(file, line, "utf8");
  cache.delete(file);
  return file;
}
