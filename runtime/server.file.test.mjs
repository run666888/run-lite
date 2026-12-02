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

test("编辑器保存：磁盘上的版本变了就 409，不悄悄覆盖", async (t) => {
  const port = await freePort();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "arca-file-"));
  const workspace = fs.mkdtempSync(path.join(os.tmpdir(), "arca-ws-"));
  const child = spawn(process.execPath, [SERVER], {
    cwd: path.dirname(HERE),
    env: { ...process.env, ARCA_PORT: String(port), ARCA_DATA: data, ARCA_WORKSPACE: workspace },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const base = `http://127.0.0.1:${port}`;
  t.after(async () => {
    child.kill();
    if (child.exitCode === null) await new Promise((resolve) => child.once("exit", resolve));
    for (const dir of [data, workspace]) {
      try {
        fs.rmSync(dir, { recursive: true, force: true, maxRetries: 6, retryDelay: 120 });
      } catch {
        // Windows 上进程还会短暂占着目录
      }
    }
  });
  await waitHealth(base);

  const file = path.join(workspace, "notes.txt");
  fs.writeFileSync(file, "磁盘上的一版", "utf8");

  const read = await fetch(`${base}/file?path=${encodeURIComponent("notes.txt")}`);
  assert.equal(read.status, 200);
  const opened = await read.json();
  assert.equal(opened.text, "磁盘上的一版");
  assert.ok(typeof opened.mtimeMs === "number");

  await t.test("带着打开时的 mtime 保存：成功，并回新的 mtime", async () => {
    const saved = await fetch(`${base}/file`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "notes.txt", text: "编辑器里的一版", baseMtime: opened.mtimeMs }),
    });
    assert.equal(saved.status, 200);
    const body = await saved.json();
    assert.equal(fs.readFileSync(file, "utf8"), "编辑器里的一版");
    assert.ok(typeof body.mtimeMs === "number");
  });

  await t.test("别处先改了：拿旧 mtime 保存得 409，磁盘内容不动", async () => {
    const stale = (await (await fetch(`${base}/file?path=${encodeURIComponent("notes.txt")}`)).json()).mtimeMs;
    await new Promise((resolve) => setTimeout(resolve, 20));
    fs.writeFileSync(file, "别处改过的一版", "utf8");
    const saved = await fetch(`${base}/file`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "notes.txt", text: "编辑器里的一版", baseMtime: stale }),
    });
    assert.equal(saved.status, 409);
    const body = await saved.json();
    assert.match(String(body.error), /改过/);
    assert.equal(fs.readFileSync(file, "utf8"), "别处改过的一版");
  });

  await t.test("文件被删掉了：带 mtime 保存得 409 gone，不重建", async () => {
    const mtime = (await (await fetch(`${base}/file?path=${encodeURIComponent("notes.txt")}`)).json()).mtimeMs;
    fs.rmSync(file);
    const saved = await fetch(`${base}/file`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "notes.txt", text: "编辑器里的一版", baseMtime: mtime }),
    });
    assert.equal(saved.status, 409);
    assert.equal(fs.existsSync(file), false);
  });

  await t.test("不带 mtime 的写入照旧成功（新建文件、命令行）", async () => {
    const saved = await fetch(`${base}/file`, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path: "notes.txt", text: "重新写回" }),
    });
    assert.equal(saved.status, 200);
    assert.equal(fs.readFileSync(file, "utf8"), "重新写回");
  });
});
