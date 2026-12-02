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

test("POST /qq/test 只认自定义头，挡掉浏览器跨源调用", async (t) => {
  const port = await freePort();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "arca-qqtest-"));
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

  await t.test("没带 x-arca-qq-test 头：403，且不走到发消息", async () => {
    const res = await fetch(`${base}/qq/test`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    assert.equal(res.status, 403);
    const body = await res.json();
    assert.match(body.error, /forbidden/);
  });

  await t.test("带上头才进到「先把 QQ 打开」的校验", async () => {
    const res = await fetch(`${base}/qq/test`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-arca-qq-test": "1" },
      body: "{}",
    });
    assert.equal(res.status, 400);
    const body = await res.json();
    assert.match(body.error, /先把 QQ 打开/);
  });
});
