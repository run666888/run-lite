import test from "node:test";
import assert from "node:assert/strict";
import { streamChat, providerProfile } from "./providers.mjs";

// 用假的 fetch 顶住真实接口，只验证 SSE 解析这一层。
function stubFetch(chunks) {
  const encoder = new TextEncoder();
  globalThis.fetch = async () => ({
    ok: true,
    status: 200,
    body: new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
        controller.close();
      },
    }),
    text: async () => "",
  });
}

const config = { apiKey: "test", baseUrl: "https://api.deepseek.com", model: "deepseek-chat" };

async function collect(chunks) {
  stubFetch(chunks);
  let text = "";
  let think = "";
  const result = await streamChat({
    config,
    messages: [{ role: "user", content: "hi" }],
    tools: [],
    send: (delta) => {
      text += delta;
    },
    sendThink: (delta) => {
      think += delta;
    },
  });
  return { text, think, result };
}

test("结尾没有换行的最后一个包也要收下", async () => {
  const { text } = await collect([
    'data: {"choices":[{"delta":{"content":"A"}}]}\n\n',
    'data: {"choices":[{"delta":{"content":"B"}}]}',
  ]);
  assert.equal(text, "AB");
});

test("心跳和坏包不影响后续事件", async () => {
  const { text } = await collect([
    ": ping\n\n",
    "data: {not json}\n\n",
    'data: {"choices":[{"delta":{"content":"好"}}]}\n\n',
    "data: [DONE]\n\n",
  ]);
  assert.equal(text, "好");
});

test("工具调用 id 重复下发时不会拼成垃圾", async () => {
  const { result } = await collect([
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"read_file","arguments":"{\\"pa"}}]}}]}\n\n',
    'data: {"choices":[{"delta":{"tool_calls":[{"index":0,"id":"call_1","function":{"name":"","arguments":"th\\":\\"a\\"}"}}]}}]}\n\n',
  ]);
  assert.equal(result.toolCalls.length, 1);
  assert.equal(result.toolCalls[0].id, "call_1");
  assert.equal(result.toolCalls[0].name, "read_file");
  assert.deepEqual(JSON.parse(result.toolCalls[0].arguments), { path: "a" });
});

test("思考内容与正文分开，且窗口按模型识别", async () => {
  const { text, think } = await collect([
    'data: {"choices":[{"delta":{"reasoning_content":"想","content":"答"}}]}\n\n',
  ]);
  assert.equal(text, "答");
  assert.equal(think, "想");
  assert.equal(providerProfile(config).contextLimit, 1_000_000);
});

// 抓请求体，用来检查发出去的字段。
async function captureBody(chunks, bodies) {
  const encoder = new TextEncoder();
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(String(init?.body ?? "{}")));
    return {
      ok: true,
      status: 200,
      body: new ReadableStream({
        start(controller) {
          for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
          controller.close();
        },
      }),
      text: async () => "",
    };
  };
}

test("Anthropic 开了思考就不发 temperature", async () => {
  const bodies = [];
  await captureBody(['data: {"type":"message_stop"}\n\n'], bodies);
  await streamChat({
    config: {
      apiKey: "t",
      baseUrl: "https://api.anthropic.com",
      model: "claude-sonnet-4-6",
      temperature: 0.3,
      effort: "high",
    },
    messages: [{ role: "user", content: "hi" }],
    tools: [],
  });
  assert.equal(bodies[0].thinking?.type, "adaptive");
  assert.equal("temperature" in bodies[0], false);
});

test("Anthropic 关掉思考就照常发 temperature", async () => {
  const bodies = [];
  await captureBody(['data: {"type":"message_stop"}\n\n'], bodies);
  await streamChat({
    config: {
      apiKey: "t",
      baseUrl: "https://api.anthropic.com",
      model: "claude-sonnet-4-6",
      thinking: false,
      temperature: 0.3,
    },
    messages: [{ role: "user", content: "hi" }],
    tools: [],
  });
  assert.equal("thinking" in bodies[0], false);
  assert.equal(bodies[0].temperature, 0.3);
});
