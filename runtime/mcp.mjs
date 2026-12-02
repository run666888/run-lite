// MCP 客户端：用 stdio 接现成的 MCP 服务器，把它们的工具并进模型能调用的清单。
// 传输同时认两种帧：一行一个 JSON，以及 LSP 那种 Content-Length。
import { execFile, spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { sandboxEnv } from "./sandbox.mjs";

const ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,39}$/i;
const PROTOCOL = "2024-11-05";
const OUTPUT_LIMIT = 48_000;

function text(value, max = 200) {
  return String(value ?? "").trim().slice(0, max);
}

export function validMcpId(id) {
  return ID_PATTERN.test(String(id ?? ""));
}

function slug(value, max) {
  const cleaned = String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "");
  return (cleaned || "x").slice(0, max);
}

function uniqueId(base, used) {
  let id = base.slice(0, 64);
  if (!used.has(id)) {
    used.add(id);
    return id;
  }
  for (let n = 2; n < 100; n += 1) {
    const suffix = `_${n}`;
    const next = `${base.slice(0, 64 - suffix.length)}${suffix}`;
    if (!used.has(next)) {
      used.add(next);
      return next;
    }
  }
  const fallback = `${base.slice(0, 48)}_${used.size}`;
  used.add(fallback);
  return fallback;
}

function which(name) {
  return new Promise((resolve) => {
    const finder = process.platform === "win32" ? "where.exe" : "which";
    execFile(finder, [name], { windowsHide: true, timeout: 4000 }, (error, stdout) => {
      if (error) {
        resolve(name);
        return;
      }
      const line = String(stdout)
        .split(/\r?\n/)
        .map((item) => item.trim())
        .find((item) => item && fs.existsSync(item));
      resolve(line || name);
    });
  });
}

async function resolveCommand(command) {
  const raw = text(command, 300);
  if (!raw) throw new Error("没有填写要启动的命令。");
  if (/[\r\n&|<>]/.test(raw)) throw new Error("命令里不能有换行和 & | < >。参数请单独填。");
  if (path.isAbsolute(raw)) {
    if (!fs.existsSync(raw)) throw new Error(`找不到命令：${raw}`);
    return raw;
  }
  return which(raw);
}

function parseArgs(raw) {
  const list = Array.isArray(raw) ? raw : typeof raw === "string" ? raw.split(/\r?\n/) : [];
  const args = [];
  for (const item of list) {
    const value = String(item ?? "");
    if (!value.trim() || /[\r\n]/.test(value)) continue;
    args.push(value.slice(0, 500));
    if (args.length >= 40) break;
  }
  return args;
}

function parseEnv(raw) {
  const env = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return env;
  for (const [key, value] of Object.entries(raw).slice(0, 40)) {
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    env[key] = String(value ?? "").slice(0, 4000);
  }
  return env;
}

export function normalizeMcpServer(raw, fallbackId = "") {
  const id = text(raw?.id || fallbackId, 40);
  if (!validMcpId(id)) return null;
  let command = "";
  try {
    command = text(raw?.command, 300);
    if (!command || /[\r\n&|<>]/.test(command)) return null;
  } catch {
    return null;
  }
  return {
    id,
    name: text(raw?.name, 40) || id,
    command,
    args: parseArgs(raw?.args),
    env: parseEnv(raw?.env),
    enabled: raw?.enabled === true,
  };
}

function allocId(name, servers) {
  const stem = slug(name, 24);
  const base = stem === "x" ? "server" : stem;
  let id = base;
  let n = 2;
  while (servers.some((server) => server.id === id) || !validMcpId(id)) {
    id = `${base.slice(0, 20)}_${n}`;
    n += 1;
    if (n > 50) return `srv_${Date.now().toString(36)}`.slice(0, 40);
  }
  return id;
}

// 把 stdout 上的字节切成一条条 JSON-RPC。两种帧可以混在同一个流里。
export function createMessagePump(onMessage) {
  let buffer = Buffer.alloc(0);
  const takeLine = () => {
    const nl = buffer.indexOf(0x0a);
    if (nl === -1) return null;
    const line = buffer.subarray(0, nl).toString("utf8").replace(/\r$/, "");
    buffer = buffer.subarray(nl + 1);
    return line;
  };
  return {
    push(chunk) {
      buffer = Buffer.concat([buffer, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
      while (buffer.length) {
        if (buffer[0] === 0x0a || buffer[0] === 0x0d || buffer[0] === 0x20) {
          buffer = buffer.subarray(1);
          continue;
        }
        const head = buffer.subarray(0, Math.min(buffer.length, 20)).toString("utf8").toLowerCase();
        if (head.startsWith("content-length")) {
          const crlf = buffer.indexOf("\r\n\r\n");
          const lf = buffer.indexOf("\n\n");
          let end = -1;
          let sep = 4;
          if (crlf !== -1 && (lf === -1 || crlf <= lf)) {
            end = crlf;
            sep = 4;
          } else if (lf !== -1) {
            end = lf;
            sep = 2;
          }
          if (end === -1) {
            const nl = buffer.indexOf(0x0a);
            if (nl === -1) return;
            const first = buffer.subarray(0, nl).toString("utf8").trim();
            if (/^content-length:\s*\d+/i.test(first)) return;
            buffer = buffer.subarray(nl + 1);
            continue;
          }
          const header = buffer.subarray(0, end).toString("utf8");
          const match = /content-length:\s*(\d+)/i.exec(header);
          if (!match) {
            buffer = buffer.subarray(end + sep);
            continue;
          }
          const length = Number(match[1]);
          const start = end + sep;
          if (buffer.length < start + length) return;
          const body = buffer.subarray(start, start + length).toString("utf8");
          buffer = buffer.subarray(start + length);
          deliver(body, onMessage);
          continue;
        }
        const line = takeLine();
        if (line == null) return;
        if (line.trim().startsWith("{")) deliver(line, onMessage);
      }
    },
  };
}

function deliver(body, onMessage) {
  try {
    const message = JSON.parse(body);
    if (message && typeof message === "object") onMessage(message);
  } catch {
    // 服务器偶尔把日志打到 stdout，解析不了就丢掉。
  }
}

function clip(value) {
  const body = String(value ?? "");
  if (body.length <= OUTPUT_LIMIT) return body;
  return `${body.slice(0, OUTPUT_LIMIT)}\n…（已截断，原文 ${body.length} 个字符）`;
}

export function renderMcpContent(result) {
  const parts = Array.isArray(result?.content) ? result.content : [];
  if (!parts.length && result?.structuredContent) return clip(JSON.stringify(result.structuredContent, null, 2));
  const textBody = parts
    .map((part) => {
      if (!part || typeof part !== "object") return "";
      if (part.type === "text") return String(part.text ?? "");
      if (part.type === "image") return `[图片 ${part.mimeType || "image"}]`;
      if (part.type === "resource") {
        const resource = part.resource ?? {};
        if (typeof resource.text === "string") return resource.text;
        return resource.uri ? `[资源 ${resource.uri}]` : "[资源]";
      }
      return "";
    })
    .filter(Boolean)
    .join("\n");
  return clip(textBody);
}

function stopProcess(proc) {
  if (!proc || proc.killed) return;
  try {
    proc.stdin?.end();
  } catch {
    // 管道已经关了
  }
  try {
    proc.kill();
  } catch {
    // 进程已经不在
  }
}

class Rpc {
  constructor(proc) {
    this.proc = proc;
    this.pending = new Map();
    this.nextId = 1;
    this.stderr = "";
    this.closed = false;
    this.failed = "";
    proc.stderr?.on("data", (chunk) => {
      this.stderr = `${this.stderr}${chunk.toString("utf8")}`.slice(-4000);
    });
    const pump = createMessagePump((message) => this.onMessage(message));
    proc.stdout?.on("data", (chunk) => pump.push(chunk));
    const fail = (error) => {
      const message = error instanceof Error ? error.message : "MCP 进程断了";
      this.failed = message;
      this.failAll(message);
    };
    proc.on("error", fail);
    proc.on("exit", (code) => {
      if (this.closed) return;
      const tail = this.stderr.trim().slice(0, 400);
      const message = `MCP 进程已退出（${code ?? "信号"}）${tail ? `：${tail}` : ""}`;
      this.failed = message;
      this.failAll(message);
    });
  }

  failAll(message) {
    for (const item of this.pending.values()) {
      clearTimeout(item.timer);
      if (item.signal) item.signal.removeEventListener("abort", item.onAbort);
      item.reject(new Error(message));
    }
    this.pending.clear();
  }

  send(message) {
    if (!this.proc.stdin?.writable) return;
    this.proc.stdin.write(`${JSON.stringify(message)}\n`);
  }

  onMessage(message) {
    if (message.id != null && message.method && !this.pending.has(message.id)) {
      if (message.method === "ping") this.send({ jsonrpc: "2.0", id: message.id, result: {} });
      else {
        this.send({
          jsonrpc: "2.0",
          id: message.id,
          error: { code: -32601, message: `RUN-LITE 不处理 ${message.method}` },
        });
      }
      return;
    }
    if (message.id == null || !this.pending.has(message.id)) return;
    if (message.result === undefined && !message.error) return;
    const item = this.pending.get(message.id);
    clearTimeout(item.timer);
    if (item.signal) item.signal.removeEventListener("abort", item.onAbort);
    this.pending.delete(message.id);
    if (message.error) item.reject(new Error(message.error.message || "MCP 调用失败"));
    else item.resolve(message.result);
  }

  notify(method, params) {
    const message = { jsonrpc: "2.0", method };
    if (params !== undefined) message.params = params;
    this.send(message);
  }

  request(method, params, timeoutMs, signal) {
    if (this.failed) return Promise.reject(new Error(this.failed));
    if (signal?.aborted) return Promise.reject(Object.assign(new Error("已取消"), { name: "AbortError" }));
    const id = this.nextId;
    this.nextId += 1;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        if (signal) signal.removeEventListener("abort", onAbort);
        reject(new Error(`${method} 超时`));
      }, timeoutMs);
      timer.unref?.();
      const onAbort = () => {
        clearTimeout(timer);
        this.pending.delete(id);
        this.notify("notifications/cancelled", { requestId: id, reason: "用户取消" });
        reject(Object.assign(new Error("已取消"), { name: "AbortError" }));
      };
      if (signal) signal.addEventListener("abort", onAbort, { once: true });
      this.pending.set(id, { resolve, reject, timer, signal, onAbort });
      this.send({ jsonrpc: "2.0", id, method, params: params ?? {} });
    });
  }

  close() {
    this.closed = true;
    stopProcess(this.proc);
  }
}

export async function connectMcp(spec) {
  const command = await resolveCommand(spec.command);
  const cwd = spec.cwd && fs.existsSync(spec.cwd) ? spec.cwd : process.cwd();
  const proc = spawn(command, parseArgs(spec.args), {
    cwd,
    // 不把整份 process.env 交给外部进程：API key、ARCA_ 配置不跟着跑出去。
    // 某个 MCP 真需要额外变量，就写在它自己的 env 配置里，那是明确的选择。
    env: { ...sandboxEnv(), ...parseEnv(spec.env) },
    stdio: ["pipe", "pipe", "pipe"],
    windowsHide: true,
  });
  const rpc = new Rpc(proc);
  try {
    await rpc.request(
      "initialize",
      {
        protocolVersion: PROTOCOL,
        capabilities: { tools: {} },
        clientInfo: { name: "run-lite", version: "1.0.0" },
      },
      12_000,
    );
    rpc.notify("notifications/initialized");
    const listed = [];
    let cursor = "";
    for (let page = 0; page < 5; page += 1) {
      const result = await rpc.request("tools/list", cursor ? { cursor } : {}, 12_000);
      if (Array.isArray(result?.tools)) listed.push(...result.tools);
      cursor = typeof result?.nextCursor === "string" ? result.nextCursor : "";
      if (!cursor) break;
    }
    return {
      tools: listed,
      call(name, args, signal) {
        return rpc.request("tools/call", { name, arguments: args ?? {} }, 60_000, signal);
      },
      close() {
        rpc.close();
      },
    };
  } catch (error) {
    rpc.close();
    throw error;
  }
}

function toolRisk(tool) {
  return tool?.annotations?.readOnlyHint === true ? "read" : "write";
}

export function mapMcpTools(server, call, used = new Set()) {
  const out = [];
  for (const tool of server.tools ?? []) {
    const rawName = text(tool?.name, 80);
    if (!rawName) continue;
    const id = uniqueId(`mcp_${slug(server.id, 16)}_${slug(rawName, 40)}`, used);
    const description = text(tool?.description, 800) || rawName;
    const parameters =
      tool?.inputSchema && typeof tool.inputSchema === "object"
        ? { type: "object", ...tool.inputSchema }
        : { type: "object", properties: {} };
    const risk = toolRisk(tool);
    out.push({
      id,
      name: rawName,
      description: `[${server.name}] ${description}`,
      risk,
      mcp: true,
      parameters,
      planLabel: rawName.slice(0, 12),
      preview(args) {
        const body = JSON.stringify(args ?? {});
        return body === "{}" ? rawName : body.slice(0, 80);
      },
      async run(args, _config, signal) {
        const result = await call(rawName, args ?? {}, signal);
        const body = renderMcpContent(result);
        if (result?.isError) throw new Error(body.slice(0, 500) || "MCP 工具返回错误");
        const summary = body.replace(/\s+/g, " ").trim().slice(0, 160) || "完成";
        return {
          summary,
          context: `工具「${rawName}」（${server.name}）的结果：\n${body || "（空）"}`,
          speech: body.slice(0, 500),
          detail: body,
        };
      },
    });
  }
  return out;
}

function blankLive() {
  return { status: "off", error: "", tools: [], close: null };
}

export class McpHub {
  constructor(file) {
    this.file = file;
    this.servers = [];
    this.live = new Map();
  }

  load() {
    let raw = { servers: [] };
    try {
      raw = JSON.parse(fs.readFileSync(this.file, "utf8"));
    } catch {
      raw = { servers: [] };
    }
    const list = Array.isArray(raw?.servers) ? raw.servers : [];
    this.servers = list.map((item) => normalizeMcpServer(item)).filter(Boolean).slice(0, 20);
  }

  save() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ servers: this.servers }, null, 2), "utf8");
    fs.renameSync(tmp, this.file);
  }

  serverIds() {
    return this.servers.map((server) => server.id);
  }

  disconnect(id) {
    const live = this.live.get(id);
    if (live?.close) {
      try {
        live.close();
      } catch {
        // 关掉失败不影响配置
      }
    }
    this.live.delete(id);
  }

  closeAll() {
    for (const id of [...this.live.keys()]) this.disconnect(id);
  }

  async connectOne(spec, cwd) {
    this.disconnect(spec.id);
    if (!spec.enabled) {
      this.live.set(spec.id, blankLive());
      return;
    }
    this.live.set(spec.id, { status: "connecting", error: "", tools: [], close: null });
    try {
      const connection = await connectMcp({ ...spec, cwd });
      const tools = mapMcpTools({ id: spec.id, name: spec.name, tools: connection.tools }, connection.call.bind(connection));
      this.live.set(spec.id, {
        status: "ready",
        error: "",
        tools,
        close: () => connection.close(),
      });
    } catch (error) {
      this.live.set(spec.id, {
        status: "error",
        error: error instanceof Error ? error.message : "连不上这个 MCP 服务器",
        tools: [],
        close: null,
      });
    }
  }

  async connectEnabled(cwd) {
    const dir = cwd && fs.existsSync(cwd) ? cwd : process.cwd();
    await Promise.all(this.servers.filter((server) => server.enabled).map((server) => this.connectOne(server, dir)));
  }

  toolDefs() {
    const used = new Set();
    const out = [];
    for (const spec of this.servers) {
      const live = this.live.get(spec.id);
      if (!live || live.status !== "ready") continue;
      for (const tool of live.tools) {
        if (used.has(tool.id)) continue;
        used.add(tool.id);
        out.push(tool);
      }
    }
    return out;
  }

  listPublic() {
    return this.servers.map((server) => {
      const live = this.live.get(server.id);
      const status = !server.enabled ? "off" : live?.status || "off";
      return {
        id: server.id,
        name: server.name,
        command: server.command,
        args: server.args,
        enabled: server.enabled,
        status,
        error: live?.error || "",
        envKeys: Object.keys(server.env),
        tools: (live?.tools ?? []).map((tool) => ({ id: tool.id, name: tool.name, risk: tool.risk })),
      };
    });
  }

  async add(input, cwd) {
    const id = allocId(input?.name || input?.command || "server", this.servers);
    const spec = normalizeMcpServer({ ...input, id, enabled: input?.enabled === true }, id);
    if (!spec) throw new Error("命令没填对。只写可执行文件，参数另起一行。");
    this.servers.push(spec);
    this.save();
    await this.connectOne(spec, cwd);
    return this.listPublic();
  }

  async update(id, patch, cwd) {
    const spec = this.servers.find((server) => server.id === id);
    if (!spec) throw new Error("找不到这个 MCP 服务器。");
    if (typeof patch?.name === "string" && patch.name.trim()) spec.name = text(patch.name, 40);
    if (typeof patch?.command === "string" && patch.command.trim()) {
      const command = text(patch.command, 300);
      if (/[\r\n&|<>]/.test(command)) throw new Error("命令里不能有换行和 & | < >。");
      spec.command = command;
    }
    if (patch?.args !== undefined) spec.args = parseArgs(patch.args);
    if (patch?.env && typeof patch.env === "object") spec.env = parseEnv(patch.env);
    if (typeof patch?.enabled === "boolean") spec.enabled = patch.enabled;
    this.save();
    await this.connectOne(spec, cwd);
    return this.listPublic();
  }

  async remove(id) {
    if (!this.servers.some((server) => server.id === id)) throw new Error("找不到这个 MCP 服务器。");
    this.disconnect(id);
    this.servers = this.servers.filter((server) => server.id !== id);
    this.save();
    return this.listPublic();
  }
}
