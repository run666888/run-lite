// 参数兼容性探测（带 x-opencode-session 头）。
import fs from "node:fs";
import { randomUUID } from "node:crypto";

const config = JSON.parse(fs.readFileSync("data/config.json", "utf8"));
const base = config.baseUrl.replace(/\/+$/, "");
const session = randomUUID();
const headers = {
  "content-type": "application/json",
  authorization: `Bearer ${config.apiKey}`,
  "user-agent": "run-lite/1.0",
  "x-opencode-session": session,
};

async function chat(model, extra = {}, maxTokens = 16) {
  const body = {
    model,
    messages: [{ role: "user", content: "只回复两个字：好" }],
    max_tokens: maxTokens,
    stream: false,
    ...extra,
  };
  const started = Date.now();
  let res;
  try {
    res = await fetch(`${base}/chat/completions`, { method: "POST", headers, body: JSON.stringify(body) });
  } catch (error) {
    return { exit: "net-err", error: String(error.message || error).slice(0, 120) };
  }
  const text = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* raw */
  }
  const ms = Date.now() - started;
  if (!res.ok) {
    return { exit: res.status, ms, error: String(parsed?.error?.message || text).slice(0, 150) };
  }
  const msg = parsed?.choices?.[0]?.message ?? {};
  return {
    exit: 200,
    ms,
    content: String(msg.content ?? "").slice(0, 20),
    reasoning: String(msg.reasoning_content ?? msg.reasoning ?? "").slice(0, 20),
    usage: parsed?.usage ? { in: parsed.usage.prompt_tokens, out: parsed.usage.completion_tokens } : null,
  };
}

const models = process.argv.slice(2);
const probes = [
  ["plain", {}],
  ["effort-high", { reasoning_effort: "high" }],
  ["effort-medium", { reasoning_effort: "medium" }],
  ["effort-max", { reasoning_effort: "max" }],
  ["temp0.3", { temperature: 0.3 }],
  ["thinking-on", { thinking: { type: "enabled" } }],
];

for (const model of models) {
  console.log(`\n===== ${model}`);
  for (const [label, extra] of probes) {
    const r = await chat(model, extra);
    console.log(label.padEnd(14), JSON.stringify(r));
  }
}
