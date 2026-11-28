import fs from "node:fs";
import path from "node:path";

const SKIP = new Set([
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
]);

function walk(root, out, depth = 0) {
  if (depth > 10 || out.length >= 8000) return;
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (out.length >= 8000) return;
    if (entry.isSymbolicLink() || SKIP.has(entry.name)) continue;
    const full = path.join(root, entry.name);
    if (entry.isDirectory()) walk(full, out, depth + 1);
    else if (entry.isFile()) out.push(full);
  }
}

function globToRegExp(pattern) {
  const normalized = String(pattern)
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.?\//, "")
    .replace(/\/+$/, "");
  let out = "^";
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index];
    if (char === "*") {
      if (normalized[index + 1] === "*") {
        index += 1;
        if (normalized[index + 1] === "/") {
          index += 1;
          out += "(?:.*/)?";
        } else {
          out += ".*";
        }
      } else {
        out += "[^/]*";
      }
    } else if (char === "?") {
      out += "[^/]";
    } else {
      out += char.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  out += "$";
  return new RegExp(out, "i");
}

function relative(root, full) {
  return path.relative(root, full).replace(/\\/g, "/");
}

export const exploreTools = [
  {
    id: "glob",
    name: "查找文件",
    description:
      "按路径模式找工作区里的文件，跳过依赖和构建目录。`*.md` 只匹配当前层，递归用 `**/*.md`；支持 ? 和 *。",
    risk: "read",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "路径模式，例如 **/*.ts 或 runtime/*.mjs。" },
        path: { type: "string", description: "从哪个子目录开始找，默认工作区根目录。" },
      },
      required: ["pattern"],
    },
    planLabel: "查找文件",
    preview(args) {
      return String(args.pattern ?? "").slice(0, 80);
    },
    run(args, config) {
      const pattern = String(args.pattern ?? "").trim();
      if (!pattern) throw new Error("请给出一个路径模式。");
      const base = String(args.path ?? "").trim();
      const root = path.resolve(config.workspace);
      const start = base ? path.resolve(root, base) : root;
      const lowered = (value) => value.toLowerCase();
      // 用「根 + 分隔符」比较，避免 D:\curfirst-evil 这种同前缀目录被误判成工作区内。
      if (lowered(start) !== lowered(root) && !lowered(start).startsWith(lowered(root) + path.sep)) {
        throw new Error("只能在工作区里找。");
      }
      if (!fs.existsSync(start) || !fs.statSync(start).isDirectory()) throw new Error("这个开始目录不在。");
      const regex = globToRegExp(pattern);
      const files = [];
      walk(start, files);
      const matches = files
        .map((full) => relative(root, full))
        .filter((rel) => regex.test(rel))
        .sort((a, b) => a.localeCompare(b, "zh"))
        .slice(0, 200);
      const lines = matches.length > 0 ? matches.join("\n") : "（没有匹配）";
      return {
        summary: `${matches.length} 个文件 · ${pattern.slice(0, 40)}`,
        context: `工具「查找文件」的结果：${pattern}\n${lines}`,
        speech: matches.length > 0 ? `找到 ${matches.length} 个：\n${matches.slice(0, 30).join("\n")}` : `没有找到匹配 ${pattern} 的文件。`,
        detail: lines,
      };
    },
  },
  {
    id: "grep",
    name: "内容检索",
    description:
      "在工作区文本文件里按正则或字面检索，返回文件、行号和整行内容。比「搜索文本」更细，适合定位代码。",
    risk: "read",
    parameters: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "要找的内容，可以写正则；写普通文字也可以。" },
        glob: { type: "string", description: "只看匹配这个路径模式的文件，例如 **/*.ts。" },
        ignore_case: { type: "boolean", description: "是否忽略大小写，默认不忽略。" },
        limit: { type: "number", description: "最多返回多少处，1 到 100，默认 60。" },
      },
      required: ["pattern"],
    },
    planLabel: "内容检索",
    preview(args) {
      return String(args.pattern ?? "").slice(0, 80);
    },
    run(args, config) {
      const source = String(args.pattern ?? "").trim();
      if (source.length < 2) throw new Error("检索词至少 2 个字符。");
      let regex;
      try {
        regex = new RegExp(source, args.ignore_case ? "i" : "");
      } catch {
        regex = new RegExp(source.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), args.ignore_case ? "i" : "");
      }
      const limit = Math.min(Math.max(Number(args.limit) || 60, 1), 100);
      const filter = args.glob ? globToRegExp(args.glob) : null;
      const root = path.resolve(config.workspace);
      const files = [];
      walk(root, files);
      const matches = [];
      let scanned = 0;
      let matchedFiles = 0;
      for (const full of files) {
        if (matches.length >= limit) break;
        const rel = relative(root, full);
        if (filter && !filter.test(rel)) continue;
        let stat;
        try {
          stat = fs.statSync(full);
        } catch {
          continue;
        }
        if (!stat.isFile() || stat.size > 400_000) continue;
        let buffer;
        try {
          buffer = fs.readFileSync(full);
        } catch {
          continue;
        }
        if (buffer.subarray(0, 2000).includes(0)) continue;
        scanned += 1;
        let fileHit = false;
        const lines = buffer.toString("utf8").split(/\r?\n/);
        for (let index = 0; index < lines.length; index += 1) {
          if (matches.length >= limit) break;
          const line = lines[index];
          regex.lastIndex = 0;
          if (!regex.test(line)) continue;
          if (!fileHit) {
            matchedFiles += 1;
            fileHit = true;
          }
          matches.push(`${rel}:${index + 1}: ${line.trim().slice(0, 200)}`);
        }
      }
      const text = matches.length > 0 ? matches.join("\n") : "（没有匹配）";
      return {
        summary: `${matches.length} 处 · ${matchedFiles} 个文件`,
        context: `工具「内容检索」的结果：${source}\n扫描 ${scanned} 个文件。\n${text}`,
        speech: matches.length > 0 ? `找到 ${matches.length} 处：\n${matches.slice(0, 20).join("\n")}` : `没有找到「${source}」。`,
        detail: text,
      };
    },
  },
];
