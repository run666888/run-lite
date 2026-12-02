// 按 context-billion 的规矩：模型自己写摘要，原文留在会话里，只从送进模型的上下文里拿掉。
export const CONTEXT_LIMIT = 64000;
export const NUDGE_AT = 0.6;

const GUIDANCE = [
  "上下文压缩遵循 context-billion：何时压缩由你决定，不要等着被截断。",
  "compress 用你自己写的摘要盖住一段序号。原文留在会话里，只是不再送进这次请求。",
  "摘要要留下路径、决定和报错原文。对同一段再压一次，会把摘要蒸到第 2 层、第 3 层。",
  "不要压缩当前这条用户问题。decompress 只把原文读回来，不会取消压缩；restore 才把原文真正放回上下文。",
  "search_context 在摘要和被收起的原文里找。acp_status 看占比和压缩块。",
  "效率提醒是建议，不是命令。",
].join("");

export const contextTools = [
  {
    id: "compress",
    name: "压缩上下文",
    description: "用你自己写的摘要盖住一段序号。原文保留。不要覆盖当前用户问题。再压同一段会蒸馏到下一层，最多 3 层。",
    risk: "write",
    parameters: {
      type: "object",
      properties: {
        startSeq: { type: "integer", description: "起始序号，含。" },
        endSeq: { type: "integer", description: "结束序号，含。" },
        summary: { type: "string", description: "你写的高保真摘要，留下路径、决定和报错。" },
        verifiedReadings: {
          type: "array",
          items: { type: "string" },
          description: "这一段里你真正读过并核对过的文件。",
        },
      },
      required: ["startSeq", "endSeq", "summary"],
    },
    planLabel: "压缩上下文",
    preview(args) {
      return `序号 ${args.startSeq}-${args.endSeq}`;
    },
    run(args, _config, _signal, host) {
      return compressRange(host.session, args);
    },
  },
  {
    id: "decompress",
    name: "展开原文",
    description: "只读地取回某块压缩的原文，不取消压缩。传 restore:true 才会把原文真正放回上下文。",
    risk: "read",
    parameters: {
      type: "object",
      properties: {
        blockId: { type: "string", description: "例如 b1。" },
        offset: { type: "integer", description: "从第几条原文继续，默认 0。" },
        restore: { type: "boolean", description: "true 表示撤回这块压缩，原文重新可见。" },
      },
      required: ["blockId"],
    },
    planLabel: "展开原文",
    preview(args) {
      return String(args.blockId ?? "");
    },
    run(args, _config, _signal, host) {
      return decompressBlock(host.session, args);
    },
  },
  {
    id: "search_context",
    name: "检索压缩",
    description: "在压缩摘要和被收起的原文里搜索，结果会指回对应的块。",
    risk: "read",
    parameters: {
      type: "object",
      properties: {
        query: { type: "string", description: "要找的词，至少 2 个字。" },
      },
      required: ["query"],
    },
    planLabel: "检索压缩",
    preview(args) {
      return String(args.query ?? "").slice(0, 80);
    },
    run(args, _config, _signal, host) {
      return searchContext(host.session, args.query);
    },
  },
  {
    id: "acp_status",
    name: "上下文状态",
    description: "查看可见上下文占比、文本/工具/摘要的构成，以及压缩块账本。",
    risk: "read",
    parameters: { type: "object", properties: {} },
    planLabel: "上下文状态",
    preview() {
      return "占比和压缩块";
    },
    run(_args, _config, _signal, host) {
      const view = buildView(host.session);
      const speech = renderStatus(view);
      return { summary: `${Math.round(view.pressure * 100)}% · ${view.blocks.length} 块`, context: speech, speech };
    },
  },
];

export function contextIntent(text) {
  const compact = text.match(/压缩\s*(\d+)\s*[-~到至]\s*(\d+)\s*[：:]\s*([\s\S]+)/);
  if (compact) {
    return {
      id: "compress",
      args: { startSeq: Number(compact[1]), endSeq: Number(compact[2]), summary: compact[3].trim() },
    };
  }
  const revert = text.match(/(?:放回|撤回|还原)\s*(b\d+)/i);
  if (revert) return { id: "decompress", args: { blockId: revert[1].toLowerCase(), restore: true } };
  const open = text.match(/(?:解压|展开)\s*(b\d+)/i);
  if (open) return { id: "decompress", args: { blockId: open[1].toLowerCase() } };
  const found = text.match(/(?:检索上下文|在压缩里找)\s+(.+)/);
  if (found && found[1].trim().length >= 2) return { id: "search_context", args: { query: found[1].trim().slice(0, 80) } };
  if (/(上下文状态|压缩状态|上下文占比)/.test(text)) return { id: "acp_status", args: {} };
  return null;
}

export function estimateTokens(text) {
  const source = String(text ?? "");
  let tokens = 0;
  for (const char of source) {
    tokens += char.codePointAt(0) > 0xff ? 1 : 0.25;
  }
  return Math.ceil(tokens);
}

export function ensureSurface(session) {
  if (!Array.isArray(session.blocks)) session.blocks = [];
  if (!Array.isArray(session.messages)) session.messages = [];
  let max = 0;
  for (const message of session.messages) {
    if (!Number.isInteger(message.seq) || message.seq <= 0) {
      max += 1;
      message.seq = max;
    } else {
      max = Math.max(max, message.seq);
    }
    if (typeof message.shadowed !== "boolean") message.shadowed = false;
  }
  session.nextSeq = max;
}

export function stamp(session, message) {
  ensureSurface(session);
  if (!Number.isInteger(message.seq)) {
    session.nextSeq += 1;
    message.seq = session.nextSeq;
  }
}

export function projectMessages(session, system, options = {}) {
  ensureSurface(session);
  const ordered = [...session.messages].sort((a, b) => a.seq - b.seq);
  const out = [];
  const seen = new Set();
  for (const message of ordered) {
    if (options.skipId && message.id === options.skipId) continue;
    const block = activeBlockAt(session, message.seq);
    if (block) {
      if (!seen.has(block.id)) {
        seen.add(block.id);
        const verified = block.verified?.length ? `\n核对过：${block.verified.join("、")}` : "";
        out.push({
          role: "assistant",
          content: `【摘要 ${block.id} · 第 ${block.tier} 层 · 序号 ${block.startSeq}-${block.endSeq}】\n${block.summary}${verified}`,
        });
      }
      continue;
    }
    if (message.shadowed || !message.content) continue;
    const content = message.role === "assistant" ? stripDriveMarks(message.content, true) : message.content;
    const spoken = message.role === "user" && message.modelNote ? `${content}\n\n${message.modelNote}` : content;
    if (!spoken) continue;
    const item = { role: message.role, content: spoken };
    if (Array.isArray(message.attachments) && message.attachments.length) item.attachments = message.attachments;
    if (options.keepReasoning && message.role === "assistant" && message.thinking) {
      item.reasoning_content = message.thinking;
    }
    if (message.replay) item.replay = message.replay;
    out.push(item);
  }
  const view = buildView(session, options.limit, options.overhead);
  let systemContent = `${system}\n\n${GUIDANCE}`;
  if (options.nudge && view.pressure >= NUDGE_AT && view.pressure < 1) {
    systemContent += `\n\n${nudgeText(view)}`;
    view.nudge = "建议压缩";
  }
  return { messages: [{ role: "system", content: systemContent }, ...out], view };
}

export function compressRange(session, args) {
  ensureSurface(session);
  const start = Number(args.startSeq);
  const end = Number(args.endSeq);
  const summary = String(args.summary ?? "").trim();
  if (!Number.isInteger(start) || !Number.isInteger(end) || end < start) throw new Error("序号范围不对。");
  if (!summary) throw new Error("摘要是空的。请用你自己的话写下路径、决定和报错。");
  const latest = latestUser(session);
  if (latest && latest.seq >= start && latest.seq <= end) {
    throw new Error(`序号 ${latest.seq} 是当前问题，必须留在上下文里。`);
  }
  const inRange = session.messages.filter((message) => message.seq >= start && message.seq <= end);
  if (!inRange.length) throw new Error("这个范围里没有消息。");
  const verified = Array.isArray(args.verifiedReadings)
    ? args.verifiedReadings.map((item) => String(item).slice(0, 120)).filter(Boolean).slice(0, 8)
    : [];
  const same = session.blocks.find((block) => block.active && block.startSeq === start && block.endSeq === end);
  if (same) {
    if (same.tier >= 3) throw new Error(`${same.id} 已经是第 3 层，不再往下蒸。`);
    same.tier += 1;
    same.summary = summary.slice(0, 4000);
    same.verified = verified;
    const speech = `${same.id} 已蒸成第 ${same.tier} 层。原文仍在序号 ${start}-${end}。`;
    return { summary: speech, context: speech, speech };
  }
  for (const block of session.blocks) {
    if (!block.active) continue;
    const overlaps = !(end < block.startSeq || start > block.endSeq);
    if (overlaps) throw new Error(`和已有摘要 ${block.id}（${block.startSeq}-${block.endSeq}）重叠。`);
  }
  const id = `b${session.blocks.filter((block) => block.id?.startsWith("b")).length + 1}`;
  let shadowedTokens = 0;
  for (const message of inRange) {
    shadowedTokens += messageTokens(message);
    message.shadowed = true;
    message.blockId = id;
  }
  session.blocks.push({
    id,
    startSeq: start,
    endSeq: end,
    tier: 1,
    summary: summary.slice(0, 4000),
    verified,
    active: true,
    shadowedTokens,
  });
  const speech = `已用 ${id} 盖住序号 ${start}-${end}，约 ${shadowedTokens} token 不再送进模型。原文还在。`;
  return { summary: `${id} · ${start}-${end}`, context: speech, speech };
}

export function decompressBlock(session, args) {
  ensureSurface(session);
  const block = session.blocks.find((item) => item.id === String(args.blockId ?? "").toLowerCase());
  if (!block) throw new Error("没有这块摘要。");
  if (args.restore) return restoreBlock(session, block.id);
  const originals = session.messages
    .filter((message) => message.seq >= block.startSeq && message.seq <= block.endSeq)
    .sort((a, b) => a.seq - b.seq);
  const offset = Math.max(0, Number(args.offset) || 0);
  const page = [];
  let used = 0;
  for (const message of originals.slice(offset)) {
    const piece = String(message.content ?? "").slice(0, 2000);
    if (page.length && used + piece.length > 7000) break;
    page.push(message);
    used += piece.length;
    if (page.length >= 4) break;
  }
  const next = offset + page.length;
  const body = page.map((message) => `#${message.seq} ${message.role}\n${message.content}`).join("\n\n");
  const more = next < originals.length ? `\n\n还有原文。继续时把 offset 设为 ${next}。压缩没有取消。` : "\n\n压缩没有取消。";
  const context = `块 ${block.id} 的原文（只读）：\n${body}${more}`;
  return { summary: `${block.id} 原文 ${page.length} 条`, context, speech: context.slice(0, 2500) };
}

// 真正把一块摘要撤回：块作废，范围内的原文重新回到上下文。压缩块不删，留作历史。
export function restoreBlock(session, blockId) {
  ensureSurface(session);
  const block = session.blocks.find((item) => item.id === String(blockId ?? "").toLowerCase());
  if (!block) throw new Error("没有这块摘要。");
  if (!block.active) {
    const speech = `${block.id} 早就放回来了。`;
    return { summary: "已经放回", context: speech, speech };
  }
  let restored = 0;
  for (const message of session.messages) {
    if (message.blockId !== block.id) continue;
    message.shadowed = false;
    delete message.blockId;
    restored += 1;
  }
  block.active = false;
  block.restoredAt = Date.now();
  const speech = `${block.id} 已放回上下文，${restored} 条原文重新可见；摘要块留在历史里。`;
  return { summary: `${block.id} 已展开`, context: speech, speech };
}

export function searchContext(session, query) {
  ensureSurface(session);
  const needle = String(query ?? "").trim();
  if (needle.length < 2) throw new Error("至少 2 个字。");
  const hits = [];
  for (const block of session.blocks) {
    if (includes(block.summary, needle)) {
      hits.push(`${block.id} 摘要：${snippet(block.summary, needle)}`);
    }
    for (const message of session.messages) {
      if (message.seq < block.startSeq || message.seq > block.endSeq) continue;
      if (!includes(message.content, needle)) continue;
      hits.push(`${block.id} #${message.seq}：${snippet(message.content, needle)}`);
      if (hits.length >= 8) break;
    }
    if (hits.length >= 8) break;
  }
  const speech = hits.length
    ? `在压缩块里找到 ${hits.length} 处。\n${hits.join("\n")}`
    : session.blocks.length
      ? `压缩块里没有「${needle}」。`
      : "还没有压缩块。可见对话不会进这里。";
  return { summary: hits.length ? `${hits.length} 处` : "没有", context: speech, speech };
}

export function buildView(session, limit = CONTEXT_LIMIT, overhead = 0) {
  ensureSurface(session);
  const cap = Number(limit);
  const windowLimit = Number.isFinite(cap) && cap >= 8000 ? cap : CONTEXT_LIMIT;
  const fixed = Number(overhead) > 0 ? Math.round(Number(overhead)) : 0;
  const latest = latestUser(session);
  const items = [];
  let textTokens = 0;
  let toolTokens = 0;
  let summaryTokens = 0;
  let shadowedTokens = 0;
  const seen = new Set();
  for (const message of [...session.messages].sort((a, b) => a.seq - b.seq)) {
    const block = activeBlockAt(session, message.seq);
    const tokens = messageTokens(message);
    if (block) {
      shadowedTokens += tokens;
      if (!seen.has(block.id)) {
        seen.add(block.id);
        const summary = estimateTokens(block.summary);
        summaryTokens += summary;
        items.push({
          seq: block.startSeq,
          role: "摘要",
          tokens: summary,
          state: "summary",
          preview: `${block.id} 第${block.tier}层 · ${clip(block.summary)}`,
        });
      }
      items.push({
        seq: message.seq,
        role: message.role,
        tokens,
        state: "shadowed",
        preview: clip(message.content),
      });
      continue;
    }
    textTokens += estimateTokens(message.content) + estimateTokens(message.thinking);
    toolTokens += toolOnlyTokens(message);
    items.push({
      seq: message.seq,
      role: message.role,
      tokens,
      state: "visible",
      preview: clip(message.content),
      compressible: Boolean(latest && message.seq !== latest.seq && message.content),
    });
  }
  const visibleTokens = textTokens + toolTokens + summaryTokens + estimateTokens(GUIDANCE) + fixed;
  return {
    limit: windowLimit,
    visibleTokens,
    overheadTokens: fixed,
    shadowedTokens,
    textTokens,
    toolTokens,
    summaryTokens,
    pressure: Number((visibleTokens / windowLimit).toFixed(4)),
    nudge: visibleTokens / windowLimit >= 1 ? "已经满了" : visibleTokens / windowLimit >= NUDGE_AT ? "建议压缩" : "空闲",
    blocks: session.blocks
      .filter((block) => block.active)
      .map((block) => ({
        id: block.id,
        startSeq: block.startSeq,
        endSeq: block.endSeq,
        tier: block.tier,
        summary: block.summary,
        verified: block.verified ?? [],
        shadowedTokens: block.shadowedTokens,
      })),
    restored: session.blocks
      .filter((block) => !block.active)
      .map((block) => ({
        id: block.id,
        startSeq: block.startSeq,
        endSeq: block.endSeq,
        tier: block.tier,
        summary: block.summary,
        restoredAt: block.restoredAt ?? null,
      })),
    items,
  };
}

// 自动压缩：上下文快到窗口时，先把最老的一段用提取式摘要盖住，避免直接撞满。
// 摘要只留角色、开头和工具名，原文仍在会话里，可以 restore 或 decompress 找回。
export const AUTO_COMPACT_AT = 0.92;

export function autoCompact(session, options = {}) {
  ensureSurface(session);
  const limit = Number(options.limit) || CONTEXT_LIMIT;
  const overhead = Number(options.overhead) || 0;
  const view = buildView(session, limit, overhead);
  // force 给终端里的「压缩」用：不等到快满窗口，也把较早的一段收起来。
  if (!options.force && view.pressure < AUTO_COMPACT_AT) return null;
  const latest = latestUser(session);
  const keepRecent = Math.max(2, Number(options.keepRecent) || 4);
  const candidates = [...session.messages]
    .sort((a, b) => a.seq - b.seq)
    .filter((m) => !m.shadowed && m.content && (!latest || m.seq !== latest.seq) && !activeBlockAt(session, m.seq));
  if (candidates.length <= keepRecent) return null;
  const take = candidates.slice(0, candidates.length - keepRecent);
  if (!take.length) return null;
  const start = take[0].seq;
  const end = take[take.length - 1].seq;
  const lines = take.map((message) => {
    const role = message.role === "user" ? "用户" : message.role === "assistant" ? "助手" : String(message.role || "消息");
    const body = oneLine(message.content, 180);
    const tools = (message.tools ?? [])
      .map((tool) => `${tool.name ?? "工具"}：${oneLine(tool.summary, 60)}`)
      .join("；");
    return `#${message.seq} ${role}：${body}${tools ? `（${tools}）` : ""}`;
  });
  const summary = `自动压缩：没有时间逐条写摘要，先把这一段收起。原文在序号 ${start}-${end}，需要细节时用 decompress 或 restore。\n${lines.join("\n")}`.slice(0, 4000);
  const id = `b${session.blocks.filter((block) => block.id?.startsWith("b")).length + 1}`;
  let shadowedTokens = 0;
  for (const message of take) {
    shadowedTokens += messageTokens(message);
    message.shadowed = true;
    message.blockId = id;
  }
  session.blocks.push({
    id,
    startSeq: start,
    endSeq: end,
    tier: 1,
    summary,
    verified: [],
    active: true,
    shadowedTokens,
    auto: true,
  });
  return { id, start, end, shadowedTokens };
}

function oneLine(text, cap) {
  const source = String(text ?? "").replace(/\s+/g, " ").trim();
  return source.length > cap ? `${source.slice(0, cap)}…` : source;
}

function renderStatus(view) {
  const blocks = view.blocks.length
    ? view.blocks.map((block) => `${block.id} 第${block.tier}层 序号 ${block.startSeq}-${block.endSeq} 收起 ${block.shadowedTokens}`).join("\n")
    : "还没有压缩块。";
  return [
    `可见约 ${view.visibleTokens} / ${view.limit}（${Math.round(view.pressure * 100)}%），提醒：${view.nudge}。`,
    `文本 ${view.textTokens}，工具 ${view.toolTokens}，摘要 ${view.summaryTokens}，已收起 ${view.shadowedTokens}。`,
    blocks,
  ].join("\n");
}

function nudgeText(view) {
  const ranges = view.items
    .filter((item) => item.compressible)
    .map((item) => `#${item.seq} ${item.role} ${item.tokens}`)
    .join("\n");
  return [
    "效率提醒：上下文偏满了，可以早点收一收，让后面的步骤保持轻。这不是命令。",
    `可见约 ${view.visibleTokens} token，窗口 ${view.limit}，大约 ${Math.round(view.pressure * 100)}%。`,
    `文本 ${view.textTokens}，工具 ${view.toolTokens}，摘要 ${view.summaryTokens}。`,
    ranges ? `可以压缩的序号：\n${ranges}` : "当前问题要留着。",
    "用 compress 写下摘要，一次收一整段。",
  ].join("\n");
}

function activeBlockAt(session, seq) {
  return session.blocks.find((block) => block.active && seq >= block.startSeq && seq <= block.endSeq);
}

function latestUser(session) {
  return [...session.messages].reverse().find((message) => message.role === "user");
}

function messageTokens(message) {
  return estimateTokens(message.content) + estimateTokens(message.thinking) + toolOnlyTokens(message);
}

function toolOnlyTokens(message) {
  return (message.tools ?? []).reduce((sum, tool) => sum + estimateTokens(tool.summary) + estimateTokens(tool.detail), 0);
}

function clip(text) {
  return String(text ?? "").replace(/\s+/g, " ").slice(0, 80);
}

function includes(hay, needle) {
  return String(hay ?? "").toLowerCase().includes(needle.toLowerCase());
}

function snippet(text, needle) {
  const source = String(text ?? "").replace(/\s+/g, " ");
  const at = source.toLowerCase().indexOf(needle.toLowerCase());
  const from = Math.max(0, at - 24);
  return source.slice(from, from + 90);
}

// 把会话导出成一份可以贴到新会话里的交接文档（对齐 bili export 的语义）。
export function exportHandoff(session, options = {}) {
  ensureSurface(session);
  const full = Boolean(options.full);
  const meta = options.meta ?? {};
  const view = buildView(session, options.limit, options.overhead);
  const ordered = [...session.messages].sort((a, b) => a.seq - b.seq);
  const active = session.blocks.filter((block) => block.active);
  const restored = session.blocks.filter((block) => !block.active);
  const when = new Date(Number(meta.now) || Date.now());
  const timeText = when.toLocaleString("zh-CN", { hour12: false });
  const title = String(meta.title || session.title || "未命名的会话").trim();
  const providers = [meta.model, meta.provider].filter(Boolean).join(" · ");

  const header = [
    `# 会话交接 · ${title}`,
    "",
    "> 这是从 RUN-LITE 会话导出的交接文档。把整篇粘到新会话的开场消息里，接手的一方就能接着做。",
    "",
    `- 导出时间：${timeText}`,
    `- 模型：${providers || "没有记录"}`,
    meta.workspace ? `- 工作区：${meta.workspace}` : "",
    `- 消息：共 ${ordered.length} 条，当前可见约 ${view.visibleTokens} / ${view.limit} token`,
    `- 压缩块：${active.length} 个，收起约 ${view.shadowedTokens} token${restored.length ? `；已放回 ${restored.length} 个` : ""}`,
  ]
    .filter(Boolean)
    .join("\n");

  const goal = session.goal;
  const goalLines = [];
  if (goal) {
    goalLines.push(`- 目标：${goal.objective}`);
    goalLines.push(`- 状态：${goal.status === "done" ? "已完成" : "进行中"}`);
    const tasks = (goal.tasks ?? []).map(
      (task) => `  - [${task.state === "done" ? "x" : task.state === "run" ? "~" : " "}] ${task.label}`,
    );
    if (tasks.length) goalLines.push("- 进度：", ...tasks);
  }
  const todos = Array.isArray(session.todos) ? session.todos : [];
  const todoLines = todos.map(
    (todo) => `- [${todo.status === "completed" ? "x" : todo.status === "in_progress" ? "~" : " "}] ${todo.content}`,
  );

  const blockSections = active.map((block) => {
    const lines = [
      `### ${block.id} · 第 ${block.tier} 层 · 序号 ${block.startSeq}-${block.endSeq} · 收起 ${block.shadowedTokens} token`,
      "",
      block.summary,
    ];
    if (block.verified?.length) lines.push("", `核对过：${block.verified.join("、")}`);
    if (full) {
      lines.push("", "<details><summary>这一段的原文</summary>", "");
      for (const message of ordered) {
        if (message.seq < block.startSeq || message.seq > block.endSeq) continue;
        const text =
          bodyText(message.content, 4000) ||
          `（没有正文${message.thinking ? `，只有 ${message.thinking.length} 字的思考` : ""}）`;
        lines.push(`**#${message.seq} ${roleName(message.role)}**`, "", text, "");
      }
      lines.push("</details>");
    }
    return lines.join("\n");
  });

  const visible = ordered.filter(
    (message) => !activeBlockAt(session, message.seq) && !message.shadowed && String(message.content ?? "").trim(),
  );
  const picked = full ? visible : visible.slice(-40);
  const skipped = visible.length - picked.length;
  const chatSections = picked.map((message) => {
    const lines = [`### #${message.seq} ${roleName(message.role)}`, ""];
    if (message.role === "assistant" && message.thinking) {
      lines.push(`（这一段有 ${message.thinking.length} 字的思考过程，这里只留结论。）`, "");
    }
    lines.push(bodyText(message.content, full ? 6000 : 2600));
    const tools = message.tools ?? [];
    if (tools.length) {
      lines.push("");
      for (const tool of tools.slice(0, 8)) {
        const name = tool.name || tool.label || tool.id || "工具";
        const note = clip(`${tool.summary ?? ""} ${tool.detail ?? ""}`);
        lines.push(`- 用过 ${name}${note ? `：${note}` : ""}`);
      }
    }
    return lines.join("\n");
  });

  const body = [
    header,
    "",
    "## 目标与进度",
    goalLines.length ? goalLines.join("\n") : "- 没有记录目标。",
    "",
    todoLines.length ? "### 待办" : "",
    todoLines.length ? todoLines.join("\n") : "",
    "",
    `## 压缩块摘要（${active.length}）`,
    blockSections.length ? blockSections.join("\n\n") : "没有压缩块。整段对话都是原文。",
    "",
    restored.length ? `## 已放回的块（${restored.length}）` : "",
    restored.length
      ? restored.map((block) => `- ${block.id} · 原序号 ${block.startSeq}-${block.endSeq} · ${clip(block.summary)}`).join("\n")
      : "",
    "",
    `## 最近的对话${skipped ? `（更早的 ${skipped} 条可见消息已略）` : ""}`,
    chatSections.length ? chatSections.join("\n\n") : "没有可见的消息。",
    "",
    "## 接手须知",
    "- 上面每个块只有摘要，细节在里面；需要原文时回老会话里查，别自己补写。",
    "- 路径、决定和报错原样保留，不要顺手改写。",
    "- 先把「目标与进度」对一遍，再决定下一步动哪一个文件。",
  ]
    .filter((line) => line !== "")
    .join("\n\n")
    .replace(/\n{3,}/g, "\n\n");

  const limited = body.length > 240_000 ? `${body.slice(0, 240_000)}\n\n（交接文档过长，已截到 24 万字符。）` : body;
  return {
    markdown: limited,
    filename: handoffName(title, when),
    chars: limited.length,
    stats: {
      messages: ordered.length,
      visible: visible.length,
      included: picked.length,
      blocks: active.length,
      restored: restored.length,
      full,
    },
  };
}

// 自动推进只是段与段之间的进度，不该留在可复制的正文里。
const DRIVE_LINE = /(?:^|\n)[ \t]*▶[ \t]*自动推进[ \t]+\d+[ \t]*\/[ \t]*\d+[ \t]*(?=\n|$)/g;

export function stripDriveMarks(text, trimEdges = false) {
  if (typeof text !== "string" || !text.includes("自动推进")) return text;
  DRIVE_LINE.lastIndex = 0;
  const next = text.replace(DRIVE_LINE, "").replace(/\n{3,}/g, "\n\n");
  if (next === text) return text;
  return trimEdges ? next.trim() : next;
}

export function handoffName(title, when = new Date()) {
  const slug = String(title || "会话")
    .replace(/[\\/:*?"<>|\s]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 24) || "会话";
  const pad = (value) => String(value).padStart(2, "0");
  const stamp = `${when.getFullYear()}${pad(when.getMonth() + 1)}${pad(when.getDate())}-${pad(when.getHours())}${pad(when.getMinutes())}`;
  return `handoff-${slug}-${stamp}.md`;
}

function roleName(role) {
  if (role === "user") return "你";
  if (role === "assistant") return "助手";
  if (role === "tool") return "工具结果";
  return "系统";
}

function bodyText(text, cap) {
  const source = stripDriveMarks(String(text ?? ""), true);
  if (!source) return "";
  if (source.length <= cap) return source;
  return `${source.slice(0, cap)}\n\n（后面还有 ${source.length - cap} 字，已略。）`;
}
