// 引擎托管时，上下文面板该显示引擎的真实用量。
// 复现的旧 bug：启动、手动压缩、restore 三处直接调 projectMessages 写回本地估算，
// 面板长期停在 90% 以上（用户当时看到 926302 / 1000000，引擎其实只用了 88532）。
// 这里用一个桩 bili 把「真实值」压到 1234，预置一个本地估算必然算出几万 token 的大会话，
// 启动服务后 /sessions 里的 context 必须是 1234，不能是本地估算。
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
const STUB_TOKENS = 1234;
const STUB_WINDOW = 1_000_000;
const SESSION_ID = "engineview-test-0001";

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function freePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

test("引擎接管时 /sessions 用引擎口径，不用本地估算", { timeout: 90_000 }, async (t) => {
  const stub = http.createServer((req, res) => {
    const url = req.url || "";
    res.setHeader("content-type", "application/json");
    if (url.startsWith("/__bili/health")) {
      res.end(JSON.stringify({ ok: true, version: "stub", instanceId: "stub" }));
      return;
    }
    if (url.startsWith("/__bili/stats")) {
      res.end(
        JSON.stringify({
          sessions: [
            {
              id: `arca-${SESSION_ID}`,
              contextTokens: STUB_TOKENS,
              contextWindow: STUB_WINDOW,
              blocks: 3,
              requests: 5,
              cacheHitPct: 80,
              cachedTokens: 0,
              inputTokens: 0,
              outputTokens: 0,
              lastSeen: Date.now(),
            },
          ],
        }),
      );
      return;
    }
    res.statusCode = 404;
    res.end("{}");
  });
  const stubPort = await freePort();
  await new Promise((resolve, reject) => {
    stub.on("error", reject);
    stub.listen(stubPort, "127.0.0.1", resolve);
  });

  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "arca-engineview-"));
  const workspace = path.join(temp, "ws");
  fs.mkdirSync(workspace, { recursive: true });
  fs.writeFileSync(path.join(temp, "config.json"), JSON.stringify({ engine: "bili", workspace }), "utf8");
  // 12 万个汉字：本地按字符估至少几万 token，引擎只会报 1234。
  fs.writeFileSync(
    path.join(temp, "sessions.json"),
    JSON.stringify([
      {
        id: SESSION_ID,
        title: "引擎口径回归",
        status: "idle",
        workspace,
        updatedAt: Date.now(),
        messages: [{ id: "m1", role: "user", content: "长".repeat(120_000), at: Date.now() }],
      },
    ]),
    "utf8",
  );

  const port = await freePort();
  // 想在变异版本上复现旧行为时，用 ARCA_TEST_ENTRY 指到别的入口。
  const entry = process.env.ARCA_TEST_ENTRY || "runtime/server.mjs";
  const child = spawn(process.execPath, [entry], {
    cwd: ROOT,
    env: {
      ...process.env,
      ARCA_PORT: String(port),
      ARCA_DATA: temp,
      ARCA_WORKSPACE: workspace,
      ARCA_BILI_PORT: String(stubPort),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout.on("data", (chunk) => {
    logs += String(chunk);
  });
  child.stderr.on("data", (chunk) => {
    logs += String(chunk);
  });

  let first = null;
  let last = null;
  try {
    const deadline = Date.now() + 60_000;
    while (Date.now() < deadline) {
      try {
        const response = await fetch(`http://127.0.0.1:${port}/sessions`, { signal: AbortSignal.timeout(3000) });
        if (response.ok) {
          const list = await response.json();
          const hit = list.find((item) => item.id === SESSION_ID);
          last = hit?.context ?? null;
          if (!first && last) first = last;
          if (last?.visibleTokens === STUB_TOKENS) break;
        }
      } catch {
        // 还没起来
      }
      await wait(300);
    }
    assert.ok(last, `服务没给出这条会话的 context。日志：\n${logs.slice(-2000)}`);
    assert.equal(last.visibleTokens, STUB_TOKENS, `面板该显示引擎的 ${STUB_TOKENS}，实际 ${last.visibleTokens}。日志：\n${logs.slice(-2000)}`);
    assert.equal(last.limit, STUB_WINDOW);
    // 第一帧就该是引擎口径：启动时先等引擎就绪再 listen，别让面板先闪一下 100%。
    assert.equal(first?.source, "engine", `第一帧就是本地估算：${JSON.stringify(first)}`);
    assert.equal(first?.visibleTokens, STUB_TOKENS, `第一帧显示 ${first?.visibleTokens}，不是引擎的 ${STUB_TOKENS}`);
    // 面板得知道这个数是引擎压过之后的口径，不是本地估算
    assert.equal(last.source, "engine");
    // 压缩前的本地估算要留着做对照：12 万字，必然远大于桩里的 1234
    assert.ok(last.rawTokens > STUB_TOKENS, `压缩前该留着本地估算，实际 ${last.rawTokens}`);
    assert.ok(last.pressure < 0.01, `引擎占比该是很小的小数，实际 ${last.pressure}`);

    // 一轮真实回合（本地模式，不调模型）推给前端的 context 事件同样只能是引擎口径。
    // 旧 bug：事件里塞的是本地估算，长会话一跑就闪成 109%，而侧栏轮询在回合中
    // 只纠正状态和标题，错误的百分比就一直挂在那里。
    const turn = await fetch(`http://127.0.0.1:${port}/sessions/${SESSION_ID}/messages`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text: "你好", mode: "ask", attachments: [], drive: "once" }),
    });
    assert.equal(turn.status, 200);
    const sse = await turn.text();
    const frames = sse
      .split("\n\n")
      .map((block) => block.trim())
      .filter(Boolean)
      .map((block) => ({
        event: block.match(/^event:\s*(.*)$/m)?.[1] ?? "message",
        data: JSON.parse(
          block
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5).trim())
            .join("\n") || "{}",
        ),
      }));
    const contexts = frames.filter((frame) => frame.event === "context");
    assert.ok(contexts.length > 0, `这一轮没有 context 事件：${sse.slice(0, 800)}`);
    for (const frame of contexts) {
      assert.equal(frame.data.source, "engine", `回合中的 context 事件是本地估算：${JSON.stringify(frame.data)}`);
      assert.equal(frame.data.visibleTokens, STUB_TOKENS, `回合中显示 ${frame.data.visibleTokens}，不是引擎的 ${STUB_TOKENS}`);
      assert.ok(frame.data.pressure < 0.01, `回合中的占用率 ${frame.data.pressure}`);
      assert.equal(Math.round(frame.data.pressure * 100), 0, `面板会显示 ${Math.round(frame.data.pressure * 100)}%`);
    }
  } finally {
    child.kill();
    await new Promise((resolve) => stub.close(resolve));
    await wait(200);
    try {
      fs.rmSync(temp, { recursive: true, force: true });
    } catch {
      // Windows 上偶尔还被子进程占着，留给系统清理
    }
  }
});
