#!/usr/bin/env node
// 无头模式：在终端里把一句话交给运行时，结果直接打到 stdout，方便接脚本、CI、别的程序。
// 走本地 HTTP（和界面同一条链路），所以浏览器里看到的用量、会话、账本都会同步。
//
// 用法：
//   node runtime/cli.mjs "看一下这个仓库有什么问题"
//   node runtime/cli.mjs "跑测试并修好" --mode auto --drive create --yes --workspace D:/curfirst/arca
//   node runtime/cli.mjs "..." --json --quiet
//
// 退出码：0 成功；1 出错；2 需要人拍板（确认或回答）而后台没有授权。
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..");

function parseArgs(argv) {
  const options = {
    text: "",
    workspace: "",
    mode: "approve",
    drive: "",
    session: "",
    port: Number(process.env.ARCA_PORT) || 3871,
    yes: false,
    json: false,
    quiet: false,
    think: false,
    start: true,
    help: false,
  };
  const rest = [];
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    const next = () => argv[index + 1] ?? "";
    if (arg === "--workspace" || arg === "-w") options.workspace = next(), index += 1;
    else if (arg === "--mode" || arg === "-m") options.mode = next(), index += 1;
    else if (arg === "--drive" || arg === "-d") options.drive = next(), index += 1;
    else if (arg === "--session" || arg === "-s") options.session = next(), index += 1;
    else if (arg === "--port" || arg === "-p") options.port = Number(next()) || options.port, index += 1;
    else if (arg === "--yes" || arg === "-y") options.yes = true;
    else if (arg === "--json") options.json = true;
    else if (arg === "--quiet" || arg === "-q") options.quiet = true;
    else if (arg === "--think") options.think = true;
    else if (arg === "--no-start") options.start = false;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else rest.push(arg);
  }
  options.text = rest.join(" ").trim();
  return options;
}

const HELP = `RUN-LITE 无头模式

  node runtime/cli.mjs "要做的事" [选项]

选项
  -w, --workspace <路径>   工作区，默认用当前运行时配置的
  -m, --mode <模式>        ask | approve | auto，默认 approve
  -d, --drive <驱动>       once | task | create | plan，默认沿用运行时设置
  -s, --session <id>       接着某个会话继续
  -y, --yes                自动批准所有工具调用（谨慎）
  -q, --quiet              只打最终回答，不打印过程
      --think              把思考过程也打印出来
      --json               以 JSON 输出结果
      --no-start           不自动拉起运行时（默认会起）
  -h, --help               显示这段帮助

退出码：0 完成，1 出错，2 需要人拍板。
`;

function base(options) {
  return `http://127.0.0.1:${options.port}/api`;
}

async function alive(options) {
  try {
    const response = await fetch(`${base(options)}/config`, { signal: AbortSignal.timeout(1500) });
    return response.ok;
  } catch {
    return false;
  }
}

async function ensureRuntime(options) {
  if (await alive(options)) return null;
  if (!options.start) throw new Error(`运行时没有在 127.0.0.1:${options.port} 上运行，也没有允许自动启动。`);
  const child = spawn(process.execPath, [path.join(HERE, "server.mjs")], {
    cwd: ROOT,
    env: { ...process.env, ARCA_PORT: String(options.port) },
    detached: true,
    stdio: "ignore",
    windowsHide: true,
  });
  child.unref();
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    if (await alive(options)) return child;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error("运行时启动超时，可以手动运行 `node runtime/server.mjs` 看看报什么错。");
}

async function call(options, pathname, init) {
  const response = await fetch(`${base(options)}${pathname}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  if (!response.ok) {
    let detail = "";
    try {
      detail = (await response.json())?.error ?? "";
    } catch {
      detail = "";
    }
    throw new Error(detail || `请求失败（${response.status}）`);
  }
  return response;
}

async function createSession(options) {
  if (options.session) return options.session;
  const body = { surface: "agent", title: options.text.slice(0, 30) || "CLI 会话" };
  if (options.workspace) body.workspace = path.resolve(options.workspace);
  const response = await call(options, "/sessions", { method: "POST", body: JSON.stringify(body) });
  const session = await response.json();
  return session.id;
}

function write(text) {
  process.stdout.write(text);
}

// 逐块读 SSE：data 行拼成 JSON 后再分发给 UI 事件。
async function stream(options, sessionId, outcome) {
  const payload = { text: options.text, mode: options.mode, attachments: [] };
  if (options.drive) payload.drive = options.drive;
  const response = await fetch(`${base(options)}/sessions/${sessionId}/messages`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!response.ok || !response.body) {
    let detail = "";
    try {
      detail = (await response.json())?.error ?? "";
    } catch {
      detail = "";
    }
    throw new Error(detail || `无法开始（${response.status}）`);
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let thinking = false;
  let pending = null;
  // --json 时 stdout 只留最后那段 JSON，过程一律不打印。
  const silent = options.quiet || options.json;

  const handle = async (event, data) => {
    if (event === "token") {
      const text = String(data.text ?? "");
      if (silent) {
        outcome.answer += text;
        return;
      }
      if (thinking) write("\n\n");
      thinking = false;
      write(text);
      outcome.answer += text;
      return;
    }
    if (event === "think") {
      if (options.think && !silent) {
        if (!thinking) write("\n\n· ");
        thinking = true;
        write(String(data.text ?? ""));
      }
      return;
    }
    if (event === "tool") {
      const tool = data ?? {};
      if (tool.state === "need_approval") {
        if (!options.yes) {
          pending = tool;
          throw Object.assign(new Error(`「${tool.name}」需要你确认才能继续：${tool.summary ?? ""}`), {
            code: 2,
            tool,
          });
        }
        await call(options, `/sessions/${sessionId}/decide`, {
          method: "POST",
          body: JSON.stringify({ toolId: tool.id, approved: true }),
        });
        if (!silent) write(`\n\n✓ 自动批准：${tool.summary ?? tool.name}\n\n`);
      } else if (tool.state === "running" && !silent) {
        write(`\n\n· ${tool.name}：${String(tool.summary ?? "").slice(0, 160)}\n`);
      } else if (tool.state === "done" && !silent) {
        write(`  ↳ ${String(tool.summary ?? "").slice(0, 200)}\n`);
      } else if (tool.state === "error" && !silent) {
        write(`  ↳ 失败：${String(tool.summary ?? "").slice(0, 200)}\n`);
      }
      return;
    }
    if (event === "question") {
      if (data.done) {
        const answer = String(data.answer ?? "");
        if (answer) {
          outcome.answer += `\n\n回答：${answer}`;
        }
        return;
      }
      // 提问卡在无头模式里只能交给 --yes 或人工；这里直接给退出码 2。
      if (!options.yes) {
        throw Object.assign(new Error(`需要回答：${data.question ?? ""}`), { code: 2 });
      }
      const first = Array.isArray(data.options) && data.options.length ? String(data.options[0]) : "";
      await call(options, `/sessions/${sessionId}/answer`, {
        method: "POST",
        body: JSON.stringify({ id: data.id, answer: first }),
      });
      return;
    }
    if (event === "status") {
      outcome.status = String(data.status ?? outcome.status);
      return;
    }
    if (event === "usage") {
      outcome.usage = data ?? null;
      return;
    }
    if (event === "error") {
      outcome.error = String(data.message ?? "运行失败");
      return;
    }
    if (event === "warning") {
      if (!silent) write(`\n\n! ${String(data.message ?? "")}\n`);
      return;
    }
  };

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const chunks = buffer.split("\n\n");
      buffer = chunks.pop() ?? "";
      for (const chunk of chunks) {
        if (!chunk.trim()) continue;
        let event = "message";
        const dataLines = [];
        for (const line of chunk.split("\n")) {
          if (line.startsWith("event: ")) event = line.slice(7).trim();
          else if (line.startsWith("data: ")) dataLines.push(line.slice(6));
        }
        if (!dataLines.length) continue;
        let data = {};
        try {
          data = JSON.parse(dataLines.join("\n"));
        } catch {
          continue;
        }
        await handle(event, data);
      }
    }
  } finally {
    if (pending) {
      // 没拿到授权就把这一轮停掉，避免会话一直挂在「等你点头」。
      await call(options, `/sessions/${sessionId}/decide`, {
        method: "POST",
        body: JSON.stringify({ toolId: pending.id, approved: false }),
      }).catch(() => {});
      await fetch(`${base(options)}/sessions/${sessionId}`, { method: "DELETE" }).catch(() => {});
    }
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    write(HELP);
    return 0;
  }
  if (!options.text) {
    write(HELP);
    return 1;
  }
  if (!["ask", "approve", "auto"].includes(options.mode)) {
    throw new Error("--mode 只能是 ask / approve / auto。");
  }
  const outcome = { answer: "", status: "", usage: null, error: "" };
  let started = null;
  try {
    started = await ensureRuntime(options);
    const sessionId = await createSession(options);
    if (!options.quiet && !options.json) {
      write(`# 会话 ${sessionId}${options.session ? "（继续）" : ""}\n\n`);
    }
    await stream(options, sessionId, outcome);
    if (!options.json) {
      if (!options.quiet) write("\n\n");
      return outcome.error ? 1 : 0;
    }
    const result = {
      sessionId,
      status: outcome.status,
      answer: outcome.answer,
      usage: outcome.usage,
      error: outcome.error || null,
      exit: outcome.error ? 1 : 0,
    };
    write(`${JSON.stringify(result, null, 2)}\n`);
    return result.exit;
  } finally {
    // 自动拉起来的运行时留着继续服务界面；这里只保证不占着管道的引用。
    if (started) started.unref();
  }
}

main()
  .then((code) => {
    process.exitCode = Number(code) || 0;
  })
  .catch((error) => {
    const code = Number(error?.code) === 2 ? 2 : 1;
    process.stderr.write(`\n${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = code;
  });
