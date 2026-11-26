// 验证 reasoning_effort 是否真的影响思考量与耗时。
import fs from "node:fs";
import { randomUUID } from "node:crypto";

const config = JSON.parse(fs.readFileSync("data/config.json", "utf8"));
const base = config.baseUrl.replace(/\/+$/, "");
const headers = {
  "content-type": "application/json",
  authorization: `Bearer ${config.apiKey}`,
  "user-agent": "run-lite/1.0",
  "x-opencode-session": randomUUID(),
};

async function chat(model, effort, maxTokens = 600) {
  const body = {
    model,
    messages: [{ role: "user", content: "计算 37*48，然后解释你的计算过程。" }],
    max_tokens: maxTokens,
    stream: false,
  };
  if (effort) body.reasoning_effort = effort;
  const started = Date.now();
  const res = await fetch(`${base}/chat/completions`, { method: "POST", headers, body: JSON.stringify(body) });
  const data = await res.json();
  const ms = Date.now() - started;
  if (!res.ok) return { exit: res.status, ms, error: (data?.error?.message || "").slice(0, 100) };
  const msg = data?.choices?.[0]?.message ?? {};
  const reasoning = String(msg.reasoning_content ?? msg.reasoning ?? "");
  const content = String(msg.content ?? "");
  const details = data?.usage?.completion_tokens_details ?? null;
  return {
    exit: 200,
    ms,
    outTokens: data?.usage?.completion_tokens,
    reasoningChars: reasoning.length,
    reasoningTokens: details?.reasoning_tokens ?? null,
    contentChars: content.length,
    contentHead: content.slice(0, 16),
  };
}

for (const model of process.argv.slice(2)) {
  console.log(`\n===== ${model}`);
  for (const effort of [null, "none", "low", "medium", "high", "max"]) {
    const r = await chat(model, effort);
    console.log(String(effort).padEnd(8), JSON.stringify(r));
  }
}
