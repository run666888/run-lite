import assert from "node:assert/strict";
import test from "node:test";

import { clearAll, publish, subscribe, watchers } from "./hub.mjs";

test("hub：订阅能收到事件，退订后收不到", () => {
  clearAll();
  const got = [];
  const off = subscribe("s1", (event, data) => got.push([event, data]));
  publish("s1", "token", { text: "你" });
  off();
  publish("s1", "token", { text: "好" });
  assert.deepEqual(got, [["token", { text: "你" }]]);
  assert.equal(watchers("s1"), 0);
});

test("hub：会话之间互不串台", () => {
  clearAll();
  const a = [];
  const b = [];
  const offA = subscribe("a", (event) => a.push(event));
  subscribe("b", (event) => b.push(event));
  publish("a", "token", {});
  assert.deepEqual(a, ["token"]);
  assert.deepEqual(b, []);
  offA();
  assert.equal(watchers("a"), 0);
  assert.equal(watchers("b"), 1);
});

test("hub：一个订阅者抛错不影响别人", () => {
  clearAll();
  const seen = [];
  subscribe("s", () => {
    throw new Error("boom");
  });
  subscribe("s", (event) => seen.push(event));
  assert.doesNotThrow(() => publish("s", "done", {}));
  assert.deepEqual(seen, ["done"]);
  clearAll();
  assert.equal(watchers("s"), 0);
});
