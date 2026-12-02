// 旁观：另一台设备用一个短期链接看某一轮会话。只读，不提供批准、改文件或读配置。
// 链接 10 分钟不活动就失效；随时可以撤销；桌面退出时全部关掉。
import http from "node:http";
import os from "node:os";
import { randomBytes } from "node:crypto";

const TOKEN = /^[A-Za-z0-9_-]{16,80}$/;
// 链接只在「最近用过」的一段时间里有效：手机放在一边忘了关，也不会一直开着。
const LINK_TTL = 10 * 60 * 1000;

export function lanAddresses() {
  const found = [];
  for (const entries of Object.values(os.networkInterfaces())) {
    for (const entry of entries ?? []) {
      const v4 = entry.family === "IPv4" || entry.family === 4;
      if (!v4 || entry.internal) continue;
      const address = String(entry.address || "");
      if (!address || address.startsWith("169.254.")) continue;
      found.push(address);
    }
  }
  return found;
}

export function publicWatch(session) {
  if (!session) return null;
  const messages = (Array.isArray(session.messages) ? session.messages : []).slice(-8).map((message) => ({
    role: message?.role === "user" ? "user" : "assistant",
    content: String(message?.content ?? "").slice(0, 6000),
  }));
  return {
    title: String(session.title || "会话").slice(0, 80),
    status: String(session.status || "idle"),
    messages,
  };
}

function page(token) {
  const safe = JSON.stringify(token);
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>正在看</title>
<style>
  body { margin: 0; font: 16px/1.5 system-ui, sans-serif; background: #161616; color: #f2f2f2; }
  main { max-width: 40rem; margin: 0 auto; padding: 20px 16px 48px; }
  h1 { font-size: 1.15rem; font-weight: 600; margin: 0 0 8px; }
  .status { color: #b5b5b5; font-size: 0.85rem; margin-bottom: 16px; }
  article { margin: 0 0 14px; padding: 10px 12px; border-radius: 10px; background: #222; }
  article.user { background: #2a2a2a; }
  .role { display: block; font-size: 0.75rem; color: #9a9a9a; margin-bottom: 4px; }
  p { margin: 0; white-space: pre-wrap; word-break: break-word; }
  .tool { color: #c8c8c8; font-size: 0.85rem; }
</style>
</head>
<body>
<main>
  <h1 id="title">正在看</h1>
  <div class="status" id="status"></div>
  <div id="log"></div>
  <article id="live" hidden><span class="role">正在回复</span><p></p></article>
</main>
<script>
const token = ${safe};
const log = document.getElementById("log");
const live = document.getElementById("live");
const liveText = live.querySelector("p");
function add(role, text) {
  if (!text) return;
  const node = document.createElement("article");
  node.className = role === "user" ? "user" : "assistant";
  const who = document.createElement("span");
  who.className = "role";
  who.textContent = role === "user" ? "你" : "RUN-LITE";
  const body = document.createElement("p");
  body.textContent = text;
  node.append(who, body);
  log.append(node);
}
function toolLine(data) {
  const node = document.createElement("article");
  const body = document.createElement("p");
  body.className = "tool";
  const name = data && data.name ? data.name : "工具";
  const summary = data && data.summary ? " · " + String(data.summary).slice(0, 180) : "";
  body.textContent = name + summary;
  node.append(body);
  log.append(node);
}
fetch("/w/" + token + "/snapshot").then((response) => response.json()).then((data) => {
  document.getElementById("title").textContent = data.title || "正在看";
  document.getElementById("status").textContent = data.status || "";
  for (const message of data.messages || []) add(message.role, message.content);
}).catch(() => {
  document.getElementById("status").textContent = "打不开这一轮";
});
const source = new EventSource("/w/" + token + "/events");
source.addEventListener("token", (event) => {
  const data = JSON.parse(event.data);
  live.hidden = false;
  liveText.textContent += data.text || "";
});
source.addEventListener("tool", (event) => toolLine(JSON.parse(event.data)));
source.addEventListener("status", (event) => {
  const data = JSON.parse(event.data);
  document.getElementById("status").textContent = data.status || "";
});
source.addEventListener("done", () => {
  if (liveText.textContent) add("assistant", liveText.textContent);
  liveText.textContent = "";
  live.hidden = true;
});
source.onerror = () => {
  document.getElementById("status").textContent = "连接断了，刷新可以再看";
};
</script>
</body>
</html>`;
}

function send(res, status, body, type) {
  const payload = Buffer.from(body);
  res.writeHead(status, {
    "content-type": type,
    "content-length": payload.length,
    "cache-control": "no-store",
    "x-content-type-options": "nosniff",
  });
  res.end(payload);
}

export class WatchHub {
  constructor({ getSession, subscribe, host = process.env.ARCA_WATCH_HOST || "0.0.0.0", ttl = LINK_TTL } = {}) {
    this.getSession = typeof getSession === "function" ? getSession : () => null;
    this.subscribe = typeof subscribe === "function" ? subscribe : () => () => {};
    this.host = host;
    this.ttl = ttl;
    this.links = new Map();
    this.server = null;
    this.pending = null;
    this.port = 0;
  }

  touch(link) {
    link.expiresAt = Date.now() + this.ttl;
    return link;
  }

  card(token) {
    const hosts = ["127.0.0.1", ...lanAddresses()];
    const urls = [...new Set(hosts)].map((item) => `http://${item}:${this.port}/w/${token}`);
    return { token, port: this.port, urls };
  }

  async share(sessionId, startPort = Number(process.env.ARCA_WATCH_PORT) || 3931) {
    const id = String(sessionId ?? "");
    if (!id || !this.getSession(id)) throw new Error("找不到会话");
    for (const [token, link] of this.links) {
      if (link.sessionId === id) {
        await this.ensure(startPort);
        this.touch(link);
        return this.card(token);
      }
    }
    const token = randomBytes(18).toString("base64url");
    this.links.set(token, { sessionId: id, at: Date.now(), expiresAt: Date.now() + this.ttl });
    try {
      await this.ensure(startPort);
    } catch (error) {
      this.links.delete(token);
      throw error;
    }
    return this.card(token);
  }

  revoke(sessionId) {
    const id = String(sessionId ?? "");
    for (const [token, link] of this.links) {
      if (link.sessionId === id) this.links.delete(token);
    }
    if (!this.links.size) this.close();
  }

  lookup(token) {
    if (!TOKEN.test(String(token ?? ""))) return null;
    const link = this.links.get(token);
    if (!link) return null;
    if (link.expiresAt <= Date.now()) {
      this.links.delete(token);
      if (!this.links.size) this.close();
      return null;
    }
    this.touch(link);
    return this.getSession(link.sessionId);
  }

  ensure(startPort) {
    if (this.server) return Promise.resolve(this.port);
    // 两个 share() 几乎同时进来时只能起一个服务器：后到的等前一个的结果，
    // 否则两边各绑一个端口，先起的那个再也没人记得关。
    if (this.pending) return this.pending;
    const start = startPort == null ? 3931 : Number(startPort);
    const attempt = (port, left) =>
      new Promise((resolve, reject) => {
        const server = http.createServer((req, res) => this.handle(req, res));
        server.once("error", (error) => {
          if (error?.code === "EADDRINUSE" && left > 0) {
            resolve(attempt(port + 1, left - 1));
            return;
          }
          reject(error?.code === "EADDRINUSE" ? new Error("旁观端口都被占用了。") : error);
        });
        server.listen(port, this.host, () => {
          this.server = server;
          this.port = server.address().port;
          resolve(this.port);
        });
      });
    this.pending = attempt(start, 20).finally(() => {
      this.pending = null;
    });
    return this.pending;
  }

  handle(req, res) {
    const url = new URL(req.url || "/", "http://127.0.0.1");
    const match = url.pathname.match(/^\/w\/([^/]+)(\/snapshot|\/events)?$/);
    if (!match || req.method !== "GET") {
      send(res, 404, "找不到", "text/plain; charset=utf-8");
      return;
    }
    const token = match[1];
    const session = this.lookup(token);
    if (!session) {
      send(res, 404, "链接失效了", "text/plain; charset=utf-8");
      return;
    }
    if (match[2] === "/snapshot") {
      send(res, 200, JSON.stringify(session), "application/json; charset=utf-8");
      return;
    }
    if (match[2] === "/events") {
      this.stream(token, req, res);
      return;
    }
    send(res, 200, page(token), "text/html; charset=utf-8");
  }

  stream(token, req, res) {
    const link = this.links.get(token);
    if (!link) {
      send(res, 404, "链接失效了", "text/plain; charset=utf-8");
      return;
    }
    res.writeHead(200, {
      "content-type": "text/event-stream; charset=utf-8",
      "cache-control": "no-cache, no-transform",
      connection: "keep-alive",
    });
    res.write("event: hello\ndata: {}\n\n");
    const unwatch = this.subscribe(link.sessionId, (event, data) => {
      if (res.writableEnded) return;
      if (!["token", "tool", "status", "done", "error"].includes(event)) return;
      let payload = data ?? {};
      if (event === "tool") {
        payload = {
          name: String(payload.name ?? "").slice(0, 40),
          state: String(payload.state ?? ""),
          summary: String(payload.summary ?? "").slice(0, 180),
        };
      } else if (event === "token") {
        payload = { text: String(payload.text ?? "").slice(0, 4000) };
      } else if (event === "status") {
        payload = { status: String(payload.status ?? "") };
      } else if (event === "error") {
        payload = { message: String(payload.message ?? "").slice(0, 300) };
      } else {
        payload = {};
      }
      res.write(`event: ${event}\ndata: ${JSON.stringify(payload)}\n\n`);
    });
    const close = () => {
      clearTimeout(expiry);
      unwatch();
      if (!res.writableEnded) res.end();
    };
    // 连着看的这条也受有效期约束：到点了就收线，别让一个忘关的页面挂一整天。
    const expiry = setTimeout(close, Math.max(0, link.expiresAt - Date.now()));
    req.on("close", close);
    res.on("close", close);
  }

  close() {
    const server = this.server;
    this.server = null;
    this.port = 0;
    if (!server) return;
    try {
      server.close();
    } catch {
      // 已经关了
    }
  }
}
