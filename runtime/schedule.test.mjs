import test from "node:test";
import assert from "node:assert/strict";
import { PARALLEL_READS, toolWaves } from "./schedule.mjs";

const read = (name) => ({ name });
const isParallel = (call) => PARALLEL_READS.has(call.name);

test("连续的只读调用合成一波", () => {
  const waves = toolWaves(
    [read("read_file"), read("grep"), read("list_dir")],
    isParallel,
  );
  assert.equal(waves.length, 1);
  assert.deepEqual(
    waves[0].map((call) => call.name),
    ["read_file", "grep", "list_dir"],
  );
});

test("写入把前后的只读拆开，写入自己单独一轮", () => {
  const waves = toolWaves(
    [read("read_file"), read("write_file"), read("grep"), read("replace_text"), read("web_search")],
    isParallel,
  );
  assert.deepEqual(
    waves.map((wave) => wave.map((call) => call.name)),
    [["read_file"], ["write_file"], ["grep"], ["replace_text"], ["web_search"]],
  );
});

test("提问和展开原文不并进只读波", () => {
  assert.equal(PARALLEL_READS.has("ask_user_question"), false);
  assert.equal(PARALLEL_READS.has("decompress"), false);
  const waves = toolWaves([read("read_file"), read("ask_user_question"), read("grep")], isParallel);
  assert.equal(waves.length, 3);
});

test("没有调用就是空的", () => {
  assert.deepEqual(toolWaves([], isParallel), []);
});
