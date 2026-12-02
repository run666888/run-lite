import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";

// billion-context 引擎（bili）。
// 它接管模型的上下文压缩：请求发到本机 bili 代理的 /bili/<上游地址>，
// 模型看到的压缩工具、压缩时机、检索和恢复都由 bili 负责，RUN-LITE 不再自己压缩。
// 找不到、起不来或者用户选了「本地」引擎时，这里返回 null，请求照原样直连。

const START_TIMEOUT = 20_000;
const LOG_LINES = 60;

function isFile(file) {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

// bili 的入口：先找随包携带的副本，再找环境变量、DSH 安装目录、全局 npm。
export function locateBili(root) {
  const home = os.homedir();
  const candidates = [
    process.env.ARCA_BILI_ENTRY,
    path.join(root, "vendor", "billion-context", "dist", "index.js"),
    path.join(home, ".dsh", "profiles", "desktop", "node_modules", "billion-context", "dist", "index.js"),
    path.join(home, ".dsh", "profiles", "web", "node_modules", "billion-context", "dist", "index.js"),
    path.join(process.env.APPDATA || "", "npm", "node_modules", "billion-context", "dist", "index.js"),
    "/usr/local/lib/node_modules/billion-context/dist/index.js",
    "/usr/lib/node_modules/billion-context/dist/index.js",
  ].filter(Boolean);
  for (const file of candidates) {
    if (isFile(file)) return file;
  }
  return "";
}

function execPath() {
  // Electron 里 process.execPath 是应用本体：要它当 Node 用。
  return process.execPath;
}

export class BiliEngine {
  constructor({ root, dataDir, port = 18790 } = {}) {
    this.root = root;
    this.dataDir = dataDir;
    this.basePort = Number(port) || 18790;
    this.port = this.basePort;
    this.entry = locateBili(root);
    this.enabled = false;
    this.state = "idle"; // idle | starting | running | failed
    this.error = "";
    this.version = "";
    this.log = [];
    this.child = null;
    this.starting = null;
    this.statsCache = null;
    this.statsAt = 0;
    this.sessions = new Map();
    this.instanceId = "";
  }

  available() {
    return Boolean(this.entry);
  }

  active() {
    return this.enabled && this.state === "running";
  }

  info() {
    return {
      id: "bili",
      enabled: this.enabled,
      available: this.available(),
      running: this.state === "running",
      state: this.state,
      port: this.port,
      version: this.version,
      entry: this.entry,
      error: this.error,
      log: this.log.slice(-LOG_LINES),
    };
  }

  setEnabled(on) {
    this.enabled = Boolean(on);
    if (!this.enabled) this.stop();
  }

  async ensure() {
    if (this.starting) return this.starting;
    if (this.state === "running") return true;
    this.starting = this.start()
      .catch((error) => {
        this.state = "failed";
        this.error = error instanceof Error ? error.message : String(error);
        return false;
      })
      .finally(() => {
        this.starting = null;
      });
    return this.starting;
  }

  pushLog(chunk) {
    const text = String(chunk ?? "");
    if (!text.trim()) return;
    for (const line of text.split(/\r?\n/)) {
      if (!line.trim()) continue;
      this.log.push(line.slice(0, 400));
    }
    if (this.log.length > 400) this.log.splice(0, this.log.length - 400);
  }

  env() {
    const config = path.join(this.dataDir, "config", "billion-context.json");
    const state = path.join(this.dataDir, "state");
    const data = path.join(this.dataDir, "data");
    for (const dir of [path.dirname(config), state, data]) fs.mkdirSync(dir, { recursive: true });
    return {
      ...process.env,
      ELECTRON_RUN_AS_NODE: "1",
      // 引擎自己更新和公告会打扰用户，也拖慢启动。
      ACP_AUTO_UPDATE: "0",
      BILI_ADVISORY_CHECK: "0",
      XDG_CONFIG_HOME: path.join(this.dataDir, "config"),
      XDG_STATE_HOME: state,
      XDG_DATA_HOME: data,
      BILI_CONFIG_FILE: config,
      BILI_SESSIONS_DIR: path.join(this.dataDir, "sessions"),
      ACP_LOG_FILE: path.join(this.dataDir, "bili.log"),
    };
  }

  async start() {
    if (!this.available()) {
      this.state = "failed";
      this.error = "找不到 billion-context 引擎（vendor/billion-context 或 ~/.dsh/profiles/*/node_modules/billion-context）";
      return false;
    }
    fs.mkdirSync(this.dataDir, { recursive: true });
    this.state = "starting";
    this.error = "";
    for (let offset = 0; offset < 5; offset += 1) {
      const port = this.basePort + offset;
      const already = await this.probe(port);
      if (already) {
        this.port = port;
        this.version = already.version || "";
        this.instanceId = already.instanceId || "";
        this.state = "running";
        return true;
      }
      const started = await this.spawnOn(port);
      if (started) return true;
    }
    this.state = "failed";
    this.error = this.error || "引擎没能在 20 秒内起来";
    return false;
  }

  async probe(port) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/__bili/health`, {
        signal: AbortSignal.timeout(800),
      });
      if (!response.ok) return null;
      const body = await response.json();
      if (!body?.ok) return null;
      return body;
    } catch {
      return null;
    }
  }

  spawnOn(port) {
    return new Promise((resolve) => {
      let settled = false;
      const settle = (value) => {
        if (settled) return;
        settled = true;
        resolve(value);
      };
      let child;
      try {
        child = spawn(execPath(), [this.entry, "start", "--port", String(port), "--host", "127.0.0.1"], {
          cwd: path.dirname(this.entry),
          env: this.env(),
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
      } catch (error) {
        this.error = error instanceof Error ? error.message : String(error);
        settle(false);
        return;
      }
      this.child = child;
      child.stdout?.on("data", (chunk) => this.pushLog(chunk));
      child.stderr?.on("data", (chunk) => this.pushLog(chunk));
      child.on("error", (error) => {
        this.error = error instanceof Error ? error.message : String(error);
        this.pushLog(this.error);
      });
      child.on("exit", (code) => {
        if (this.child === child) this.child = null;
        if (this.state === "running" && this.port === port) {
          this.state = "failed";
          this.error = `引擎退出了（退出码 ${code}）`;
        }
        settle(false);
      });
      const deadline = Date.now() + START_TIMEOUT;
      const tick = async () => {
        if (settled) return;
        const health = await this.probe(port);
        if (health) {
          this.port = port;
          this.version = health.version || "";
          this.instanceId = health.instanceId || "";
          this.state = "running";
          this.error = "";
          settle(true);
          return;
        }
        if (child.exitCode !== null) {
          settle(false);
          return;
        }
        if (Date.now() > deadline) {
          this.error = this.error || `引擎在端口 ${port} 上没有响应`;
          try {
            child.kill();
          } catch {
            // 已经退了
          }
          settle(false);
          return;
        }
        setTimeout(tick, 400);
      };
      tick();
    });
  }

  // 把上游地址改写成 bili 的隧道地址；没启用、没起来或地址不是 http(s) 时返回空串。
  tunnel(url) {
    if (!this.active()) return "";
    const target = String(url ?? "").trim();
    if (!/^https?:\/\//i.test(target)) return "";
    return `http://127.0.0.1:${this.port}/bili/${target}`;
  }

  async stats(sessionId = "") {
    if (!this.active()) return null;
    if (this.statsCache && Date.now() - this.statsAt < 1000) {
      return pickSession(this.statsCache, sessionId);
    }
    try {
      const response = await fetch(`http://127.0.0.1:${this.port}/__bili/stats`, {
        signal: AbortSignal.timeout(2500),
      });
      if (!response.ok) return null;
      this.statsCache = await response.json();
      this.statsAt = Date.now();
      return pickSession(this.statsCache, sessionId);
    } catch {
      return null;
    }
  }

  // 每轮请求后顺手刷新一次，供上下文面板和下次投影同步读取（读不到就用旧值）。
  async refreshSession(sessionId) {
    const stats = await this.stats(sessionId);
    if (stats) {
      this.sessions.set(sessionId, {
        at: Date.now(),
        contextTokens: stats.contextTokens ?? 0,
        contextWindow: stats.contextWindow ?? 0,
        blocks: stats.blocks ?? 0,
      });
    }
    return stats;
  }

  // 同步接口：给 projection 用。默认 30 秒内算新鲜；
  // 冷启动、手动压缩之后缓存可能已经放了几分钟，放宽一点也比退回本地估算靠谱
  // （本地是按字符数估的，长会话能算出九十万 token，和真正发出去的差一个数量级）。
  sessionSummary(sessionId, maxAgeMs = 30_000) {
    const age = maxAgeMs > 0 ? maxAgeMs : 30_000;
    const hit = this.sessions.get(sessionId);
    if (hit && Date.now() - hit.at <= age && hit.contextWindow >= 8000) return hit;
    // 逐会话缓存没命中（冷启动后还没人刷过、或者那一轮中途重启）时，
    // 退回整份 /__bili/stats 快照：面板刷 /engine、定时器都会更新它。
    // 有真数就别退回本地按字符估的几十万。
    if (this.statsCache && Date.now() - this.statsAt <= age) {
      const live = pickSession(this.statsCache, sessionId);
      if (live && Number(live.contextWindow) >= 8000) {
        return {
          at: this.statsAt,
          contextTokens: Number(live.contextTokens) || 0,
          contextWindow: Number(live.contextWindow) || 0,
          blocks: Number(live.blocks) || 0,
          source: "snapshot",
        };
      }
    }
    return null;
  }

  stop() {
    const child = this.child;
    this.child = null;
    this.state = "idle";
    this.statsCache = null;
    this.sessions.clear();
    if (!child || child.exitCode !== null) return;
    try {
      if (process.platform === "win32") {
        spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
      } else {
        child.kill();
      }
    } catch {
      // 已经退了
    }
  }
}

export function pickSession(stats, sessionId) {
  if (!stats?.sessions?.length) return null;
  const wanted = String(sessionId ?? "").trim();
  if (wanted) {
    const exact = stats.sessions.find((session) => session.id === wanted);
    if (exact) return exact;
    // 前端只知道会话短号（列表里显示前 8 位），bili 里存的是完整 uuid：
    //   arca-88c8e09c  ↔  arca-88c8e09c-852b-4d23-abd7-2fadecfb0731
    // 短号按前缀匹配，命中多条取最近活跃的那条。
    const byPrefix = stats.sessions
      .filter((session) => {
        const id = String(session.id ?? "");
        return id.startsWith(wanted) || id.startsWith("arca-" + wanted);
      })
      .sort((a, b) => String(b.lastSeen ?? "").localeCompare(String(a.lastSeen ?? "")));
    return byPrefix[0] ?? null;
  }
  // 没指定会话时给最近活跃的那条：/engine 不带 session 也能拿到数字。
  const recent = stats.sessions
    .slice()
    .sort((a, b) => String(b.lastSeen ?? "").localeCompare(String(a.lastSeen ?? "")));
  return recent[0] ?? null;
}

// 体积统计：会话里 bili 自己的窗口估算、块数、前缀缓存命中率。
export function biliSummary(stats) {
  if (!stats) return null;
  return {
    contextTokens: stats.contextTokens ?? 0,
    contextWindow: stats.contextWindow ?? 0,
    blocks: stats.blocks ?? 0,
    requests: stats.requests ?? 0,
    cacheHitPct: stats.cacheHitPct ?? null,
    inputTokens: stats.inputTokens ?? 0,
    outputTokens: stats.outputTokens ?? 0,
  };
}

let current = null;

export function setCurrentEngine(engine) {
  current = engine;
}

export function currentEngine() {
  return current;
}
