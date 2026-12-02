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

test("编辑回退是个开关：默认保留，可以打开选择", async (t) => {
  const port = await freePort();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "arca-edits-config-"));
  const child = spawn(process.execPath, [SERVER], {
    cwd: path.dirname(HERE),
    env: { ...process.env, ARCA_PORT: String(port), ARCA_DATA: data, ARCA_API_KEY: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    child.kill();
    if (child.exitCode === null) await new Promise((resolve) => child.once("exit", resolve));
    try {
      fs.rmSync(data, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
    } catch {
      // Windows 上进程退出稍慢，清理失败不影响结论。
    }
  });
  await waitHealth(base);

  // 没配过的时候是「默认保留」：改完直接算数，不留待决定的快照。
  const first = await (await fetch(`${base}/config`)).json();
  assert.equal(first.edits.review, false);

  const on = await (
    await fetch(`${base}/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ edits: { review: true } }),
    })
  ).json();
  assert.equal(on.edits.review, true);

  const off = await (
    await fetch(`${base}/config`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ edits: { review: false } }),
    })
  ).json();
  assert.equal(off.edits.review, false);

  // 开关落到 config.json，重启后还是刚才的选择。
  const saved = JSON.parse(fs.readFileSync(path.join(data, "config.json"), "utf8"));
  assert.equal(saved.edits.review, false);
});
