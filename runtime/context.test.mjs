import test from "node:test";
import assert from "node:assert/strict";

import { AUTO_COMPACT_AT, autoCompact, buildView, projectMessages, stripDriveMarks } from "./context.mjs";

function makeSession(count = 12, chars = 400) {
  const session = { id: "s1", workspace: "", blocks: [], messages: [], nextSeq: 0 };
  for (let index = 0; index < count; index += 1) {
    session.messages.push({
      seq: index + 1,
      role: index % 2 === 0 ? "user" : "assistant",
      content: `${index + 1} `.padEnd(chars, "字"),
      thinking: "",
      tools: [],
      shadowed: false,
    });
  }
  session.nextSeq = count;
  return session;
}

test("buildView 把系统提示和工具定义算进可见量", () => {
  const session = makeSession(2, 100);
  const plain = buildView(session, 10_000, 0);
  const withOverhead = buildView(session, 10_000, 4000);
  assert.equal(withOverhead.overheadTokens, 4000);
  assert.equal(withOverhead.visibleTokens - plain.visibleTokens, 4000);
  assert.ok(withOverhead.pressure > plain.pressure);
});

test("autoCompact 在压力超过阈值时收起最老的一段并保留最近几条", () => {
  const session = makeSession(14, 800);
  const before = session.messages.length;
  const view = buildView(session, 12_000, 6000);
  assert.ok(view.pressure >= AUTO_COMPACT_AT, `pressure ${view.pressure}`);
  const result = autoCompact(session, { limit: 12_000, overhead: 6000, keepRecent: 4 });
  assert.ok(result, "应该压缩");
  assert.equal(result.id, "b1");
  assert.equal(session.blocks.length, 1);
  assert.equal(session.blocks[0].auto, true);
  const shadowed = session.messages.filter((message) => message.shadowed);
  assert.equal(shadowed.length, result.end - result.start + 1);
  assert.ok(shadowed.length < before, "不能全收起");
  const visible = session.messages.filter((message) => !message.shadowed);
  assert.equal(visible.length, 5, "保留最近 4 条 + 当前问题");
  assert.equal(visible[visible.length - 1].seq, before, "最新消息必须保留");
});

test("autoCompact 压力不高时不动", () => {
  const session = makeSession(4, 100);
  assert.equal(autoCompact(session, { limit: 64_000, overhead: 0 }), null);
  assert.equal(session.blocks.length, 0);
});

test("force 时不等压力到阈值也收起较早的一段", () => {
  const session = makeSession(8, 80);
  assert.equal(autoCompact(session, { limit: 64_000, overhead: 0 }), null);
  const forced = autoCompact(session, { limit: 64_000, overhead: 0, force: true, keepRecent: 2 });
  assert.ok(forced);
  assert.equal(forced.id, "b1");
  assert.ok(session.messages.some((message) => message.shadowed));
  assert.ok(session.messages.some((message) => !message.shadowed));
});

test("自动推进标记不留在正文里", () => {
  const raw = "第一段\n\n▶ 自动推进 1/7\n\n\n\n▶ 自动推进 2/7\n\n第二段";
  assert.equal(stripDriveMarks(raw, true), "第一段\n\n第二段");
  assert.equal(stripDriveMarks("▶ 自动推进 1/7", true), "");
  assert.equal(stripDriveMarks("请说明自动推进是什么", true), "请说明自动推进是什么");
  const session = makeSession(0);
  session.messages.push({
    seq: 1,
    role: "assistant",
    content: "结果\n\n▶ 自动推进 1/7\n\n",
    thinking: "",
    tools: [],
    shadowed: false,
  });
  session.nextSeq = 1;
  const packed = projectMessages(session, "sys");
  const assistant = packed.messages.find((message) => message.role === "assistant");
  assert.equal(assistant?.content, "结果");
});

test("压缩后的投影用摘要覆盖原文，最新问题仍在", () => {
  const session = makeSession(14, 800);
  autoCompact(session, { limit: 12_000, overhead: 6000, keepRecent: 4 });
  const packed = projectMessages(session, "", { limit: 12_000, overhead: 6000 });
  const summary = packed.messages.find((message) => message.content?.includes("自动压缩"));
  assert.ok(summary, "投影里应该有自动摘要块");
  const last = packed.messages[packed.messages.length - 1];
  assert.equal(last.role, "assistant");
});
