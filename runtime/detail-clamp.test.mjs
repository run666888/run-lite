import assert from "node:assert/strict";
import test from "node:test";
import { clampDetail, clampSessionDetail, detailMax } from "./detail-clamp.mjs";

test("detailMax 默认 20000，环境变量能改，太小则回落", () => {
  const before = process.env.ARCA_TOOL_DETAIL_MAX;
  try {
    delete process.env.ARCA_TOOL_DETAIL_MAX;
    assert.equal(detailMax(), 20_000);
    process.env.ARCA_TOOL_DETAIL_MAX = "30000";
    assert.equal(detailMax(), 30_000);
    process.env.ARCA_TOOL_DETAIL_MAX = "10";
    assert.equal(detailMax(), 20_000);
    process.env.ARCA_TOOL_DETAIL_MAX = "abc";
    assert.equal(detailMax(), 20_000);
  } finally {
    if (before == null) delete process.env.ARCA_TOOL_DETAIL_MAX;
    else process.env.ARCA_TOOL_DETAIL_MAX = before;
  }
});

test("没超上限时原样返回，cut 为 0", () => {
  const result = clampDetail("短的输出", 1_000);
  assert.equal(result.text, "短的输出");
  assert.equal(result.cut, 0);
});

test("超上限时截断并注明丢了多少字", () => {
  const input = "字".repeat(2_500);
  const result = clampDetail(input, 1_000);
  assert.equal(result.cut, 1_500);
  assert.ok(result.text.startsWith("字".repeat(1_000)), "前 1000 字要保留");
  assert.ok(result.text.includes("后面 1500 字没有保存"), "尾部要标出丢了多少");
});

test("clampSessionDetail 就地截断工具输出，重复调用不再截", () => {
  const session = {
    messages: [
      { role: "assistant", tools: [{ id: "a", detail: "x".repeat(3_000) }, { id: "b", detail: "短" }] },
      { role: "user", content: "hi" },
    ],
  };
  const first = clampSessionDetail(session, 1_000);
  assert.equal(first, 2_000);
  assert.equal(session.messages[0].tools[0].detailCut, 2_000);
  assert.ok(session.messages[0].tools[0].detail.length < 3_000);
  assert.equal(session.messages[0].tools[1].detail, "短", "没超限的不要动");
  assert.equal(session.messages[0].tools[1].detailCut, undefined);

  const second = clampSessionDetail(session, 1_000);
  assert.equal(second, 0, "第二次调用应当没有可截的");
});

test("空会话、缺字段、非字符串 detail 都不炸", () => {
  assert.equal(clampSessionDetail(null), 0);
  assert.equal(clampSessionDetail({}), 0);
  assert.equal(clampSessionDetail({ messages: [{ tools: [{ detail: 42 }, null] }] }), 0);
  assert.equal(clampDetail(null, 1_000).text, "");
});
