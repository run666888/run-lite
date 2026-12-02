import fs from "node:fs";
import path from "node:path";
import { checkCommand, normalizeSandbox } from "./sandbox.mjs";

// .arca/hooks.json 的 afterEdit：写入或替换成功后跑，失败只记进工具结果，不把文件改回去。
export function readHookCommands(workspace) {
  try {
    const data = JSON.parse(fs.readFileSync(path.join(workspace, ".arca", "hooks.json"), "utf8"));
    const raw = data?.afterEdit;
    const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
    return list.map((item) => String(item ?? "").trim()).filter(Boolean).slice(0, 3);
  } catch {
    return [];
  }
}

function quoteFile(rel) {
  const norm = String(rel ?? "").replace(/\\/g, "/");
  if (/[\s'"]/.test(norm)) return `'${norm.replace(/'/g, "''")}'`;
  return norm;
}

export async function runAfterEdit(workspace, rel, sandbox) {
  const stored = String(rel ?? "").replace(/\\/g, "/");
  if (!stored || stored === ".arca" || stored.startsWith(".arca/")) return "";
  const commands = readHookCommands(workspace);
  if (!commands.length) return "";
  const { assertCommandInside, runSandboxed } = await import("./tools.mjs");
  const root = fs.realpathSync(path.resolve(workspace));
  const rules = normalizeSandbox(sandbox);
  const notes = [];
  for (const command of commands) {
    const filled = command.replaceAll("{file}", quoteFile(stored));
    try {
      assertCommandInside(filled, root);
      const verdict = checkCommand(filled, rules);
      if (!verdict.ok) {
        notes.push(`编辑后钩子被拦住：${verdict.reason}`);
        continue;
      }
      const output = await runSandboxed(filled, root, { ...rules, timeoutMs: 12_000, outputBytes: 32 * 1024 });
      const text = String(output.out ?? "").trim() || "没有输出。";
      if (output.code !== 0) notes.push(`编辑后钩子退出 ${output.code}：${filled}\n${text}`);
      else notes.push(`编辑后钩子已跑：${filled}\n${text}`);
    } catch (error) {
      notes.push(`编辑后钩子没有跑完：${error instanceof Error ? error.message : "失败"}`);
    }
  }
  return notes.join("\n\n").slice(0, 4000);
}
