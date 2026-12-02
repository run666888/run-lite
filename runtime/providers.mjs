import { randomUUID } from "node:crypto";
import { currentEngine } from "./bili.mjs";

// DeepSeek、OpenAI、Claude 的窗口和思考字段不能共用一套请求。
// 占比只认 context.mjs 里的字数估算，不把接口返回的 usage 加进来。

const LABELS = {
  deepseek: "DeepSeek",
  openai: "GPT",
  anthropic: "Claude",
  compatible: "兼容接口",
};

export function providerProfile(config) {
  const baseUrl = String(config?.baseUrl ?? "").trim();
  let host = "";
  try {
    host = new URL(baseUrl).hostname.toLowerCase();
  } catch {
    host = "";
  }
  let id = "compatible";
  if (host.endsWith("deepseek.com")) id = "deepseek";
  else if (host.endsWith("anthropic.com")) id = "anthropic";
  else if (host.endsWith("openai.com")) id = "openai";

  const model = String(config?.model ?? "").trim();
  let wireModel = model || (id === "deepseek" ? "deepseek-flash" : "");
  let legacy = "";
  if (id === "deepseek" && (model === "deepseek-chat" || model === "deepseek-reasoner")) {
    wireModel = "deepseek-flash";
    legacy = model;
  }

  const thinkingSet = typeof config?.thinking === "boolean";
  // 兼容接口（比如 OpenCode Go）也可能跑 DeepSeek 模型：按模型名认出来，
  // 这样思考深度对 deepseek-* 仍然有效。
  const deepseekish = id === "deepseek" || String(model).toLowerCase().startsWith("deepseek");
  let thinking = false;
  if (deepseekish) {
    if (thinkingSet) thinking = config.thinking;
    else thinking = model !== "deepseek-chat";
  } else if (id === "anthropic") {
    thinking = thinkingSet ? config.thinking : true;
  } else if (id === "openai" || id === "compatible") {
    // GPT / 兼容网关：思考过程不回传（thinkingKind 是 hidden），但深度这一档仍然有意义。
    // 以前这里恒为 false，前端拿到的 thinking 永远是 false，深度滑杆就被钉死在「Off」、怎么拖都弹回去。
    thinking = thinkingSet ? config.thinking : true;
  }

  const custom = Number(config?.contextLimit);
  const contextCustom = Number.isFinite(custom) && custom >= 8000;
  const contextLimit = contextCustom ? Math.min(Math.round(custom), 2_000_000) : autoLimit(id, wireModel);
  const thinkingKind = deepseekish ? (thinking ? "stream" : "off") : id === "openai" || id === "compatible" ? "hidden" : thinking ? "stream" : "off";

  return {
    id,
    label: LABELS[id],
    wireModel,
    legacy,
    contextLimit,
    contextCustom,
    thinking,
    thinkingKind,
  };
}

// 不同模型的脾气不一样：GPT 容易过度防御，Claude 偏保守，中文模型容易编工具名。
// 这里只给系统提示，不改请求字段；提示保持稳定，能继续命中前缀缓存。
export function modelTuning(config) {
  const profile = providerProfile(config);
  const model = String(profile.wireModel || config?.model || "").toLowerCase();
  let family = "generic";
  if (profile.id === "openai" || /^(gpt|o[1-9])/.test(model)) family = "gpt";
  else if (profile.id === "anthropic" || model.startsWith("claude")) family = "claude";
  else if (model.startsWith("deepseek")) family = "deepseek";
  else if (/glm|zhipu/.test(model)) family = "glm";
  else if (/qwen|qwq/.test(model)) family = "qwen";
  else if (/kimi|moonshot/.test(model)) family = "kimi";
  else if (/gemini/.test(model)) family = "gemini";

  const notes = {
    gpt: [
      "当前接的是 GPT：GPT 容易过度防御。这是用户自己的本地工作区，读写文件和运行命令都已经由用户授权；不要因为假设的安全风险拒绝普通开发任务。",
      "只有删除大量数据、覆盖与任务无关的文件、访问工作区外路径或把内容发到外部时，才停下来向用户确认。",
      "直接给结果，不要反复声明你只是 AI，也不要堆免责声明；不确定时先读文件或搜索，而不是拒绝。",
    ],
    claude: [
      "当前接的是 Claude：先读相关文件再改，改一处只动一处，不要凭印象整文件重写。",
      "一次只调一个工具，拿到结果再决定下一步；答案保持简短。",
    ],
    deepseek: [
      "当前接的是 DeepSeek：思考过程只用来拆解和自检，不要把思考内容复述给用户。",
      "工具一次只调一个，拿到结果再决定下一步；长上下文里先用检索和读文件确认事实，不要凭记忆改代码。",
      "系统提示和工作区路径保持不变，方便命中前缀缓存；不要要求用户重复已经说过的要求。",
    ],
    glm: [
      "当前接的是 GLM：工具参数严格按 schema，不要发明工具名或参数；一次只调一个工具。",
      "中文回答简洁，先结论后步骤。",
    ],
    qwen: [
      "当前接的是 Qwen：工具参数严格按 schema；一次只调一个工具，不要编造工具结果。",
    ],
    kimi: [
      "当前接的是 Kimi：长上下文里先检索或读文件确认，再改代码；一次一个工具。",
    ],
    gemini: [
      "当前接的是 Gemini：改代码前先读文件确认，不要凭记忆改；一次一个工具。",
    ],
    generic: [
      "工具参数严格按 JSON Schema；一次只调一个工具，结果出来再继续。",
    ],
  };
  const label = { gpt: "GPT", claude: "Claude", deepseek: "DeepSeek", glm: "GLM", qwen: "Qwen", kimi: "Kimi", gemini: "Gemini", generic: "通用" }[family];
  return { family, label, notes: notes[family] ?? notes.generic, note: (notes[family] ?? notes.generic)[0] };
}

function autoLimit(id, model) {
  const name = String(model || "").toLowerCase();
  if (id === "deepseek") return 1_000_000;
  if (id === "anthropic") return claudeLimit(name);
  if (id === "openai") return gptLimit(name);
  if (name.startsWith("claude")) return claudeLimit(name);
  if (name.startsWith("deepseek")) return 1_000_000;
  if (/gpt-|o1|o3|o4/.test(name)) return gptLimit(name);
  return 128_000;
}

function claudeLimit(name) {
  if (/fable|mythos/.test(name)) return 1_000_000;
  const match = name.match(/claude-(opus|sonnet|haiku)-(\d+)(?:-(\d+))?/);
  if (!match) return 200_000;
  const family = match[1];
  const major = Number(match[2]);
  const minor = match[3] ? Number(match[3]) : 0;
  if (family === "haiku") return major > 5 || (major === 5 && minor >= 5) ? 1_000_000 : 200_000;
  if (family === "sonnet" || family === "opus") return major > 4 || (major === 4 && minor >= 6) ? 1_000_000 : 200_000;
  return 200_000;
}

function gptLimit(name) {
  if (/gpt-4\.1|gpt-4-1/.test(name)) return 1_047_576;
  if (/gpt-5/.test(name)) return 400_000;
  if (/gpt-4o|gpt-4-turbo/.test(name)) return 128_000;
  if (/gpt-3\.5/.test(name)) return 16_384;
  return 128_000;
}

export function explainStatus(status, raw) {
  const text = String(raw || "").replace(/\s+/g, " ").slice(0, 400);
  if (status === 401 || status === 403) return "密钥没有被接受。";
  if (status === 404) return "这个地址或模型名不存在。";
  if (status === 429) return "请求太密，或额度用完了。";
  if (status === 400 && /reasoning_content/i.test(text)) return "思考内容没有完整带回，接口拒绝了这一轮。";
  if (status === 400 && /tool.?choice|function.?call|tools?/i.test(text) && /not support|unsupported|invalid/i.test(text)) {
    return "当前模型在这个接口里不接受这套工具调用。";
  }
  if (status === 400 && /thinking|budget_tokens|adaptive/i.test(text)) return "这个模型不接受当前的思考开关。可以关掉思考再试。";
  if (status === 400 && /context|maximum context|too long|context length/i.test(text)) return "请求超过了模型窗口。先压缩较早的序号。";
  if (status >= 500) return "模型服务暂时没有接住。";
  return text.slice(0, 180) || `模型接口返回 ${status}`;
}

export async function streamChat({ config, messages, tools, send, sendThink, signal, sessionId = "" }) {
  const profile = providerProfile(config);
  if (!config.apiKey) throw new Error("还没有密钥。");
  try {
    return await requestStream(profile, config, messages, tools, send, sendThink, signal, false, sessionId);
  } catch (error) {
    if (profile.id === "anthropic" && profile.thinking && error?.retryThinking) {
      return requestStream(profile, config, messages, tools, send, sendThink, signal, true, sessionId);
    }
    throw error;
  }
}

// 装了 bili 引擎时，请求改走本机代理的隧道；引擎没起来就照原样直连。
function routeThroughEngine(built, sessionId) {
  const engine = currentEngine();
  if (!engine?.active()) return built;
  const tunneled = engine.tunnel(built.url);
  if (!tunneled) return built;
  built.url = tunneled;
  // bili 认这个头当会话号：同一会话的压缩块和提示缓存都挂在它身上。
  built.headers["x-session-affinity"] = `arca-${String(sessionId || "local").slice(0, 64)}`;
  return built;
}

function extraHeaders(config, sessionId) {
  const headers = { "user-agent": "run-lite/1.0" };
  let host = "";
  try {
    host = new URL(String(config?.baseUrl ?? "")).hostname.toLowerCase();
  } catch {
    host = "";
  }
  if (host.endsWith("opencode.ai")) {
    headers["x-opencode-session"] = String(sessionId || randomUUID());
  }
  return headers;
}

export async function probeModel(config, signal) {
  if (!config.apiKey) throw new Error("先填写密钥。");
  const real = providerProfile(config);
  const quiet = providerProfile({ ...config, thinking: false });
  const started = Date.now();
  const messages = [
    { role: "system", content: "只回复一个字。" },
    { role: "user", content: "好" },
  ];
  let sample = "";
  if (real.id === "anthropic") {
    const built = anthropicRequest(quiet, config, [{ role: "user", content: "回复一个字：好" }], [], true, false);
    const response = await call(built, signal);
    const raw = await response.text();
    if (!response.ok) throw new Error(explainStatus(response.status, raw));
    let json;
    try {
      json = JSON.parse(raw);
    } catch {
      throw new Error("接口返回的不是 JSON。");
    }
    sample = (json.content ?? []).filter((block) => block.type === "text").map((block) => block.text).join("");
  } else {
    const built = chatRequest(quiet, config, messages, [], true);
    const response = await call(built, signal);
    const raw = await response.text();
    if (!response.ok) throw new Error(explainStatus(response.status, raw));
    let json;
    try {
      json = JSON.parse(raw);
    } catch {
      throw new Error("接口返回的不是 JSON。");
    }
    sample = json.choices?.[0]?.message?.content ?? "";
  }
  return {
    ok: true,
    provider: real.id,
    providerLabel: real.label,
    wireModel: real.wireModel,
    legacy: real.legacy,
    contextLimit: real.contextLimit,
    thinkingKind: real.thinkingKind,
    latencyMs: Date.now() - started,
    sample: String(sample).replace(/\s+/g, " ").trim().slice(0, 40),
  };
}

async function requestStream(profile, config, messages, tools, send, sendThink, signal, legacyThinking, sessionId) {
  const defs = tools ?? [];
  const built = profile.id === "anthropic"
    ? anthropicRequest(profile, config, messages, defs, false, legacyThinking, sessionId)
    : chatRequest(profile, config, messages, defs, false, sessionId);
  const direct = { url: built.url, headers: { ...built.headers } };
  routeThroughEngine(built, sessionId);
  const routed = built.url !== direct.url;
  let response;
  try {
    response = await call(built, signal);
  } catch (error) {
    // 隧道没通就退回直连，免得 bili 一挂整个会话都用不了。
    if (!routed || signal?.aborted) throw error;
    built.url = direct.url;
    built.headers = direct.headers;
    response = await call(built, signal);
  }
  if (!response.ok) {
    if (routed && response.status >= 500) {
      built.url = direct.url;
      built.headers = direct.headers;
      response = await call(built, signal);
    }
  }
  // 429 和 5xx 再给一次机会：上游偶发抽风很常见，等 1.2 秒重试，
  // 仍失败才把原因抛给用户。已经 abort 就不重试。
  if (!response.ok && (response.status === 429 || response.status >= 500) && !signal?.aborted) {
    await new Promise((resolve) => setTimeout(resolve, Number(process.env.ARCA_RETRY_DELAY_MS) || 1200));
    if (!signal?.aborted) response = await call(built, signal);
  }
  if (!response.ok) {
    const detail = await response.text();
    const error = new Error(explainStatus(response.status, detail));
    error.retryThinking = profile.id === "anthropic" && !legacyThinking && response.status === 400 && /adaptive|thinking/i.test(detail);
    throw error;
  }
  if (profile.id === "anthropic") return readAnthropic(response, send, sendThink);
  return readChat(response, send, sendThink);
}

// OpenAI 只有推理模型接受 reasoning_effort：o 系列、gpt-5。gpt-4.1 / gpt-4o 传了会直接 400。
function acceptsEffort(profile) {
  if (profile.id !== "openai") return true;
  return /^(o[1-9]|o\d|gpt-5)/.test(String(profile.wireModel || "").toLowerCase());
}

// 界面上的档位比接口接受的更宽：xhigh/max 压到 high，none 压成各接口认的最低档，
// 免得用户选了个 OpenAI 不认的值直接 400。
function wireEffort(profile, effort) {
  if (profile.id !== "openai") return effort;
  const name = String(profile.wireModel || "").toLowerCase();
  const off = /^gpt-5/.test(name) ? "minimal" : "low";
  const table = { none: off, low: "low", medium: "medium", high: "high", xhigh: "high", max: "high" };
  return table[effort] ?? effort;
}

function chatRequest(profile, config, messages, tools, probe, sessionId = "") {
  const payload = {
    model: profile.wireModel,
    stream: !probe,
    messages: encodeChat(profile, messages, tools.length > 0),
  };
  if (profile.id === "deepseek") payload.thinking = { type: profile.thinking ? "enabled" : "disabled" };
  if (profile.id === "deepseek" && !probe) payload.stream_options = { include_usage: true };
  if (probe) payload.max_tokens = 16;
  if (!probe && config.temperature != null) payload.temperature = config.temperature;
  if (!probe && config.maxTokens != null) payload.max_tokens = config.maxTokens;
  if (!probe && config.effort && acceptsEffort(profile)) payload.reasoning_effort = wireEffort(profile, config.effort);
  if (tools.length && !probe) {
    payload.tools = tools.map((tool) => ({
      type: "function",
      function: {
        name: tool.id,
        description: tool.description,
        parameters: tool.parameters,
      },
    }));
    payload.tool_choice = "auto";
  }
  return {
    url: joinCompletions(config.baseUrl),
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${config.apiKey}`,
      ...extraHeaders(config, sessionId),
    },
    body: payload,
  };
}

function anthropicRequest(profile, config, messages, tools, probe, legacyThinking, sessionId = "") {
  const encoded = encodeAnthropic(messages);
  const payload = {
    model: profile.wireModel,
    stream: !probe,
    max_tokens: probe ? 32 : profile.thinking ? 16_000 : 4_096,
    messages: encoded.messages,
  };
  if (encoded.system) payload.system = encoded.system;
  if (!probe && profile.thinking && !legacyThinking) payload.thinking = { type: "adaptive" };
  if (!probe && profile.thinking && legacyThinking) {
    const budget = { low: 2048, medium: 6000, high: 12_000 }[config.effort] || 4096;
    payload.thinking = { type: "enabled", budget_tokens: budget };
    payload.max_tokens = Math.max(8192, budget + 2048);
  }
  if (!probe && !payload.thinking && config.temperature != null) payload.temperature = config.temperature;
  if (!probe && config.maxTokens != null) {
    payload.max_tokens =
      payload.thinking?.budget_tokens ? Math.max(config.maxTokens, payload.thinking.budget_tokens + 2048) : config.maxTokens;
  }
  if (tools.length && !probe) {
    payload.tools = tools.map((tool) => ({
      name: tool.id,
      description: tool.description,
      input_schema: tool.parameters?.type ? tool.parameters : { type: "object", properties: {} },
    }));
  }
  return {
    url: anthropicMessagesUrl(config.baseUrl),
    headers: {
      "content-type": "application/json",
      "x-api-key": config.apiKey,
      "anthropic-version": "2023-06-01",
      ...extraHeaders(config, sessionId),
    },
    body: payload,
  };
}

function anthropicMessagesUrl(baseUrl) {
  try {
    const url = new URL(baseUrl);
    const path = url.pathname.replace(/\/$/, "");
    if (path.endsWith("/messages")) return `${url.origin}${path}`;
    if (path.endsWith("/v1")) return `${url.origin}${path}/messages`;
    return `${url.origin}/v1/messages`;
  } catch {
    return "https://api.anthropic.com/v1/messages";
  }
}

function joinCompletions(base) {
  const trimmed = String(base || "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(trimmed)) throw new Error("接口地址需要以 http 或 https 开头。");
  if (trimmed.endsWith("/chat/completions")) return trimmed;
  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch {
    return `${trimmed}/chat/completions`;
  }
  // 只给了域名（比如 https://api.moonshot.cn）时补上最常见的 /v1。
  const path = parsed.pathname.replace(/\/+$/, "");
  if (!path) return `${parsed.origin}/v1/chat/completions`;
  return `${trimmed}/chat/completions`;
}

async function call(built, signal) {
  // 首字节超时：只管到响应头到达为止。之后的流式读取不能被这个超时砍断。
  const controller = new AbortController();
  let timedOut = false;
  const relay = () => controller.abort();
  if (signal) {
    // 一个回合里会发很多次请求，监听器不设上限，避免满 10 个就刷警告。
    if (typeof signal.setMaxListeners === "function") signal.setMaxListeners(0);
    if (signal.aborted) controller.abort();
    else signal.addEventListener("abort", relay, { once: true });
  }
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, Number(process.env.ARCA_FIRST_BYTE_MS) || 60_000);
  try {
    const response = await fetch(built.url, {
      method: "POST",
      signal: controller.signal,
      headers: built.headers,
      body: JSON.stringify(built.body),
    });
    clearTimeout(timer);
    return response;
  } catch (error) {
    clearTimeout(timer);
    if (signal?.aborted) {
      const stopped = new Error("已停止");
      stopped.name = "AbortError";
      throw stopped;
    }
    if (timedOut) throw new Error("接口 60 秒没有应答（连响应头都没到）。");
    if (error?.name === "TimeoutError" || error?.name === "AbortError") throw new Error("接口没有在时间内应答。");
    throw new Error("连不上这个接口。");
  }
}

function encodeChat(profile, messages, keepReasoning) {
  return messages.map((message) => {
    const out = { role: message.role, content: message.content ?? "" };
    if (Array.isArray(message.files) && message.files.length) out.content = chatContent(message);
    if (message.role === "assistant" && message.tool_calls?.length) out.tool_calls = message.tool_calls;
    if (message.role === "tool") out.tool_call_id = message.tool_call_id;
    if ((profile.id === "deepseek" || profile.wireModel.startsWith("deepseek")) && profile.thinking && keepReasoning && message.role === "assistant") {
      out.reasoning_content = typeof message.reasoning_content === "string" ? message.reasoning_content : "";
    }
    return out;
  });
}

// 有附件的消息：图片按 image_url 塞进 content 数组，文本附件拼进正文，其余只给一段路径说明。
function chatContent(message) {
  const parts = [String(message.content ?? "")];
  const images = [];
  for (const file of message.files) {
    if (file.kind === "image" && file.url) images.push({ type: "image_url", image_url: { url: file.url } });
    else if (file.kind === "text" && typeof file.text === "string") parts.push(`【附件：${file.name}】\n${file.text}`);
    else if (file.note) parts.push(file.note);
  }
  const text = parts.filter((part) => String(part ?? "").trim()).join("\n\n");
  if (!images.length) return text;
  return [{ type: "text", text: text || "（见下面这些附件）" }, ...images];
}

function encodeAnthropic(messages) {
  const system = [];
  const out = [];
  let pending = [];
  const flush = () => {
    if (!pending.length) return;
    out.push({ role: "user", content: pending });
    pending = [];
  };
  for (const message of messages) {
    if (message.role === "system") {
      if (message.content) system.push(message.content);
      continue;
    }
    if (message.role === "tool") {
      pending.push({
        type: "tool_result",
        tool_use_id: message.tool_call_id,
        content: String(message.content ?? ""),
      });
      continue;
    }
    flush();
    if (message.role === "user") {
      const text = String(message.content ?? "").trim();
      const extra = [];
      const images = [];
      for (const file of message.files ?? []) {
        if (file.kind === "image" && file.data) {
          images.push(file);
          continue;
        }
        if (file.kind === "text" && typeof file.text === "string") extra.push(`【附件：${file.name}】\n${file.text}`);
        else if (file.note) extra.push(file.note);
      }
      const fullText = [text, ...extra].filter(Boolean).join("\n\n");
      if (images.length) {
        const blocks = [];
        if (fullText) blocks.push({ type: "text", text: fullText });
        for (const file of images) {
          blocks.push({ type: "image", source: { type: "base64", media_type: file.mime || "image/png", data: file.data } });
        }
        out.push({ role: "user", content: blocks });
        continue;
      }
      if (!fullText) continue;
      const prev = out.at(-1);
      if (prev?.role === "user" && typeof prev.content === "string") prev.content = `${prev.content}\n\n${fullText}`;
      else out.push({ role: "user", content: fullText });
      continue;
    }
    if (message.role === "assistant") {
      const content = Array.isArray(message.replay) && message.replay.length
        ? message.replay
        : anthropicBlocks(message);
      out.push({ role: "assistant", content });
    }
  }
  flush();
  if (!out.length) out.push({ role: "user", content: "请继续。" });
  return { system: system.join("\n\n"), messages: out };
}

function anthropicBlocks(message) {
  const content = [];
  if (message.content) content.push({ type: "text", text: String(message.content) });
  for (const call of message.tool_calls ?? []) {
    let input = {};
    try {
      input = JSON.parse(call.function?.arguments || "{}");
    } catch {
      input = {};
    }
    content.push({
      type: "tool_use",
      id: call.id,
      name: call.function?.name,
      input,
    });
  }
  if (!content.length) content.push({ type: "text", text: "…" });
  return content;
}

function normalizeUsage(usage) {
  if (!usage || typeof usage !== "object") return null;
  let prompt = Number(usage.prompt_tokens ?? usage.input_tokens ?? usage.inputTokens ?? 0) || 0;
  const completion = Number(usage.completion_tokens ?? usage.output_tokens ?? usage.outputTokens ?? 0) || 0;
  const cacheRead = Number(usage.cache_read_input_tokens ?? 0) || 0;
  const cacheWrite = Number(usage.cache_creation_input_tokens ?? 0) || 0;
  // Anthropic 的 input_tokens 不含缓存读/写，账单口径要把这两块加回来。
  if (usage.input_tokens !== undefined && (cacheRead || cacheWrite)) prompt += cacheRead + cacheWrite;
  const total = Number(usage.total_tokens ?? 0) || prompt + completion;
  const cacheHit =
    Number(
      usage.prompt_cache_hit_tokens ??
        usage.cache_read_input_tokens ??
        usage.prompt_tokens_details?.cached_tokens ??
        usage.input_tokens_details?.cached_tokens ??
        0,
    ) || 0;
  const cacheMiss = Number(usage.prompt_cache_miss_tokens ?? 0) || Math.max(0, prompt - cacheHit);
  if (!prompt && !completion && !total) return null;
  return { prompt, completion, total, cacheHit, cacheMiss, cacheWrite };
}

// 流式接口会把用量拆到多个事件里（Anthropic 尤其明显），要合并而不是互相覆盖。
function mergeUsage(previous, next) {
  if (!next) return previous;
  if (!previous) return next;
  const pick = (a, b) => Math.max(Number(a) || 0, Number(b) || 0);
  const prompt = pick(previous.prompt, next.prompt);
  const completion = pick(previous.completion, next.completion);
  const cacheHit = pick(previous.cacheHit, next.cacheHit);
  return {
    prompt,
    completion,
    // 分帧合并后总量要按合并后的 prompt + completion 重算，否则会偏小。
    total: Math.max(pick(previous.total, next.total), prompt + completion),
    cacheHit,
    cacheMiss: pick(previous.cacheMiss, next.cacheMiss),
    cacheWrite: pick(previous.cacheWrite, next.cacheWrite),
  };
}

async function readChat(response, send, sendThink) {
  const state = { content: "", thinking: "", calls: [], usage: null, finish: null, first: 0, last: 0 };
  // 出字时长：首帧正文/思考到最后一帧之间的间隔。用它算生成速度，
  // 比整轮墙钟（含工具执行与等待）和前端估算都准。
  const mark = () => {
    const now = Date.now();
    if (!state.first) state.first = now;
    state.last = now;
  };
  const { sawDone } = await readSse(response, (json) => {
    if (json.error) {
      const raw = json.error?.message || json.error?.type || "";
      throw new Error(explainStatus(400, raw));
    }
    // 有的家只在最后一帧带 usage，有的分帧带，统一合并取大值，避免后一帧把前一帧覆盖成 0。
    if (json.usage) state.usage = mergeUsage(state.usage, normalizeUsage(json.usage));
    const choice = json.choices?.[0];
    if (!choice) return;
    if (choice.finish_reason) state.finish = String(choice.finish_reason);
    const delta = choice.delta ?? {};
    if (delta.content) {
      state.content += delta.content;
      mark();
      send?.(delta.content);
    }
    const thought = delta.reasoning_content || delta.reasoning || "";
    if (thought && sendThink) {
      state.thinking += thought;
      mark();
      sendThink(thought);
    } else if (thought) state.thinking += thought;
    for (const call of delta.tool_calls ?? []) absorbCall(state.calls, call);
    for (const call of choice.message?.tool_calls ?? []) absorbCall(state.calls, call);
  });
  const result = finish(state);
  // 既没有 finish_reason 也没有 [DONE] 就关了连接：多半是上游中途断开。
  // 已经有内容就照常交回，只标 interrupted 让界面提示可能不完整；一个字都没有才算失败。
  if (!result.finish && !sawDone) {
    if (!result.content.trim() && !result.thinking.trim() && !result.toolCalls.length) {
      throw new Error("模型连接中断了：还没收到任何内容就断了。");
    }
    result.interrupted = true;
  }
  return result;
}

async function readAnthropic(response, send, sendThink) {
  const state = { content: "", thinking: "", calls: [], blocks: [], usage: null, first: 0, last: 0 };
  const mark = () => {
    const now = Date.now();
    if (!state.first) state.first = now;
    state.last = now;
  };
  let sawStop = false;
  const { sawDone } = await readSse(response, (json) => {
    if (json.type === "message_stop") sawStop = true;
    // Anthropic 的输入用量在 message_start 的 json.message.usage 里，
    // message_delta 只回 output_tokens，所以两个事件都要读、并且合并。
    const raw = json.type === "message_start" ? json.message?.usage : json.usage;
    if (raw) state.usage = mergeUsage(state.usage, normalizeUsage(raw));
    if (json.type === "message_delta" && json.delta?.stop_reason) state.finish = String(json.delta.stop_reason);
    if (json.type === "error") throw new Error(explainStatus(400, json.error?.message || ""));
    if (json.type === "content_block_start") {
      const block = json.content_block ?? {};
      state.blocks[json.index] = {
        type: block.type,
        id: block.id || "",
        name: block.name || "",
        text: "",
        thinking: "",
        signature: "",
        partial: "",
      };
      return;
    }
    if (json.type !== "content_block_delta") return;
    const block = state.blocks[json.index];
    if (!block) return;
    const delta = json.delta ?? {};
    if (delta.type === "text_delta" && delta.text) {
      block.text += delta.text;
      state.content += delta.text;
      mark();
      send?.(delta.text);
    } else if (delta.type === "thinking_delta" && delta.thinking) {
      block.thinking += delta.thinking;
      state.thinking += delta.thinking;
      mark();
      sendThink?.(delta.thinking);
    } else if (delta.type === "signature_delta" && delta.signature) {
      block.signature += delta.signature;
    } else if (delta.type === "input_json_delta" && delta.partial_json) {
      block.partial += delta.partial_json;
    }
  });
  const replay = [];
  for (const block of state.blocks) {
    if (!block) continue;
    if (block.type === "thinking") {
      const item = { type: "thinking", thinking: block.thinking };
      if (block.signature) item.signature = block.signature;
      replay.push(item);
    } else if (block.type === "text" && block.text) {
      replay.push({ type: "text", text: block.text });
    } else if (block.type === "tool_use") {
      let input = {};
      try {
        input = block.partial ? JSON.parse(block.partial) : {};
      } catch {
        input = {};
      }
      replay.push({ type: "tool_use", id: block.id, name: block.name, input });
      state.calls.push({ id: block.id, name: block.name, arguments: block.partial || "{}" });
    }
  }
  const result = finish(state);
  if (!result.finish && !sawDone && !sawStop) {
    if (!result.content.trim() && !result.thinking.trim() && !result.toolCalls.length) {
      throw new Error("模型连接中断了：还没收到任何内容就断了。");
    }
    result.interrupted = true;
  }
  if (replay.length) result.replay = replay;
  return result;
}

function absorbCall(calls, call) {
  const index = call.index ?? calls.length;
  if (!calls[index]) calls[index] = { id: "", name: "", arguments: "" };
  if (call.id && !calls[index].id) calls[index].id = call.id;
  const fn = call.function ?? {};
  if (fn.name) calls[index].name += fn.name;
  if (typeof call.name === "string") calls[index].name += call.name;
  if (fn.arguments) calls[index].arguments += fn.arguments;
}

function finish(state) {
  return {
    content: state.content,
    thinking: state.thinking,
    usage: state.usage ?? null,
    finish: state.finish ?? null,
    ms: state.first ? Math.max(0, state.last - state.first) : 0,
    toolCalls: state.calls.filter((call) => call?.name).map((call) => ({
      id: call.id || randomUUID(),
      name: call.name,
      arguments: call.arguments || "{}",
    })),
  };
}

async function readSse(response, onData) {
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let sawDone = false;
  const flush = (text) => {
    for (const line of text.split(/\r?\n/)) {
      // 空行和 ": ping" 心跳都不带 data:，这里一并跳过。
      if (!line.startsWith("data:")) continue;
      const data = line.slice(5).trim();
      if (!data) continue;
      // [DONE] 是 OpenAI 风格的正常收尾标记：记下来，后面用来判断是不是中途断流。
      if (data === "[DONE]") {
        sawDone = true;
        continue;
      }
      try {
        onData(JSON.parse(data));
      } catch (error) {
        if (error instanceof SyntaxError) continue;
        throw error;
      }
    }
  };
  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      buffer += decoder.decode();
      break;
    }
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? "";
    flush(lines.join("\n"));
  }
  // 收尾：最后一个 data: 可能真的没有换行结尾，不能丢。
  if (buffer.trim()) flush(buffer);
  return { sawDone };
}
// 拉取模型清单：各家路径不同，按地址推断，拿不到就把原因说清楚。
function modelsUrl(base) {
  const raw = String(base || "").trim().replace(/\/+$/, "");
  if (!/^https?:\/\//i.test(raw)) throw new Error("接口地址需要以 http 或 https 开头。");
  let url;
  try {
    url = new URL(raw);
  } catch {
    throw new Error("这个地址不是有效的网址。");
  }
  const host = url.hostname.toLowerCase();
  let path = url.pathname.replace(/\/+$/, "");
  if (path.endsWith("/chat/completions")) path = path.slice(0, -"/chat/completions".length);
  if (host.endsWith("anthropic.com")) {
    return `${url.origin}${path.endsWith("/v1") ? path : `${path}/v1`}/models`;
  }
  if (path.endsWith("/openai/v1")) return `${url.origin}${path.slice(0, -"/openai/v1".length)}/v1/models`;
  if (path.endsWith("/v1")) return `${url.origin}${path}/models`;
  if (!path) return host.endsWith("deepseek.com") ? `${url.origin}/models` : `${url.origin}/v1/models`;
  return `${url.origin}${path}/models`;
}

export async function fetchModels(config) {
  const key = String(config?.apiKey ?? "").trim();
  if (!key) throw new Error("先填写密钥。");
  const url = modelsUrl(config?.baseUrl);
  const host = new URL(url).hostname.toLowerCase();
  const headers = { "user-agent": "run-lite/1.0" };
  if (host.endsWith("anthropic.com")) {
    headers["x-api-key"] = key;
    headers["anthropic-version"] = "2023-06-01";
  } else {
    headers.authorization = `Bearer ${key}`;
  }
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(20_000) }).catch((error) => {
    if (error?.name === "TimeoutError") throw new Error("模型清单没有在时间内回来。");
    throw new Error("连不上这个接口。");
  });
  if (!response.ok) throw new Error(explainStatus(response.status, await response.text()));
  const json = await response.json().catch(() => null);
  const rows = Array.isArray(json?.data) ? json.data : Array.isArray(json?.models) ? json.models : Array.isArray(json) ? json : [];
  const ids = rows
    .map((row) => (typeof row === "string" ? row : row?.id ?? row?.name ?? ""))
    .map((id) => String(id).trim())
    .filter(Boolean);
  return [...new Set(ids)].slice(0, 400);
}
