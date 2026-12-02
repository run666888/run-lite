import assert from "node:assert/strict";
import test from "node:test";
import { BiliEngine, biliSummary, pickSession } from "./bili.mjs";

const sample = {
  sessions: [
    {
      id: "arca-old",
      requests: 3,
      contextTokens: 100,
      contextWindow: 1000,
      blocks: 1,
      cacheHitPct: 50,
      inputTokens: 900,
      outputTokens: 30,
      lastSeen: "2026-11-30T10:00:00.000Z",
    },
    {
      id: "arca-new",
      requests: 71,
      contextTokens: 45223,
      contextWindow: 1000000,
      blocks: 19,
      cacheHitPct: 96,
      inputTokens: 71625399,
      outputTokens: 581149,
      lastSeen: "2026-11-30T14:46:13.126Z",
    },
  ],
};

test("pickSession 按 id 精确取会话", () => {
  assert.equal(pickSession(sample, "arca-old").requests, 3);
  assert.equal(pickSession(sample, "arca-new").blocks, 19);
});

test("pickSession 找不到就返回 null，不乱挑", () => {
  assert.equal(pickSession(sample, "arca-missing"), null);
});

test("pickSession 不给会话时回退到最近活跃的那条", () => {
  const hit = pickSession(sample, "");
  assert.equal(hit.id, "arca-new");
  assert.equal(pickSession(undefined, ""), null);
  assert.equal(pickSession({}, ""), null);
});

test("biliSummary 把统计摊平成面板字段", () => {
  const brief = biliSummary(pickSession(sample, ""));
  assert.deepEqual(brief, {
    contextTokens: 45223,
    contextWindow: 1000000,
    blocks: 19,
    requests: 71,
    cacheHitPct: 96,
    inputTokens: 71625399,
    outputTokens: 581149,
  });
  assert.equal(biliSummary(null), null);
});

test("前端只给短号时按前缀匹配到完整 uuid", () => {
  const uuid = {
    sessions: [
      {
        id: "arca-88c8e09c-852b-4d23-abd7-2fadecfb0731",
        lastSeen: "2026-11-30T15:37:25.219Z",
        blocks: 22,
        contextTokens: 40338,
      },
      {
        id: "arca-11aaaaaa-1111-2222-3333-444444444444",
        lastSeen: "2026-11-30T09:00:00.000Z",
        blocks: 3,
      },
    ],
  };
  // 会话列表里显示的前 8 位
  assert.equal(pickSession(uuid, "88c8e09c").blocks, 22);
  // 带 arca- 前缀的短号
  assert.equal(pickSession(uuid, "arca-88c8e09c").blocks, 22);
  // 完整 uuid 仍然精确命中
  assert.equal(pickSession(uuid, "arca-88c8e09c-852b-4d23-abd7-2fadecfb0731").blocks, 22);
  // 完全对不上时不许乱挑
  assert.equal(pickSession(uuid, "zzzz"), null);
});

test("短号命中多条时取最近活跃的那条", () => {
  const multi = {
    sessions: [
      { id: "arca-abcd-1", lastSeen: "2026-11-30T01:00:00.000Z", blocks: 1 },
      { id: "arca-abcd-2", lastSeen: "2026-11-30T05:00:00.000Z", blocks: 2 },
    ],
  };
  assert.equal(pickSession(multi, "abcd").blocks, 2);
});

test("sessionSummary 默认只认 30 秒内的数，放宽后能读几分钟前的", () => {
  const engine = new BiliEngine({ root: process.cwd(), dataDir: process.cwd() });
  const now = Date.now();
  engine.sessions.set("arca-a", { at: now, contextTokens: 40000, contextWindow: 1000000, blocks: 20 });
  engine.sessions.set("arca-b", { at: now - 5 * 60_000, contextTokens: 61000, contextWindow: 1000000, blocks: 21 });
  assert.equal(engine.sessionSummary("arca-a").contextTokens, 40000);
  assert.equal(engine.sessionSummary("arca-b"), null);
  // 冷启动、手动压缩之后缓存本来就不新鲜，放宽一点也不能退回本地估算
  assert.equal(engine.sessionSummary("arca-b", 10 * 60_000).contextTokens, 61000);
  // 窗口太小说明引擎还没算好，宁可不显示也不显示错的
  engine.sessions.set("arca-c", { at: now, contextTokens: 1, contextWindow: 0, blocks: 0 });
  assert.equal(engine.sessionSummary("arca-c", 60_000), null);
});

test("逐会话缓存没命中时退回整份 stats 快照，别让面板掉回本地估算", () => {
  const engine = new BiliEngine({ root: process.cwd(), dataDir: process.cwd() });
  const now = Date.now();
  // 面板轮询 /sessions 时，sessions Map 可能还是空的（只在 /engine 之后才填）
  engine.statsCache = {
    sessions: [
      { id: "arca-88c8e09c-852b-4d23-abd7-2fadecfb0731", contextTokens: 63214, contextWindow: 1_000_000, blocks: 25, lastSeen: now },
    ],
  };
  engine.statsAt = now;
  const hit = engine.sessionSummary("88c8e09c-852b-4d23-abd7-2fadecfb0731");
  assert.equal(hit.contextTokens, 63214);
  assert.equal(hit.blocks, 25);
  assert.equal(hit.source, "snapshot");
  // 快照过期也不行
  engine.statsAt = now - 20 * 60_000;
  assert.equal(engine.sessionSummary("88c8e09c", 5 * 60_000), null);
  // 快照里窗口为 0 同样视为没算好
  engine.statsAt = now;
  engine.statsCache = { sessions: [{ id: "arca-zzz", contextTokens: 5, contextWindow: 0, blocks: 0 }] };
  assert.equal(engine.sessionSummary("zzz"), null);
});
