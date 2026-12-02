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
import readline from "node:readline";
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
    continue: false,
    repl: false,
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
    else if (arg === "--continue" || arg === "-c") options.continue = true;
    else if (arg === "--repl") options.repl = true;
    else if (arg === "--no-start") options.start = false;
    else if (arg === "--help" || arg === "-h") options.help = true;
    else rest.push(arg);
  }
  options.text = rest.join(" ").trim();
  return options;
}

const HELP = `RUN-LITE 命令行

  node runtime/cli.mjs "要做的事" [选项]
  node runtime/cli.mjs                 在终端里接着聊（没有参数、并且是交互终端时）

选项
  -w, --workspace <路径>   工作区，默认用当前运行时配置的
  -m, --mode <模式>        ask | approve | auto，默认 approve
  -d, --drive <驱动>       once | task | create | plan | research，默认沿用运行时设置
  -s, --session <id>       接着某个会话继续
  -c, --continue           接上最近一次会话
      --repl               说完这一句后留在终端里
  -y, --yes                自动批准所有工具调用（谨慎）
  -q, --quiet              只打最终回答，不打印过程
      --think              把思考过程也打印出来
      --json               以 JSON 输出结果
      --no-start           不自动拉起运行时（默认会起）
  -h, --help               显示这段帮助

终端里可以输入 /help。交互终端会当场问你批不批准；脚本里没有 --yes 时退出码是 2。
退出码：0 完成，1 出错，2 需要人拍板。
`;

const REPL_HELP = `命令
  /help                 这段说明
  /sessions             最近的会话
  /continue [id]        接上最近一次，或指定 id（可以只写开头）
  /new                  新开一轮
  /model [名字]         看当前模型，或换成另一个
  /mode ask|approve|auto
  /drive once|task|create|plan|research
  /compress             把较早的对话收成摘要，原文还在
  /yes                  这一轮后面的工具都自动批准
  /no                   恢复成逐个询问
  /exit                 离开

直接输入文字就是下一句。批准时 y 允许，n 拒绝，a 本轮都允许。
`;

let lineReader = null;

function askLine(question) {
  if (!lineReader) {
    lineReader = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  }
  return new Promise((resolve) => lineReader.question(question, resolve));
}

function closeLine() {
  if (!lineReader) return;
  lineReader.close();
  lineReader = null;
}

function canAsk(options) {
  if (options.ask) return options.ask;
  if (!process.stdin.isTTY) return null;
  options.ask = askLine;
  return options.ask;
}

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
  const body = { surface: "agent", title: options.text.slice(0, 30) || "终端会话" };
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
        let approved = options.yes;
        if (!approved) {
          const ask = canAsk(options);
          if (!ask) {
            pending = tool;
            throw Object.assign(new Error(`「${tool.name}」需要你确认才能继续：${tool.summary ?? ""}`), {
              code: 2,
              tool,
            });
          }
          const answer = (await ask(`\n批准「${tool.name}」？ ${tool.summary ?? ""}\n  y 允许 / n 拒绝 / a 本轮都允许 `))
            .trim()
            .toLowerCase();
          if (answer === "a" || answer === "all" || answer === "always") {
            options.yes = true;
            approved = true;
          } else {
            approved = answer === "y" || answer === "yes" || answer === "1";
          }
        }
        await call(options, `/sessions/${sessionId}/decide`, {
          method: "POST",
          body: JSON.stringify({ toolId: tool.id, approved }),
        });
        if (!silent) write(`\n\n${approved ? "✓ 允许" : "× 拒绝"}：${tool.summary ?? tool.name}\n\n`);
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
      const ask = options.yes ? null : canAsk(options);
      if (!options.yes && !ask) {
        throw Object.assign(new Error(`需要回答：${data.question ?? ""}`), { code: 2 });
      }
      let answer = "";
      if (options.yes) {
        answer = Array.isArray(data.options) && data.options.length ? String(data.options[0]) : "";
      } else {
        const optionsText = Array.isArray(data.options) ? data.options : [];
        if (!silent) {
          write(`\n\n? ${data.question ?? ""}\n`);
          optionsText.forEach((item, index) => write(`  ${index + 1}. ${item}\n`));
        }
        const typed = (await ask("回答：")).trim();
        const picked = /^\d+$/.test(typed) ? optionsText[Number(typed) - 1] : "";
        answer = picked || typed;
      }
      await call(options, `/sessions/${sessionId}/answer`, {
        method: "POST",
        body: JSON.stringify({ id: data.id, answer }),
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
      // 只删掉这一次新建、还没人接上的会话。接着旧会话时不能因为没批准就把它删掉。
      if (options.ownSession && !options.repl) {
        await fetch(`${base(options)}/sessions/${sessionId}`, { method: "DELETE" }).catch(() => {});
      }
    }
  }
}

async function readJson(options, pathname, init) {
  const response = await call(options, pathname, init);
  return response.json();
}

async function latestId(options) {
  const list = await readJson(options, "/sessions", { method: "GET" });
  return Array.isArray(list) && list[0]?.id ? String(list[0].id) : "";
}

async function openSession(options) {
  if (!options.session && options.continue) {
    const latest = await latestId(options);
    if (latest) options.session = latest;
  }
  if (options.session) {
    options.resumed = true;
    return options.session;
  }
  const id = await createSession(options);
  options.session = id;
  options.ownSession = true;
  return id;
}

async function slash(line, options) {
  const body = line.slice(1).trim();
  const [head, ...rest] = body.split(/\s+/);
  const arg = rest.join(" ").trim();
  const cmd = (head || "help").toLowerCase();
  if (cmd === "help") {
    write(`${REPL_HELP}\n`);
    return;
  }
  if (cmd === "exit" || cmd === "quit") return "exit";
  if (cmd === "yes") {
    options.yes = true;
    write("后面的工具调用会自动批准。\n\n");
    return;
  }
  if (cmd === "no") {
    options.yes = false;
    write("工具调用会再逐个问你。\n\n");
    return;
  }
  if (cmd === "mode") {
    if (!arg) {
      write(`当前模式 ${options.mode}\n\n`);
      return;
    }
    if (!["ask", "approve", "auto"].includes(arg)) {
      write("模式只能是 ask、approve、auto。\n\n");
      return;
    }
    options.mode = arg;
    write(`已换成 ${arg}\n\n`);
    return;
  }
  if (cmd === "drive") {
    if (!arg) {
      write(`当前驱动 ${options.drive || "沿用运行时"}\n\n`);
      return;
    }
    if (!["once", "task", "create", "plan", "research"].includes(arg)) {
      write("驱动只能是 once、task、create、plan、research。\n\n");
      return;
    }
    options.drive = arg;
    write(`已换成 ${arg}\n\n`);
    return;
  }
  if (cmd === "model") {
    if (!arg) {
      const config = await readJson(options, "/config", { method: "GET" });
      const choices = Array.isArray(config.modelChoices) ? config.modelChoices.filter(Boolean).join("、") : "";
      write(`当前模型 ${config.model}${choices ? `\n曾经用过 ${choices}` : ""}\n\n`);
      return;
    }
    const config = await readJson(options, "/config", { method: "PUT", body: JSON.stringify({ model: arg }) });
    write(`已换成 ${config.model}\n\n`);
    return;
  }
  if (cmd === "new") {
    options.session = "";
    options.text = "终端会话";
    const id = await createSession(options);
    options.session = id;
    options.ownSession = false;
    options.resumed = false;
    options.text = "";
    write(`新会话 ${id}\n\n`);
    return;
  }
  if (cmd === "sessions") {
    const list = await readJson(options, "/sessions", { method: "GET" });
    const rows = Array.isArray(list) ? list.slice(0, 15) : [];
    if (!rows.length) {
      write("还没有会话。\n\n");
      return;
    }
    for (const session of rows) {
      const mark = session.id === options.session ? "*" : " ";
      write(`${mark} ${session.id}  ${session.title || "未命名"}  ${session.status}\n`);
    }
    write("\n");
    return;
  }
  if (cmd === "continue") {
    const list = await readJson(options, "/sessions", { method: "GET" });
    const rows = Array.isArray(list) ? list : [];
    let found = null;
    if (!arg) found = rows[0] ?? null;
    else {
      const hits = rows.filter((session) => session.id === arg || String(session.id).startsWith(arg));
      if (hits.length > 1) {
        write("这个开头对上了不止一个会话，把 id 写长一点。\n\n");
        return;
      }
      found = hits[0] ?? null;
    }
    if (!found) {
      write("没有可以接上的会话。\n\n");
      return;
    }
    options.session = found.id;
    options.resumed = true;
    options.ownSession = false;
    write(`接上 ${found.id}  ${found.title || ""}\n\n`);
    return;
  }
  if (cmd === "compress") {
    const data = await readJson(options, `/sessions/${options.session}/compact`, { method: "POST", body: "{}" });
    if (!data.compacted) write("这段还不够长，没有可收起的内容。\n\n");
    else write(`已收起 ${data.compacted.id}，序号 ${data.compacted.start}-${data.compacted.end}。原文还在。\n\n`);
    return;
  }
  write(`没有 /${cmd}。输入 /help 看命令。\n\n`);
}

async function runTurn(options) {
  const outcome = { answer: "", status: "", usage: null, error: "" };
  await stream(options, options.session, outcome);
  if (outcome.error) write(`\n\n! ${outcome.error}\n`);
  else if (!options.quiet && !options.json) write("\n\n");
  return outcome;
}

async function repl(options) {
  options.repl = true;
  options.ask = askLine;
  await openSession(options);
  write(`终端会话。直接输入要做的事，/help 看命令。\n# 会话 ${options.session}${options.resumed ? "（继续）" : ""}\n\n`);
  if (options.text) {
    await runTurn(options);
    options.text = "";
  }
  while (true) {
    const line = (await askLine("› ")).trim();
    if (!line) continue;
    if (line.startsWith("/")) {
      try {
        const result = await slash(line, options);
        if (result === "exit") return 0;
      } catch (error) {
        write(`${error instanceof Error ? error.message : String(error)}\n\n`);
      }
      continue;
    }
    options.text = line;
    try {
      await runTurn(options);
    } catch (error) {
      const code = Number(error?.code) === 2 ? 2 : 1;
      write(`\n${error instanceof Error ? error.message : String(error)}\n\n`);
      if (code === 2 && !process.stdin.isTTY) return 2;
    }
  }
}

async function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    write(HELP);
    return 0;
  }
  const interactive = options.repl || (!options.text && Boolean(process.stdin.isTTY));
  if (!options.text && !interactive) {
    write(HELP);
    return 1;
  }
  if (interactive && !process.stdin.isTTY) {
    throw new Error("终端会话需要交互式终端。");
  }
  if (!["ask", "approve", "auto"].includes(options.mode)) {
    throw new Error("--mode 只能是 ask / approve / auto。");
  }
  let started = null;
  try {
    started = await ensureRuntime(options);
    if (interactive) return await repl(options);
    const outcome = { answer: "", status: "", usage: null, error: "" };
    const sessionId = await openSession(options);
    if (!options.quiet && !options.json) {
      write(`# 会话 ${sessionId}${options.resumed ? "（继续）" : ""}\n\n`);
    }
    await stream(options, sessionId, outcome);
    if (!options.json) {
      if (outcome.error) process.stderr.write(`${outcome.error}\n`);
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
    closeLine();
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
