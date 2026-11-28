// Git 感知：让模型看得见仓库状态、改了什么、历史，也能提交。
// 全部用 spawn("git", [...]) 直接传参数，不经过 shell，避免命令注入。
import { spawn } from "node:child_process";
import { sandboxEnv } from "./sandbox.mjs";
import { resolveInside } from "./tools.mjs";

const LIMIT = 200 * 1024;
const ACTIONS = ["status", "diff", "log", "branch", "show", "commit"];

// diff 的路径参数会被 git 当成选项解析：`--output=C:\x` 能写任意文件、`--no-index` 能读本机任意文件、
// `--ext-diff` 能拉起外部程序。所以先拒绝以 - 开头的值，再用 resolveInside 钉死在工作区里。
export function safeTarget(workspace, raw) {
  const value = String(raw ?? "").trim();
  if (!value) return "";
  if (value.startsWith("-")) {
    throw new Error("路径不能以 - 开头：那会被 git 当成选项（--output / --no-index / --ext-diff）。");
  }
  if (/^[a-zA-Z]:/.test(value) || value.startsWith("\\\\") || value.startsWith("//")) {
    throw new Error("路径要相对工作区，不能用绝对路径或网络路径。");
  }
  const { rel } = resolveInside(workspace, value);
  return rel ? rel.replace(/\\/g, "/") : ".";
}

// 提交前挡一下：.env / 私钥 / 证书不进版本库。.env.example 这类模板放行。
export function secretFiles(statusText) {
  return statusText
    .split("\n")
    .map((line) => line.slice(3).trim())
    .filter(Boolean)
    .map((file) => file.split(" -> ").pop().replace(/^"|"$/g, ""))
    .filter((file) => {
      const base = file.split("/").pop().toLowerCase();
      if (base.startsWith(".env") && !/\.(example|sample|template|dist)$/.test(base)) return true;
      if (/^(id_rsa|id_ed25519|id_ecdsa)(\.|$)/.test(base)) return true;
      return /\.(pem|key|pfx|p12)$/.test(base);
    });
}

function git(args, cwd, timeoutMs = 30_000) {
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn("git", args, { cwd, windowsHide: true, env: sandboxEnv() });
    } catch (error) {
      reject(error);
      return;
    }
    let bytes = 0;
    const chunks = [];
    let dropped = false;
    const take = (chunk) => {
      if (bytes >= LIMIT) {
        dropped = true;
        return;
      }
      bytes += chunk.length;
      chunks.push(chunk);
    };
    child.stdout.on("data", take);
    child.stderr.on("data", take);
    let settled = false;
    const timer = setTimeout(() => child.kill(), timeoutMs);
    const finish = (fn) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      fn();
    };
    child.on("error", (error) => {
      finish(() =>
        reject(
          error && error.code === "ENOENT"
            ? new Error("这台机器上没有找到 git，请先安装 Git 并确认它在 PATH 里。")
            : error,
        ),
      );
    });
    child.on("close", (code) => {
      finish(() => {
        const text = Buffer.concat(chunks).toString("utf8").replace(/\r\n/g, "\n").trim();
        resolve({ code, out: dropped ? `${text}\n…（输出过长，后面省略了）` : text });
      });
    });
  });
}

function trim(text, max = 6000) {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n…（共 ${text.length} 字符，后面省略了）`;
}

function failed(result, what) {
  const output = result.out || "没有任何输出。";
  throw new Error(`${what}失败（退出码 ${result.code}）：\n${output}`);
}

export const gitTool = {
  id: "git",
  name: "版本控制",
  description:
    "查看或提交 git 仓库：status 看当前改动，diff 看具体差异，log 看历史，branch 看分支，show 看最近一次提交，commit 把当前所有改动提交（必须给 message）。只在工作区里操作。",
  risk: "write",
  parameters: {
    type: "object",
    properties: {
      action: {
        type: "string",
        enum: ACTIONS,
        description: "要做的动作：status / diff / log / branch / show / commit。",
      },
      path: { type: "string", description: "diff 时可以只看某个文件或目录（相对工作区）。" },
      message: { type: "string", description: "commit 时的提交说明。" },
      count: { type: "number", description: "log 看几条，默认 10。" },
    },
    required: ["action"],
  },
  planLabel: "版本控制",
  preview(args) {
    const action = String(args.action ?? "").trim();
    if (!ACTIONS.includes(action)) throw new Error(`不支持的 git 动作：${action || "（空）"}`);
    if (action === "commit") return `git commit -m "${String(args.message ?? "").slice(0, 60)}"`;
    if (action === "diff" && args.path) return `git diff ${String(args.path).slice(0, 80)}`;
    return `git ${action}`;
  },
  async run(args, config) {
    const cwd = config.workspace;
    const action = String(args.action ?? "").trim();
    if (!ACTIONS.includes(action)) throw new Error(`不支持的 git 动作：${action || "（空）"}`);

    if (action === "status") {
      const result = await git(["status", "--short", "--branch"], cwd);
      if (result.code !== 0) failed(result, "查看状态");
      const text = result.out || "工作区是干净的，没有未提交的改动。";
      return {
        summary: text.startsWith("##") ? text.split("\n")[0].replace(/^##\s*/, "") : "仓库状态",
        detail: text,
        context: `工具「版本控制」的 status：\n${trim(text)}`,
        speech: text,
      };
    }

    if (action === "diff") {
      const target = safeTarget(cwd, args.path);
      const paths = target ? ["--", target] : [];
      const stat = await git(["diff", "--stat", ...paths], cwd);
      const body = await git(["diff", "--no-color", ...paths], cwd);
      if (body.code !== 0) failed(body, "查看差异");
      const text = [stat.out, body.out].filter(Boolean).join("\n\n") || "没有未提交的差异。";
      return {
        summary: stat.out ? stat.out.split("\n").pop()?.trim() || "有改动" : "没有差异",
        detail: trim(text, 12000),
        context: `工具「版本控制」的 diff：\n${trim(text, 12000)}`,
        speech: trim(text),
      };
    }

    if (action === "log") {
      const count = Math.max(1, Math.min(Number(args.count) || 10, 50));
      const result = await git(["log", "--oneline", "-n", String(count)], cwd);
      if (result.code !== 0) failed(result, "查看历史");
      const text = result.out || "还没有任何提交。";
      return {
        summary: `${count} 条内 ${result.out ? result.out.split("\n").length : 0} 条提交`,
        detail: text,
        context: `工具「版本控制」的 log：\n${text}`,
        speech: text,
      };
    }

    if (action === "branch") {
      const current = await git(["branch", "--show-current"], cwd);
      const all = await git(["branch", "--all", "--no-color"], cwd);
      const text = `当前分支：${current.out || "（游离 HEAD 或没有提交）"}\n${all.out || ""}`.trim();
      return {
        summary: current.out ? `分支 ${current.out}` : "没有分支",
        detail: text,
        context: `工具「版本控制」的 branch：\n${text}`,
        speech: text,
      };
    }

    if (action === "show") {
      const result = await git(["show", "--stat", "--no-color", "--oneline", "HEAD"], cwd);
      if (result.code !== 0) failed(result, "查看最近提交");
      const text = result.out || "没有可显示的提交。";
      return {
        summary: text.split("\n")[0]?.slice(0, 80) || "最近一次提交",
        detail: trim(text),
        context: `工具「版本控制」的 show：\n${trim(text)}`,
        speech: trim(text),
      };
    }

    // commit：先把改动加进暂存区，再提交。
    const message = String(args.message ?? "").trim();
    if (!message) throw new Error("提交需要一句说明（message）。");
    const before = await git(["status", "--short"], cwd);
    if (!before.out) {
      return {
        summary: "没有改动",
        detail: "工作区是干净的，没有需要提交的内容。",
        context: "工具「版本控制」的结果：工作区干净，没有提交。",
        speech: "工作区干净，没有可提交的改动。",
      };
    }
    const added = await git(["add", "-A"], cwd);
    if (added.code !== 0) failed(added, "暂存改动");
    const secrets = secretFiles(before.out);
    if (secrets.length) {
      await git(["reset"], cwd);
      throw new Error(
        `这次改动里有疑似密钥文件：${secrets.slice(0, 5).join("、")}。已撤回暂存，` +
          "先写进 .gitignore 或手动 git add 指定文件后再提交。",
      );
    }
    const commit = await git(["commit", "-m", message], cwd, 60_000);
    if (commit.code !== 0) failed(commit, "提交");
    const files = before.out.split("\n").filter(Boolean).length;
    const hash = (await git(["rev-parse", "--short", "HEAD"], cwd)).out;
    return {
      summary: `已提交 ${files} 个文件${hash ? ` · ${hash}` : ""}`,
      detail: commit.out,
      context: `工具「版本控制」的 commit：提交了 ${files} 个文件。\n提交说明：${message}\n${commit.out}`,
      speech: commit.out || "已提交。",
    };
  },
};
