import fs from "node:fs";
import path from "node:path";

const DAY = 86_400_000;
const KEEP_DAYS = 371;
const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

// 和前端 tokens.ts 同一把尺子：非 ASCII 记 1，ASCII 记 0.25。
export function estimateTokens(text) {
  const value = String(text ?? "");
  let tokens = 0;
  for (const character of value) tokens += character.codePointAt(0) > 0x7f ? 1 : 0.25;
  return Math.ceil(tokens);
}

function dayKey(at = Date.now()) {
  const date = new Date(at);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function dayStart(key) {
  const [year, month, day] = key.split("-").map(Number);
  return new Date(year, month - 1, day).getTime();
}

function shiftKey(key, delta) {
  return dayKey(dayStart(key) + delta * DAY);
}

function blankDay() {
  return { input: 0, output: 0, thinking: 0, turns: 0 };
}

function sumDay(target, source) {
  target.input += source.input || 0;
  target.output += source.output || 0;
  target.thinking += source.thinking || 0;
  target.turns += source.turns || 0;
  return target;
}

function dayTotal(day) {
  return (day?.input || 0) + (day?.output || 0) + (day?.thinking || 0);
}

function toolsTokens(tools) {
  if (!Array.isArray(tools)) return 0;
  let tokens = 0;
  for (const tool of tools) {
    tokens += estimateTokens(tool.name) + estimateTokens(tool.summary) + estimateTokens(tool.detail) + 6;
  }
  return tokens;
}

// 一条消息大致吃掉的 token；用户消息算输入，助手消息算输出。
export function messageTokens(message) {
  const content = estimateTokens(message?.content);
  const tools = toolsTokens(message?.tools);
  const thinking = message?.role === "assistant" ? estimateTokens(message?.thinking) : 0;
  return { content, tools, thinking, total: content + tools + thinking };
}

function agentTokens(agent) {
  // 有接口返回的真实用量就用真实的；拿不到（本地意图直达）才按字数估。
  const real = Number(agent?.tokens ?? 0);
  if (real > 0) return real;
  return estimateTokens(agent?.task) + estimateTokens(agent?.detail) + estimateTokens(agent?.summary);
}

function sessionTokens(session) {
  const total = { input: 0, output: 0, thinking: 0, agents: 0 };
  for (const message of session.messages || []) {
    const counted = messageTokens(message);
    if (message.role === "user") total.input += counted.total;
    else {
      total.output += counted.content;
      total.input += counted.tools;
      total.thinking += counted.thinking;
    }
  }
  for (const agent of session.subagents || []) total.agents += agentTokens(agent);
  return total;
}

export class UsageStore {
  constructor(file) {
    this.file = file;
    this.data = { version: 2, seeded: false, days: {}, sessions: {} };
    this.load();
  }

  load() {
    try {
      const parsed = JSON.parse(fs.readFileSync(this.file, "utf8"));
      if (parsed && typeof parsed === "object") {
        this.data = {
          version: Number(parsed.version) || 1,
          seeded: Boolean(parsed.seeded),
          days: parsed.days && typeof parsed.days === "object" ? parsed.days : {},
          sessions: parsed.sessions && typeof parsed.sessions === "object" ? parsed.sessions : {},
        };
      }
    } catch {
      // 第一次运行没有账本，从会话里补一份起点即可。
    }
  }

  save() {
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const temporary = `${this.file}.tmp`;
      fs.writeFileSync(temporary, JSON.stringify(this.data, null, 2));
      fs.renameSync(temporary, this.file);
    } catch {
      // 账本写不进去时，界面上的数字照常由会话估算。
    }
  }

  // 第一次打开新版本时，把已有会话按最后一次更新时间记到对应那天；
  // 之后再出现的会话（历史会话被删除、或别处新建）也会补记，但不会重复记。
  seed(sessions) {
    let changed = false;
    // 账本格式升级时按现有会话重算一次，避免旧账本只记了会话、没记到日格里。
    if (this.data.version !== 2) {
      this.data = { version: 2, seeded: true, days: {}, sessions: {} };
      changed = true;
    }
    if (!this.data.seeded) {
      this.data.seeded = true;
      changed = true;
    }
    for (const session of sessions) {
      if (!session?.id || this.data.sessions[session.id]) continue;
      const counted = sessionTokens(session);
      const key = dayKey(session.updatedAt || Date.now());
      const day = (this.data.days[key] ||= blankDay());
      sumDay(day, {
        input: counted.input,
        output: counted.output,
        thinking: counted.thinking,
        turns: 0,
      });
      this.data.sessions[session.id] = {
        title: session.title || "未命名会话",
        total: counted.input + counted.output + counted.thinking + counted.agents,
        agents: (session.subagents || []).length,
        agentTokens: counted.agents,
        updatedAt: session.updatedAt || Date.now(),
      };
      changed = true;
    }
    if (changed) this.save();
  }

  // 一轮对话结束后记一笔；原来的账本只增不减，删除会话不抹掉历史。
  record(session, sinceSeq = -1) {
    if (!session?.id) return;
    const entry = blankDay();
    for (const message of session.messages || []) {
      if (typeof message.seq === "number" && message.seq < sinceSeq) continue;
      const counted = messageTokens(message);
      if (message.role === "user") entry.input += counted.total;
      else {
        // 模型真正写出来的只有正文和思考；工具结果是喂回去的上下文，算输入。
        entry.output += counted.content;
        entry.thinking += counted.thinking;
        entry.input += counted.tools;
      }
    }
    const agents = (session.subagents || []).filter((agent) => !agent.recorded && (agent.tokens || agent.promptTokens));
    for (const agent of agents) {
      agent.recorded = true;
      entry.output += Number(agent.tokens) || 0;
      entry.input += Number(agent.promptTokens) || 0;
    }
    entry.turns += 1;
    if (entry.input + entry.output + entry.thinking <= 0) return;
    const key = dayKey();
    sumDay((this.data.days[key] ||= blankDay()), entry);
    const previous = this.data.sessions[session.id];
    // 通道分开记：QQ 那边是另一个入口，消耗不该和桌面混在一起看。
    const channel = session.channel === "qq" ? "qq" : "local";
    this.data.sessions[session.id] = {
      title: session.title || "未命名会话",
      channel,
      total: (previous?.total || 0) + entry.input + entry.output + entry.thinking,
      turns: (previous?.turns || 0) + 1,
      agents: (session.subagents || []).length,
      agentTokens: (previous?.agentTokens || 0) + agents.reduce((sum, agent) => sum + (agent.tokens || 0), 0),
      updatedAt: Date.now(),
    };
    this.save();
  }

  // 只把子智能体的 token 记在它自己身上，等这一轮收尾时随 record() 一起入账，避免重复。
  noteAgent(_session, agent) {
    if (!agent) return;
    // 子智能体自己（或在本地意图直达时）没有真实用量就别按字数硬估，那会把账吹大。
    if (!Number(agent.tokens)) agent.tokens = agent.local ? 0 : agentTokens(agent);
    agent.recorded = false;
  }

  // liveIds：当前还存在的会话 id，用来把已删除会话从「会话数 / 最长会话」里剔掉。
  snapshot(liveIds) {
    const live = liveIds ? new Set(liveIds) : null;
    const today = dayKey();
    const days = [];
    for (let index = KEEP_DAYS - 1; index >= 0; index -= 1) {
      const key = shiftKey(today, -index);
      const day = this.data.days[key] || blankDay();
      days.push({
        date: key,
        input: Math.round(day.input || 0),
        output: Math.round(day.output || 0),
        thinking: Math.round(day.thinking || 0),
        total: Math.round(dayTotal(day)),
        turns: Math.round(day.turns || 0),
      });
    }

    const totals = { tokens: 0, input: 0, output: 0, thinking: 0, turns: 0 };
    for (const day of Object.values(this.data.days)) {
      totals.tokens += dayTotal(day);
      totals.input += day.input || 0;
      totals.output += day.output || 0;
      totals.thinking += day.thinking || 0;
      totals.turns += day.turns || 0;
    }
    totals.tokens = Math.round(totals.tokens);
    totals.input = Math.round(totals.input);
    totals.output = Math.round(totals.output);
    totals.thinking = Math.round(totals.thinking);

    const active = new Set(Object.entries(this.data.days).filter(([, day]) => dayTotal(day) > 0).map(([key]) => key));
    let currentStreak = 0;
    let cursor = active.has(today) ? today : shiftKey(today, -1);
    while (active.has(cursor)) {
      currentStreak += 1;
      cursor = shiftKey(cursor, -1);
    }
    let longestStreak = 0;
    let run = 0;
    let previousKey = "";
    for (const key of [...active].sort()) {
      run = previousKey && shiftKey(previousKey, 1) === key ? run + 1 : 1;
      longestStreak = Math.max(longestStreak, run);
      previousKey = key;
    }

    const peak = days.reduce((best, day) => (day.total > best.tokens ? { date: day.date, tokens: day.total } : best), {
      date: "",
      tokens: 0,
    });
    const longest = Object.entries(this.data.sessions)
      .filter(([id]) => !live || live.has(id))
      .reduce(
        (best, [id, entry]) => (entry.total > best.total ? { id, title: entry.title, total: entry.total } : best),
        { id: "", title: "", total: 0 },
      );
    const weekday = Array.from({ length: 7 }, (_, index) => ({ name: WEEKDAYS[index], tokens: 0 }));
    for (const day of days) {
      const date = new Date(`${day.date}T00:00:00`);
      weekday[date.getDay()].tokens += day.total;
    }
    const windowSum = (from, to) => {
      let tokens = 0;
      let turns = 0;
      for (let index = from; index < to; index += 1) {
        const day = days[index];
        if (!day) continue;
        tokens += day.total;
        turns += day.turns;
      }
      return { tokens, turns };
    };
    const last7 = windowSum(days.length - 7, days.length);
    const last30 = windowSum(days.length - 30, days.length);
    const prev30 = windowSum(days.length - 60, days.length - 30);
    const activeDays = days.filter((day) => day.total > 0).length;
    // 平均值的分母要用全历史活跃天数，和 totals（全历史）同一口径；否则超过 371 天就会虚高。
    const activeDaysAll = active.size;
    const liveEntries = Object.entries(this.data.sessions).filter(([id]) => !live || live.has(id));
    const agentSessions = liveEntries.filter(([, entry]) => entry.agents > 0).length;
    const agents = liveEntries.reduce((sum, [, entry]) => sum + (entry.agents || 0), 0);
    const agentTokensTotal = liveEntries.reduce((sum, [, entry]) => sum + (entry.agentTokens || 0), 0);
    const busiest = weekday.reduce((best, entry) => (entry.tokens > best.tokens ? entry : best), weekday[0]);

    // 按入口分开统计：桌面（local）与 QQ 各算一份，总量仍然是两者之和。
    const channels = {
      local: { sessions: 0, tokens: 0, turns: 0 },
      qq: { sessions: 0, tokens: 0, turns: 0 },
    };
    for (const [, entry] of liveEntries) {
      const bucket = entry.channel === "qq" ? channels.qq : channels.local;
      bucket.sessions += 1;
      bucket.tokens += entry.total || 0;
      bucket.turns += entry.turns || 0;
    }
    for (const bucket of Object.values(channels)) {
      bucket.tokens = Math.round(bucket.tokens);
    }

    return {
      generatedAt: Date.now(),
      days,
      today: today,
      todayTokens: days[days.length - 1]?.total || 0,
      yesterdayTokens: days[days.length - 2]?.total || 0,
      totals,
      activeDays,
      currentStreak,
      longestStreak,
      peak,
      longestSession: longest,
      last7,
      last30,
      prev30,
      avgPerActiveDay: activeDaysAll ? Math.round(totals.tokens / activeDaysAll) : 0,
      sessions: liveEntries.length,
      agents,
      agentSessions,
      agentTokens: Math.round(agentTokensTotal),
      channels,
      weekday,
      busiestWeekday: busiest,
    };
  }
}
