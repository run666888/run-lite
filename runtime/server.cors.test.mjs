import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SERVER = path.join(HERE, "server.mjs");

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function waitHealth(base, timeout = 15000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    try {
      const res = await fetch(`${base}/health`);
      if (res.ok) return;
    } catch {
      // 还没起来
    }
    await new Promise((resolve) => setTimeout(resolve, 120));
  }
  throw new Error("server 没能在 15 秒内起来");
}

test("本地 API 只回显白名单 Origin，其余跨源请求 403", async (t) => {
  const port = await freePort();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "arca-cors-"));
  const child = spawn(process.execPath, [SERVER], {
    cwd: path.dirname(HERE),
    env: { ...process.env, ARCA_PORT: String(port), ARCA_DATA: data },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    child.kill();
    if (child.exitCode === null) await new Promise((resolve) => child.once("exit", resolve));
    try {
      fs.rmSync(data, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
    } catch {
      // Windows 上服务进程还会短暂占着数据目录，清理失败不影响结论。
    }
  });
  await waitHealth(base);

  await t.test("没有 Origin 的请求照常放行，且不返回 CORS 头", async () => {
    const res = await fetch(`${base}/health`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), null);
  });

  await t.test("白名单 Origin（vite dev）回显原值", async () => {
    const res = await fetch(`${base}/health`, { headers: { origin: "http://localhost:5173" } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "http://localhost:5173");
    assert.match(res.headers.get("vary") ?? "", /Origin/i);
  });

  await t.test("任意网页 Origin 拿不到任何数据", async () => {
    const res = await fetch(`${base}/sessions`, { headers: { origin: "https://evil.example" } });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.match(body.error, /Origin/);
    assert.equal(res.headers.get("access-control-allow-origin"), null);
  });

  await t.test("sandbox iframe 伪装的 null Origin 也被拒", async () => {
    const res = await fetch(`${base}/sessions`, {
      headers: { origin: "null", "sec-fetch-site": "cross-site" },
    });
    assert.equal(res.status, 403);
  });

  await t.test("桌面壳的 file://（Origin: null，非跨站）放行", async () => {
    const res = await fetch(`${base}/health`, { headers: { origin: "null", "sec-fetch-site": "none" } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), "null");
  });

  await t.test("/health 带上 busy 和 startedAt，供 doctor 判断代码生效", async () => {
    const res = await fetch(`${base}/health`);
    const body = await res.json();
    assert.equal(body.ok, true);
    assert.equal(typeof body.busy, "boolean");
    assert.equal(typeof body.startedAt, "number");
    // 进程刚起来，startedAt 必须是刚才那一小会儿
    assert.ok(body.startedAt <= Date.now());
    assert.ok(Date.now() - body.startedAt < 5 * 60_000);
  });

  await t.test("OPTIONS 预检不再回 *", async () => {
    const good = await fetch(`${base}/sessions`, {
      method: "OPTIONS",
      headers: { origin: `http://127.0.0.1:${port}` },
    });
    assert.equal(good.status, 204);
    assert.equal(good.headers.get("access-control-allow-origin"), `http://127.0.0.1:${port}`);

    const bad = await fetch(`${base}/sessions`, {
      method: "OPTIONS",
      headers: { origin: "https://evil.example" },
    });
    assert.equal(bad.status, 403);
    assert.equal(bad.headers.get("access-control-allow-origin"), null);
  });
});
