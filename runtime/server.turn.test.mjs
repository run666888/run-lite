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

test("回合占住时：第二条消息进排队而不是并跑，排队可以撤掉", async (t) => {
  const port = await freePort();
  const data = fs.mkdtempSync(path.join(os.tmpdir(), "arca-turn-"));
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
      // Windows 上服务进程还会短暂占着数据目录，清理失败不影响结论。
    }
  });
  await waitHealth(base);

  const created = await fetch(`${base}/sessions`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "并发" }),
  });
  assert.equal(created.status, 201);
  const session = await created.json();
  const url = `${base}/sessions/${session.id}/messages`;

  // 第一条请求把 body 挂住不结束：服务端已经占住这个会话，但还没读完 body。
  const parking = new AbortController();
  const hung = fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: new ReadableStream({
      start(controller) {
        // 先送半个 JSON，然后把流挂住：服务端已经进了 handler、占住会话，但还没读完 body。
        controller.enqueue(new TextEncoder().encode('{"text":"半截'));
      },
    }),
    duplex: "half",
    signal: parking.signal,
  }).catch(() => null);
  await new Promise((resolve) => setTimeout(resolve, 250));

  // 这时候第二条不许另开一个回合，而是排进队列。
  const second = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "第二条" }),
  });
  assert.equal(second.status, 202);
  const queued = await second.json();
  assert.equal(queued.queue.length, 1);
  assert.equal(queued.queue[0].text, "第二条");

  // 插话：直接进对话，等模型下一个步骤带走，不进队列。
  const interject = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "顺便看一下 README", interject: true }),
  });
  assert.equal(interject.status, 202);
  const steered = await interject.json();
  assert.equal(steered.steered, true);
  assert.equal(steered.message.content, "顺便看一下 README");
  assert.equal(steered.message.steer, true);

  // 排队的那条可以撤掉。
  const drop = await fetch(`${base}/sessions/${session.id}/queue/${queued.queue[0].id}`, { method: "DELETE" });
  assert.equal(drop.status, 200);
  const dropped = await drop.json();
  assert.equal(dropped.removed, 1);
  assert.equal(dropped.queue.length, 0);

  // 放掉挂住的那条，会话应该立刻回到可用状态。
  parking.abort();
  await hung;
  await new Promise((resolve) => setTimeout(resolve, 300));

  const third = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text: "你好" }),
  });
  assert.equal(third.status, 200);
  await third.text();

  const list = await (async () => {
    // 第三条会真的去调模型（测试环境没有密钥，很快就失败）；等它落定再看会话状态。
    const started = Date.now();
    while (Date.now() - started < 20000) {
      const items = await (await fetch(`${base}/sessions`)).json();
      const found = items.find((item) => item.id === session.id);
      if (found && found.status !== "running") return items;
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
    return (await fetch(`${base}/sessions`)).json();
  })();
  const fresh = list.find((item) => item.id === session.id);
  assert.ok(fresh);
  assert.notEqual(fresh.status, "running");
  // 插话那条进了对话，挂住的那条没写进来，第三条也在。
  const contents = fresh.messages.map((item) => item.content);
  assert.ok(contents.includes("顺便看一下 README"));
  assert.ok(contents.includes("你好"));
  assert.ok(!contents.some((text) => text.includes("半截")));
});
