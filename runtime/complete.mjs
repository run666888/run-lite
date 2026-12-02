import { streamChat } from "./providers.mjs";

function clean(prefix, text) {
  let value = String(text ?? "").replace(/\r\n/g, "\n").trim();
  value = value.replace(/^```[^\n]*\n?/, "").replace(/\n?```$/, "").trim();
  if (!value) return "";
  if (/^(这段|这里|无需|不需要|已经完整|没有需要)/.test(value)) return "";
  const lastLine = String(prefix ?? "").split("\n").pop() ?? "";
  if (lastLine && value.startsWith(lastLine)) value = value.slice(lastLine.length);
  value = value.replace(/^\n/, "");
  if (!value.trim()) return "";
  return value.split("\n").slice(0, 8).join("\n").slice(0, 500);
}

export async function completeInline(config, body, signal) {
  if (!config?.apiKey) return "";
  const prefix = String(body?.prefix ?? "").slice(-1800);
  const suffix = String(body?.suffix ?? "").slice(0, 600);
  const language = String(body?.language ?? "").slice(0, 40);
  const file = String(body?.path ?? "");
  if (/\.env($|\.)/i.test(file)) return "";
  if (prefix.trim().length < 2) return "";
  let text = "";
  await streamChat({
    config: { ...config, maxTokens: 80, thinking: false, effort: "" },
    messages: [
      {
        role: "system",
        content:
          "你在做行内补全。只输出要插在光标处的后续代码，不要解释，不要代码围栏。最多 8 行。如果这里不该补，就什么都不要输出。",
      },
      { role: "user", content: `语言：${language || "text"}\n\n光标前：\n${prefix}\n\n光标后：\n${suffix}` },
    ],
    tools: [],
    send: (chunk) => {
      text += chunk;
    },
    sendThink: () => {},
    signal,
    sessionId: "complete",
  });
  return clean(prefix, text);
}
