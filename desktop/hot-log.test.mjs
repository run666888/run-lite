// hot-log 的摘要逻辑回归测试：node --test hot-log.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { summarize } from "./hot-log.mjs";

const line = (iso, text) => `${iso} ${text}`;

test("没有装载行时明确报未装载", () => {
  const result = summarize(`${line("2026-11-30T11:00:00.000Z", "启动运行时，端口 3871")}\n`);
  assert.equal(result.loaded, false);
  assert.equal(result.last, "2026-11-30T11:00:00.000Z");
});

test("只统计最后一次装载之后的部分", () => {
  const text = [
    line("2026-11-30T11:00:00.000Z", "hot guard v2 已装载（旧）"),
    line("2026-11-30T11:00:01.000Z", "hot reload runtime"), // 旧进程，不应计入
    line("2026-11-30T11:47:36.000Z", "hot guard v2 已装载（临时文件过滤 / 500ms 合并）"),
    line("2026-11-30T11:47:40.000Z", "watch ui: assets/index-CmqL_9Eu.js"),
    line("2026-11-30T11:47:40.100Z", "watch runtime: server.mjs.arca-tmp"),
    line("2026-11-30T11:48:00.000Z", "hot reload skipped (ui 没变)"),
    line("2026-11-30T11:49:00.000Z", "hot reload runtime"),
    line("2026-11-30T11:49:02.000Z", "启动运行时，端口 3871"),
    line("2026-11-30T11:49:02.300Z", "运行时端口未变，界面不重载"),
  ].join("\n");
  const result = summarize(text);
  assert.equal(result.loaded, true);
  assert.equal(result.at, "2026-11-30T11:47:36.000Z");
  assert.equal(result.counts.watch, 2);
  assert.equal(result.counts.skipped, 1);
  assert.equal(result.counts.deferred, 0);
  assert.equal(result.counts.runtime, 1);
  assert.equal(result.counts.ui, 0);
  assert.equal(result.counts.portKept, 1);
  assert.equal(result.restarts, 1);
  assert.match(result.verdict, /2 次判定里真正重载了 1 次/);
  assert.equal(result.recent.at(-1).body, "运行时端口未变，界面不重载");
});

test("装载后毫无事件时给静默结论", () => {
  const text = [line("2026-11-30T11:47:36.000Z", "hot guard v2 已装载")].join("\n");
  const result = summarize(text);
  assert.equal(result.loaded, true);
  assert.equal(result.restarts, 0);
  assert.match(result.verdict, /静默/);
});

test("忙碌自愈与推迟各自计数，CRLF 也能读", () => {
  const text = [
    line("2026-11-30T11:47:36.000Z", "hot guard v2 已装载"),
    line("2026-11-30T11:50:00.000Z", "hot reload deferred (runtime)"),
    line("2026-11-30T11:50:08.000Z", "hot busy 按运行时实际状态复位"),
    line("2026-11-30T11:50:09.000Z", "hot reload runtime"),
  ].join("\r\n");
  const result = summarize(text);
  assert.equal(result.counts.deferred, 1);
  assert.equal(result.counts.busyHeal, 1);
  assert.equal(result.counts.runtime, 1);
});
