// 生成「技术文档」用的行号索引。文件被改动后重跑一次，行号就能对齐。
// 用法：node docs/line-index.mjs > docs/line-index.md
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const root = path.resolve(import.meta.dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");
const lines = (rel) => read(rel).split("\n");
const sha = (rel) => crypto.createHash("sha256").update(fs.readFileSync(path.join(root, rel))).digest("hex");

const targets = [
  "runtime/server.mjs",
  "runtime/tools.mjs",
  "runtime/context.mjs",
  "runtime/explore.mjs",
  "runtime/git.mjs",
  "runtime/tests.mjs",
  "runtime/web.mjs",
  "runtime/providers.mjs",
  "runtime/permissions.mjs",
  "runtime/sandbox.mjs",
  "runtime/plugins.mjs",
  "runtime/qq.mjs",
  "runtime/bili.mjs",
  "runtime/cli.mjs",
  "runtime/memory.mjs",
  "runtime/usage.mjs",
  "shell/src/api.ts",
  "shell/src/App.tsx",
  "shell/src/panels.tsx",
  "shell/src/settings.tsx",
  "shell/src/titlebar.tsx",
  "shell/src/workspace.tsx",
  "shell/src/code.tsx",
  "shell/src/tree.tsx",
  "desktop/main.mjs",
  "desktop/preload.cjs",
];

const out = [];
out.push("# arca 行号索引（自动生成）");
out.push("");
out.push(`生成时间：${new Date().toISOString()}`);
out.push("");
out.push("行号按 `split(\"\\n\")` 计算，从 1 开始。改动源码后运行 `node docs/line-index.mjs > docs/line-index.md` 重新对齐。");
out.push("");
out.push("## 文件快照");
out.push("");
out.push("| 文件 | 行数 | 字节 | SHA256（前 16 位） |");
out.push("| --- | ---: | ---: | --- |");
for (const rel of targets) {
  const full = path.join(root, rel);
  if (!fs.existsSync(full)) continue;
  out.push(`| \`${rel}\` | ${lines(rel).length} | ${fs.statSync(full).size} | \`${sha(rel).slice(0, 16)}\` |`);
}
out.push("");

// ---- HTTP 路由 ----
out.push("## HTTP 路由（runtime/server.mjs）");
out.push("");
out.push("| 行 | 方法 | 路径 |");
out.push("| ---: | --- | --- |");
{
  const ls = lines("runtime/server.mjs");
  const re = /req\.method === "([A-Z]+)"[^)]*url\.pathname === "([^"]+)"/;
  const dyn = /url\.pathname\.match\(\/(.+)\/\)/;
  ls.forEach((line, i) => {
    const m = line.match(re);
    if (m) {
      out.push(`| ${i + 1} | ${m[1]} | \`${m[2]}\` |`);
      return;
    }
    const d = line.match(dyn);
    if (d) out.push(`| ${i + 1} | 动态 | \`${d[1].replace(/\\\//g, "/").replace(/\$/, "")}\` |`);
  });
}
out.push("");

// ---- 工具定义 ----
out.push("## 工具定义");
out.push("");
out.push("| 文件 | 行 | 工具 id | risk |");
out.push("| --- | ---: | --- | --- |");
for (const rel of ["runtime/tools.mjs", "runtime/explore.mjs", "runtime/web.mjs", "runtime/context.mjs", "runtime/git.mjs", "runtime/tests.mjs"]) {
  const ls = lines(rel);
  ls.forEach((line, i) => {
    const m = line.match(/^\s{2,6}id: "([a-z_]+)",\s*$/);
    if (!m) return;
    // 往后找最近的 risk
    let risk = "";
    for (let j = i + 1; j < Math.min(i + 12, ls.length); j += 1) {
      const r = ls[j].match(/risk: "(read|write)"/);
      if (r) { risk = r[1]; break; }
      if (/^\s{2,6}id: "/.test(ls[j])) break;
    }
    out.push(`| \`${rel}\` | ${i + 1} | \`${m[1]}\` | ${risk} |`);
  });
}
out.push("");

// ---- 前端导出组件 ----
out.push("## 前端组件（shell/src）");
out.push("");
out.push("| 文件 | 行 | 导出 |");
out.push("| --- | ---: | --- |");
for (const rel of targets.filter((item) => item.startsWith("shell/src/"))) {
  const ls = lines(rel);
  ls.forEach((line, i) => {
    const m = line.match(/^export function ([A-Za-z0-9_]+)/);
    if (m) out.push(`| \`${rel}\` | ${i + 1} | \`${m[1]}\` |`);
  });
}
out.push("");

// ---- api.ts 导出函数 ----
out.push("## API 客户端（shell/src/api.ts）");
out.push("");
out.push("| 行 | 函数 |");
out.push("| ---: | --- |");
{
  const ls = lines("shell/src/api.ts");
  ls.forEach((line, i) => {
    const m = line.match(/^export (?:async )?function ([A-Za-z0-9_]+)/);
    if (m) out.push(`| ${i + 1} | \`${m[1]}\` |`);
  });
}
out.push("");

// ---- SSE 事件 ----
out.push("## 服务端 SSE 事件（emit 调用）");
out.push("");
out.push("| 行 | 事件 |");
out.push("| ---: | --- |");
{
  const ls = lines("runtime/server.mjs");
  const seen = new Set();
  ls.forEach((line, i) => {
    const m = line.match(/emit\("([a-z]+)"/);
    if (m && !seen.has(m[1])) {
      seen.add(m[1]);
      out.push(`| ${i + 1} | \`${m[1]}\` |`);
    }
  });
}
out.push("");

const output = `${out.join("\n")}\n`;
const outIndex = process.argv.indexOf("--out");
if (outIndex !== -1 && process.argv[outIndex + 1]) {
  fs.writeFileSync(path.resolve(root, process.argv[outIndex + 1]), output, "utf8");
} else {
  process.stdout.write(output);
}
