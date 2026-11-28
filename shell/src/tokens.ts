import type { ChatMessage, TokenSummary } from "./types";

/** 和运行时 context.mjs / usage.mjs 的 estimateTokens 同一套算法：非 ASCII（> 0x7f）记 1，ASCII 记 0.25。 */
export function estimateTokens(text?: string | null) {
  let tokens = 0;
  for (const char of String(text ?? "")) {
    tokens += (char.codePointAt(0) ?? 0) > 0x7f ? 1 : 0.25;
  }
  return Math.ceil(tokens);
}

// 和 runtime/usage.mjs 的 toolsTokens 同一套算法，否则同一会话在两处显示不同数字。
export function toolTokens(tools?: ChatMessage["tools"]) {
  if (!Array.isArray(tools)) return 0;
  let tokens = 0;
  for (const tool of tools) {
    tokens += estimateTokens(tool?.name) + estimateTokens(tool?.summary) + estimateTokens(tool?.detail) + 6;
  }
  return tokens;
}

export function formatTokens(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "0";
  if (value < 1000) return String(Math.round(value));
  if (value < 1_000_000) {
    const kilo = value / 1000;
    return `${kilo < 10 ? kilo.toFixed(1) : Math.round(kilo)}k`;
  }
  return `${(value / 1_000_000).toFixed(2)}M`;
}

export function formatSpeed(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "—";
  return value < 10 ? value.toFixed(1) : String(Math.round(value));
}

export function summarize(messages: ChatMessage[]): TokenSummary {
  let input = 0;
  let output = 0;
  let thinking = 0;
  for (const message of messages) {
    const tools = toolTokens(message.tools);
    if (message.role === "user") {
      input += estimateTokens(message.content) + tools;
    } else {
      output += estimateTokens(message.content) + tools;
      thinking += estimateTokens(message.thinking);
    }
  }
  return { input, output, thinking, total: input + output + thinking };
}
