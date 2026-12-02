import fs from "node:fs";
import { resolveInside } from "./tools.mjs";

const FILE_CAP = 8_000;
const TOTAL_CAP = 20_000;

// 用户消息里的 @路径。只展开工作区里真有的文件和文件夹，展开结果不写回聊天气泡。
export function expandMentions(text, workspace) {
  const source = String(text ?? "");
  if (!workspace || !source.includes("@")) return "";
  const parts = [];
  const seen = new Set();
  let total = 0;
  let count = 0;
  const re = /(^|\s)@([A-Za-z0-9_./\\-]{1,180})/g;
  for (const match of source.matchAll(re)) {
    if (count >= 6 || total >= TOTAL_CAP) break;
    const rel = match[2].replace(/\\/g, "/").replace(/\/+$/, "");
    if (!rel || seen.has(rel) || rel.split("/").includes("..")) continue;
    seen.add(rel);
    let located;
    try {
      located = resolveInside(workspace, rel);
    } catch {
      continue;
    }
    if (!fs.existsSync(located.full)) continue;
    let stat;
    try {
      stat = fs.statSync(located.full);
    } catch {
      continue;
    }
    count += 1;
    if (stat.isDirectory()) {
      let names = [];
      try {
        names = fs
          .readdirSync(located.full)
          .filter((name) => name !== "node_modules" && name !== ".git")
          .slice(0, 40);
      } catch {
        names = [];
      }
      const block = `【@${rel} 是文件夹】\n${names.join("、") || "空的"}`;
      parts.push(block);
      total += block.length;
      continue;
    }
    if (!stat.isFile() || stat.size > 200_000) continue;
    const buffer = fs.readFileSync(located.full);
    if (buffer.subarray(0, 2000).includes(0)) continue;
    let body = buffer.toString("utf8").replace(/^\uFEFF/, "");
    if (body.length > FILE_CAP) body = `${body.slice(0, FILE_CAP)}\n…（其余省略）`;
    const shown = located.rel.replace(/\\/g, "/");
    const block = `【@${shown}】\n${body}`;
    parts.push(block);
    total += block.length;
  }
  if (!parts.length) return "";
  return `用户用 @ 点了这些路径，内容如下：\n\n${parts.join("\n\n")}`.slice(0, TOTAL_CAP);
}
