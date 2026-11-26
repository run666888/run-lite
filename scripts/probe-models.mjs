// 临时探测脚本：确认 OpenCode 口上每个模型的 ID、上下文元数据与参数兼容性。
import fs from "node:fs";

const config = JSON.parse(fs.readFileSync("data/config.json", "utf8"));
const base = config.baseUrl.replace(/\/+$/, "");
const headers = { Authorization: `Bearer ${config.apiKey}`, "Content-Type": "application/json" };

async function getModels() {
  const res = await fetch(`${base}/models`, { headers });
  if (!res.ok) throw new Error(`models ${res.status} ${await res.text()}`);
  const data = await res.json();
  return data.data || [];
}

async function chat(model, extra = {}, maxTokens = 16) {
  const body = {
    model,
    messages: [{ role: "user", content: "只回复两个字：好" }],
    max_tokens: maxTokens,
    stream: false,
    ...extra,
  };
  const started = Date.now();
  const res = await fetch(`${base}/chat/completions`, { method: "POST", headers, body: JSON.stringify(body) });
  const text = await res.text();
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* keep raw */
  }
  const ms = Date.now() - started;
  if (!res.ok) return { ok: false, status: res.status, ms, error: (parsed?.error?.message || text).slice(0, 160) };
  const msg = parsed?.choices?.[0]?.message ?? {};
  return {
    ok: true,
    status: res.status,
    ms,
    content: String(msg.content ?? "").slice(0, 40),
    reasoning: String(msg.reasoning_content ?? msg.reasoning ?? "").slice(0, 40),
    usage: parsed?.usage ?? null,
  };
}

const models = await getModels();
console.log("TOTAL", models.length);
console.log(models.map((m) => m.id).join(" "));

const wanted = ["deepseek-v4.1-flash", "glm-5.3-flash", "claude-haiku-5-5", "gpt-6.1-sol", "gpt-6.1-astra"];
for (const id of wanted) {
  const meta = models.find((m) => m.id === id);
  console.log("\n=== ", id, meta ? JSON.stringify({ limit: meta.limit, capabilities: meta.capabilities }) : "NOT_IN_LIST");
}
