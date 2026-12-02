import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { McpHub, connectMcp, createMessagePump } from "./mcp.mjs";

const FAKE = `import readline from "node:readline";

const rl = readline.createInterface({ input: process.stdin });
let listId = null;

function send(message) {
  const body = JSON.stringify(message);
  if (process.env.FRAME === "cl") {
    process.stdout.write("Content-Length: " + Buffer.byteLength(body) + "\\r\\n\\r\\n" + body);
    return;
  }
  process.stdout.write(body + "\\n");
}

rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") {
    send({
      jsonrpc: "2.0",
      id: msg.id,
      result: { protocolVersion: "2024-11-05", capabilities: { tools: {} }, serverInfo: { name: "fake", version: "0" } },
    });
    return;
  }
  if (msg.method === "notifications/initialized") return;
  if (msg.method === "tools/list") {
    listId = msg.id;
    send({ jsonrpc: "2.0", id: "ping-1", method: "ping" });
    return;
  }
  if (msg.id === "ping-1") {
    send({
      jsonrpc: "2.0",
      id: listId,
      result: {
        tools: [
          {
            name: "echo",
            description: "回声",
            inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
            annotations: { readOnlyHint: true },
          },
          { name: "write_note", description: "写一张纸条", inputSchema: { type: "object", properties: {} } },
        ],
      },
    });
    return;
  }
  if (msg.method === "tools/call") {
    const text = msg.params?.arguments?.text ?? "";
    send({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "echo:" + text }] } });
  }
});
`;

function fixture() {
  const file = path.join(os.tmpdir(), `arca-mcp-fake-${process.pid}.mjs`);
  fs.writeFileSync(file, FAKE);
  return file;
}

test("一行一个 JSON：先应答 ping，再列出工具并调用", async () => {
  const file = fixture();
  const connection = await connectMcp({ command: process.execPath, args: [file], env: { FRAME: "nl" } });
  try {
    assert.equal(connection.tools.length, 2);
    assert.equal(connection.tools[0].annotations.readOnlyHint, true);
    const result = await connection.call("echo", { text: "hi" });
    assert.equal(result.content[0].text, "echo:hi");
  } finally {
    connection.close();
  }
});

test("Content-Length 帧同样能完成握手", async () => {
  const file = fixture();
  const connection = await connectMcp({ command: process.execPath, args: [file], env: { FRAME: "cl" } });
  try {
    assert.equal(connection.tools.map((tool) => tool.name).join(","), "echo,write_note");
  } finally {
    connection.close();
  }
});

test("帧解析器能把 Content-Length 拆在两个包里再拼回去", () => {
  const body = JSON.stringify({ jsonrpc: "2.0", method: "ping", id: 7 });
  const frame = `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
  const got = [];
  const pump = createMessagePump((message) => got.push(message));
  pump.push(Buffer.from(frame.slice(0, 14)));
  assert.equal(got.length, 0);
  pump.push(Buffer.from(frame.slice(14)));
  assert.equal(got.length, 1);
  assert.equal(got[0].id, 7);
});

test("配置落盘时保留环境变量，对外只给键名", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arca-mcp-"));
  const hub = new McpHub(path.join(dir, "mcp.json"));
  const file = fixture();
  await hub.add({
    name: "假服务器",
    command: process.execPath,
    args: [file],
    env: { FRAME: "nl", TOKEN: "secret-value" },
    enabled: true,
  }, dir);
  const listed = hub.listPublic();
  assert.equal(listed.length, 1);
  assert.equal(listed[0].status, "ready");
  assert.deepEqual(listed[0].envKeys.sort(), ["FRAME", "TOKEN"]);
  assert.equal(JSON.stringify(listed).includes("secret-value"), false);
  const echo = listed[0].tools.find((tool) => tool.name === "echo");
  const note = listed[0].tools.find((tool) => tool.name === "write_note");
  assert.equal(echo.risk, "read");
  assert.equal(note.risk, "write");
  const defs = hub.toolDefs();
  const result = await defs.find((tool) => tool.name === "echo").run({ text: "ok" });
  assert.match(result.context, /echo:ok/);
  const saved = JSON.parse(fs.readFileSync(path.join(dir, "mcp.json"), "utf8"));
  assert.equal(saved.servers[0].env.TOKEN, "secret-value");
  hub.closeAll();
});

test("命令不存在时记成错误，不把进程拖垮", async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arca-mcp-"));
  const hub = new McpHub(path.join(dir, "mcp.json"));
  await hub.add({ name: "坏", command: path.join(dir, "missing-bin.exe"), args: [], enabled: true }, dir);
  const listed = hub.listPublic()[0];
  assert.equal(listed.status, "error");
  assert.match(listed.error, /找不到命令/);
  assert.equal(hub.toolDefs().length, 0);
  hub.closeAll();
});
