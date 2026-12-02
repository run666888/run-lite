import fs from "node:fs";
import path from "node:path";

const skipDirs = new Set(["node_modules", ".git", "dist", "build", ".vite", ".next", "out", "target", "coverage", ".arca"]);
const CODE = /\.(tsx?|jsx?|mjs|cjs|py|go|rs|java|cs|cpp|cc|cxx|c|h|hpp|rb|php|kt|swift|vue|svelte)$/i;

const RULES = [
  {
    test: /\.(tsx?|jsx?|mjs|cjs|vue|svelte)$/i,
    rules: [
      ["function", /^(?:export\s+)?(?:default\s+)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)/],
      ["class", /^(?:export\s+)?(?:default\s+)?class\s+([A-Za-z_$][\w$]*)/],
      ["type", /^(?:export\s+)?(?:interface|type|enum)\s+([A-Za-z_$][\w$]*)/],
      ["const", /^(?:export\s+)?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/],
    ],
  },
  {
    test: /\.py$/i,
    rules: [
      ["function", /^(?:async\s+)?def\s+([A-Za-z_][\w]*)/],
      ["class", /^class\s+([A-Za-z_][\w]*)/],
    ],
  },
  {
    test: /\.go$/i,
    rules: [
      ["function", /^func\s+(?:\([^)]*\)\s*)?([A-Za-z_][\w]*)/],
      ["type", /^type\s+([A-Za-z_][\w]*)/],
    ],
  },
  {
    test: /\.rs$/i,
    rules: [
      ["function", /^(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_][\w]*)/],
      ["type", /^(?:pub(?:\([^)]*\))?\s+)?(?:struct|enum|trait|type)\s+([A-Za-z_][\w]*)/],
    ],
  },
  {
    test: /\.(java|cs|kt)$/i,
    rules: [
      ["class", /^(?:public\s+|private\s+|protected\s+)?(?:abstract\s+|static\s+)?(?:class|interface|enum)\s+([A-Za-z_][\w]*)/],
      ["function", /^(?:public\s+|private\s+|protected\s+)?(?:static\s+)?(?:[\w<>[\],\s]+)\s+([A-Za-z_][\w]*)\s*\(/],
    ],
  },
];

function walk(dir, files, depth) {
  if (depth > 8 || files.length >= 1500) return;
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (files.length >= 1500) return;
    if (entry.isSymbolicLink() || skipDirs.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, files, depth + 1);
    else if (entry.isFile() && CODE.test(entry.name)) files.push(full);
  }
}

function namesEqual(found, query, folded) {
  return folded ? found.toLowerCase() === query.toLowerCase() : found === query;
}

function hasWord(line, name) {
  const hay = line;
  const needle = name;
  let from = 0;
  while (from <= hay.length) {
    const at = hay.toLowerCase().indexOf(needle.toLowerCase(), from);
    if (at < 0) return false;
    const before = at === 0 ? "" : hay[at - 1];
    const after = hay[at + needle.length] ?? "";
    const sameCase = hay.slice(at, at + needle.length) === needle || needle === needle.toLowerCase();
    if (sameCase && !/[\w$]/.test(before) && !/[\w$]/.test(after)) return true;
    from = at + Math.max(1, needle.length);
  }
  return false;
}

function kindAt(file, line, query, folded) {
  const trimmed = line.trim();
  const group = RULES.find((item) => item.test.test(file));
  if (!group) return "";
  for (const [kind, pattern] of group.rules) {
    const found = trimmed.match(pattern)?.[1];
    if (found && namesEqual(found, query, folded)) return kind;
  }
  return "";
}

export function searchSymbols(workspace, query) {
  const name = String(query ?? "").trim();
  if (name.length < 2) throw new Error("符号名至少 2 个字符。");
  if (name.length > 80) throw new Error("符号名太长。");
  const root = path.resolve(workspace);
  const files = [];
  walk(root, files, 0);
  const folded = name === name.toLowerCase();
  const defs = [];
  const refs = [];
  for (const file of files) {
    let stat;
    try {
      stat = fs.statSync(file);
    } catch {
      continue;
    }
    if (!stat.isFile() || stat.size > 400_000) continue;
    let buffer;
    try {
      buffer = fs.readFileSync(file);
    } catch {
      continue;
    }
    if (buffer.subarray(0, 2000).includes(0)) continue;
    const lines = buffer.toString("utf8").split(/\r?\n/);
    const rel = path.relative(root, file).replace(/\\/g, "/");
    for (let index = 0; index < lines.length; index += 1) {
      const line = lines[index];
      if (!hasWord(line, name)) continue;
      const kind = kindAt(file, line, name, folded);
      const row = `${rel}:${index + 1}: ${line.trim().slice(0, 160)}`;
      if (kind) {
        if (defs.length < 30) defs.push(`${kind} ${row}`);
      } else if (refs.length < 40) refs.push(row);
    }
  }
  return { query: name, defs, refs };
}

export function formatSymbols(found) {
  if (!found.defs.length && !found.refs.length) return `没有找到符号「${found.query}」。`;
  const parts = [`符号「${found.query}」：定义 ${found.defs.length} 处，引用 ${found.refs.length} 处。`];
  if (found.defs.length) parts.push(`定义\n${found.defs.join("\n")}`);
  if (found.refs.length) parts.push(`引用\n${found.refs.join("\n")}`);
  return parts.join("\n\n");
}
