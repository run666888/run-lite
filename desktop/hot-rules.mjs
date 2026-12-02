// 热重载的过滤规则。
//
// main.mjs 监听整个 runtime/ 目录，但运行时真正加载的只有源码模块：
// 测试文件、编辑器备份、写文件用的 .arca-tmp 临时产物每保存一次都会触发事件，
// 为它们重启运行时等于把正在生成的回答打断。这里把这些文件挡掉，
// 再用目录指纹确认「真的变了」，避免一次保存拆出的 2–4 个事件重复排队。
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";

const SKIP_DIRS = new Set(["node_modules", ".git", ".tmp", ".cache", "__pycache__", "dist", "coverage"]);
const SKIP_SUFFIX = [".test.mjs", ".test.js", ".spec.mjs", ".spec.js", ".tmp", ".bak", ".log", ".swp", "~"];
// replace_text / 编辑器原子写会先落 .arca-tmp 再改名，中间态不该触发重载。
const SKIP_MARK = ".arca-tmp";

/**
 * 一次 fs.watch 事件对应的文件要不要忽略。
 * file 可能是相对路径（Windows 递归监听给的就是相对路径），也可能为空。
 */
export function ignoredHotFile(file) {
  if (!file) return false;
  const text = String(file).replace(/\\/g, "/");
  if (!text) return false;
  if (text.includes(SKIP_MARK)) return true;
  const parts = text.split("/").filter(Boolean);
  for (const part of parts) {
    // "." / ".." 只是路径写法（./server.mjs），不是隐藏文件
    if (part === "." || part === "..") continue;
    if (SKIP_DIRS.has(part)) return true;
    // 隐藏文件与隐藏目录：.DS_Store、.env、.git 之类，改了也不需要重启
    if (part.startsWith(".")) return true;
  }
  const name = parts[parts.length - 1] ?? "";
  if (!name) return false;
  return SKIP_SUFFIX.some((suffix) => name.endsWith(suffix));
}

/**
 * 指纹和上次比有没有变化。没有记录（第一次见）按「变了」处理。
 */
export function changedSince(known, next) {
  return known === undefined || known !== next;
}

/**
 * 目录指纹：只统计未被忽略的文件，按相对路径排序后取 size + mtime 的 sha1。
 * 测试文件改动不改变指纹，源码改动一定改变指纹。
 */
export function treeStamp(dir) {
  const lines = [];
  const walk = (base, rel) => {
    let entries;
    try {
      entries = fs.readdirSync(base, { withFileTypes: true });
    } catch {
      return;
    }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const entry of entries) {
      const nextRel = rel ? `${rel}/${entry.name}` : entry.name;
      if (ignoredHotFile(nextRel)) continue;
      const full = path.join(base, entry.name);
      if (entry.isDirectory()) {
        walk(full, nextRel);
        continue;
      }
      if (!entry.isFile()) continue;
      let stat;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      lines.push(`${nextRel}:${stat.size}:${Math.round(stat.mtimeMs)}`);
    }
  };
  walk(dir, "");
  if (!lines.length) return "";
  return createHash("sha1").update(lines.join("\n")).digest("hex");
}
