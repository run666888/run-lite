// NapCat（OneBot 11）桥：往外发通知、解析收进来的消息。
// 只用全局 fetch，不引入依赖；NapCat 没装、没开、token 填错时都只返回错误，
// 不让 QQ 这条支线把主流程拖死。

import { normalizeSandbox } from "./sandbox.mjs";

const DEFAULT_BASE = "http://127.0.0.1:3000";
// QQ 单条消息有长度上限，长回复按段发，别让接口整条拒掉。
const MAX_CHUNK = 900;

// 按号分权限：白名单里的号默认是 member（独立目录、QQ 沙箱），列成 owner 的号
// 才拿到主工作区、免审批和管理员命令。作者本人一般就一个号，其余留给访客。
export function normalizeUsers(raw) {
  const list = Array.isArray(raw?.users) ? raw.users : [];
  const seen = new Set();
  const users = [];
  for (const item of list.slice(0, 50)) {
    const id = String(typeof item === "string" ? item : item?.id ?? "").replace(/[^\d]/g, "");
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const role = String(typeof item === "object" ? item?.role ?? "" : "").toLowerCase() === "owner" ? "owner" : "member";
    users.push({ id, role });
  }
  return users;
}

export function qqRole(raw, userId) {
  const id = String(userId ?? "").replace(/[^\d]/g, "");
  if (!id) return "member";
  return normalizeUsers(raw).find((item) => item.id === id)?.role ?? "member";
}

export function normalizeQq(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const allow = Array.isArray(source.allow)
    ? source.allow
        .map((item) => String(item).replace(/[^\d]/g, ""))
        .filter(Boolean)
        .slice(0, 20)
    : [];
  return {
    enabled: source.enabled === true,
    baseUrl:
      typeof source.baseUrl === "string" && source.baseUrl.trim()
        ? source.baseUrl.trim().replace(/\/+$/, "")
        : DEFAULT_BASE,
    token: typeof source.token === "string" ? source.token.trim().slice(0, 200) : "",
    // 反向上报的校验串：NapCat 的「HTTP 客户端」里填的那个 token，会以 Bearer 送来。
    secret: typeof source.secret === "string" ? source.secret.trim().slice(0, 200) : "",
    allow,
    notify: source.notify !== false,
    // QQ 通道自己的落点：手机上看不到桌面，给它一个专用目录，别和手头项目混在一起。
    workspace: typeof source.workspace === "string" ? source.workspace.trim().slice(0, 400) : "",
    // 手机上没有审批卡，等 10 分钟等于卡死，所以默认完全允许；
    // 想收回就把它关掉，退回「1 允许 / 2 拒绝」的推送审批。
    autoApprove: source.autoApprove !== false,
    // QQ 通道单独的沙箱档位：默认开，且这个开关只影响 QQ，不动桌面这边。
    sandbox: normalizeSandbox(source.sandbox),
    // 按号分档：owner 拿主工作区、免审批和管理员命令；member 仍是独立目录。
    users: normalizeUsers(source),
  };
}

// 发给前端的版本：不把 token / secret 递出去，只说有没有填。
export function publicQq(raw) {
  const qq = normalizeQq(raw);
  return {
    enabled: qq.enabled,
    baseUrl: qq.baseUrl,
    allow: qq.allow,
    notify: qq.notify,
    workspace: qq.workspace,
    autoApprove: qq.autoApprove,
    sandbox: qq.sandbox,
    users: qq.users,
    hasToken: Boolean(qq.token),
    hasSecret: Boolean(qq.secret),
  };
}

export function chunkText(text, size = MAX_CHUNK) {
  const value = String(text ?? "");
  if (!value) return [];
  const limit = Math.max(50, Number(size) || MAX_CHUNK);
  if (value.length <= limit) return [value];
  const chunks = [];
  let index = 0;
  while (index < value.length) {
    let end = Math.min(value.length, index + limit);
    // 尽量在换行或句号处断开，别把半句话切两半
    if (end < value.length) {
      const window = value.slice(index, end);
      const cut = Math.max(window.lastIndexOf("\n"), window.lastIndexOf("。"), window.lastIndexOf("；"));
      if (cut > limit * 0.5) end = index + cut + 1;
    }
    chunks.push(value.slice(index, end));
    index = end;
  }
  return chunks.slice(0, 6);
}

export async function qqCall(qq, action, payload = {}, timeoutMs = 10_000) {
  const config = normalizeQq(qq);
  if (!config.enabled) throw new Error("QQ 还没打开");
  const url = `${config.baseUrl}/${String(action).replace(/^\/+/, "")}`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(config.token ? { authorization: `Bearer ${config.token}` } : {}),
      },
      body: JSON.stringify(payload ?? {}),
      signal: controller.signal,
    });
    const text = await response.text();
    let data = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!response.ok) {
      throw new Error(`NapCat 返回 ${response.status}：${text.slice(0, 200) || "没有内容"}`);
    }
    if (data && typeof data.retcode === "number" && data.retcode !== 0) {
      throw new Error(`NapCat 报错 ${data.retcode}：${data.message ?? data.wording ?? "未知原因"}`);
    }
    return data;
  } catch (error) {
    if (error && error.name === "AbortError") throw new Error("连 NapCat 超时，确认它还在运行");
    if (error instanceof TypeError) throw new Error(`连不上 NapCat（${config.baseUrl}），确认服务端已开、地址没写错`);
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

export async function sendPrivate(qq, userId, text) {
  const config = normalizeQq(qq);
  if (!config.enabled) throw new Error("QQ 还没打开");
  const id = String(userId ?? "").replace(/[^\d]/g, "");
  if (!id) throw new Error("没有可发送的 QQ 号");
  const chunks = chunkText(text);
  if (!chunks.length) return 0;
  for (const chunk of chunks) {
    await qqCall(config, "send_private_msg", { user_id: Number(id), message: chunk });
  }
  return chunks.length;
}

// 只在打开、且绑定了收件人时静默发一条；失败不抛给调用方，主流程照常。
export async function sendQqNotice(qq, userId, text) {
  const config = normalizeQq(qq);
  if (!config.enabled || !config.notify || !userId) return { sent: false };
  try {
    await sendPrivate(config, userId, text);
    return { sent: true };
  } catch (error) {
    return { sent: false, error: error instanceof Error ? error.message : "发送失败" };
  }
}

export function eventText(event) {
  const message = event?.message ?? event?.raw_message ?? "";
  if (typeof message === "string") return message.trim();
  if (Array.isArray(message)) {
    return message
      .map((segment) => (segment?.type === "text" ? String(segment?.data?.text ?? "") : ""))
      .join("")
      .trim();
  }
  return "";
}

export function allowedUser(qq, userId) {
  const config = normalizeQq(qq);
  const id = String(userId ?? "").replace(/[^\d]/g, "");
  if (!id) return false;
  // owner 即使没写进 allow 也放行，省得两处都要维护。
  if (qqRole(config, id) === "owner") return true;
  if (!config.allow.length) return false;
  return config.allow.includes(id);
}

// 给反向上报做校验：配了 secret 就必须对得上（Bearer 或裸值都认）。
export function verifySecret(qq, header) {
  const config = normalizeQq(qq);
  if (!config.secret) return true;
  const raw = String(header ?? "").trim();
  const value = raw.toLowerCase().startsWith("bearer ") ? raw.slice(7).trim() : raw;
  return value === config.secret;
}

// 让模型能主动指定收件人发消息：不是回给发消息的人，而是发给某个号。
export const qqSendTool = {
  id: "qq_send",
  name: "发 QQ 消息",
  description:
    "用 NapCat 给指定的 QQ 号发一条私聊消息。收件人由你指定，不一定是这次发消息的人；只发文字，不复读别人的内容。",
  risk: "write",
  parameters: {
    type: "object",
    properties: {
      userId: { type: "string", description: "收件人的 QQ 号，纯数字。" },
      text: { type: "string", description: "要发出去的文字，可以多行。" },
    },
    required: ["userId", "text"],
  },
  planLabel: "发 QQ 消息",
  preview(args) {
    const target = String(args.userId ?? "").trim() || "（空）";
    const text = String(args.text ?? "").trim();
    return `QQ → ${target}：${text.slice(0, 40)}`;
  },
  async run(args, config) {
    const qq = normalizeQq(config.qq);
    if (!qq.enabled) throw new Error("QQ 桥没打开：先在设置里打开，再让我发消息。");
    const userId = String(args.userId ?? "").replace(/[^\d]/g, "");
    const text = String(args.text ?? "").trim();
    if (!userId) throw new Error("要先说发给谁（QQ 号）。");
    if (!text) throw new Error("消息内容是空的。");
    await sendPrivate(qq, userId, text);
    return {
      summary: `已发给 ${userId}`,
      detail: text.slice(0, 2000),
      context: `工具「发 QQ 消息」：已把下面这段发给 ${userId}。\n${text.slice(0, 2000)}`,
      speech: `发给 ${userId} 了。`,
    };
  },
};

