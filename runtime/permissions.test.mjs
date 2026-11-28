import test from "node:test";
import assert from "node:assert/strict";
import { allows, normalizePermissions, permissionTarget, remember } from "./permissions.mjs";

test("权限规则默认开着只读放行", () => {
  const permissions = normalizePermissions(null);
  assert.equal(permissions.autoRead, true);
  assert.deepEqual(permissions.always, []);
  assert.equal(normalizePermissions({ autoRead: false }).autoRead, false);
});

test("命令只记前两段，长一点的同前缀命令也放行", () => {
  const rules = remember(normalizePermissions(null), "run_command", { command: "npm  test -- --watch" });
  assert.equal(rules.always.length, 1);
  assert.equal(rules.always[0].match, "npm test");
  assert.equal(allows(rules, "run_command", { command: "npm test" }), true);
  assert.equal(allows(rules, "run_command", { command: "npm test -- --ui" }), true);
  assert.equal(allows(rules, "run_command", { command: "npm publish" }), false);
  assert.equal(allows(rules, "run_command", { command: "git status" }), false);
});

test("写文件按目录记，能覆盖子目录", () => {
  const rules = remember(normalizePermissions(null), "write_file", { path: "arca\\shell\\src\\App.tsx" });
  assert.equal(rules.always[0].match, "arca/shell/src");
  assert.equal(allows(rules, "write_file", { path: "arca/shell/src/a/b.tsx" }), true);
  assert.equal(allows(rules, "write_file", { path: "arca/runtime/server.mjs" }), false);
});

test("链式命令不会被「npm test」前缀规则吃掉", () => {
  const rules = remember(normalizePermissions(null), "run_command", { command: "npm test" });
  assert.equal(allows(rules, "run_command", { command: "npm test -- --ui" }), true, "普通前缀仍放行");
  assert.equal(allows(rules, "run_command", { command: "npm test\nRemove-Item C:\\Windows" }), false);
  assert.equal(allows(rules, "run_command", { command: "npm test; Remove-Item C:\\Windows" }), false);
  assert.equal(allows(rules, "run_command", { command: "npm test && powershell -enc AAA" }), false);
  assert.equal(allows(rules, "run_command", { command: "npm test | iex" }), false);
  assert.equal(allows(rules, "run_command", { command: "npm test $(whoami)" }), false);
  assert.equal(allows(rules, "run_command", { command: "npm test @(1)" }), false, "数组子表达式");
  // 链式命令点「总是允许」只记整条，不会把前两段放宽。
  const chained = remember(normalizePermissions(null), "run_command", { command: "npm test; rm -rf /" });
  assert.equal(chained.always[0].match, "npm test; rm -rf /");
  assert.equal(allows(chained, "run_command", { command: "npm test; rm -rf /" }), true);
  assert.equal(allows(chained, "run_command", { command: "npm test; Remove-Item C:\\Windows" }), false);
});

test("整类工具记成星号，重复点不会堆规则", () => {
  let rules = remember(normalizePermissions(null), "subagent", { task: "x" });
  assert.equal(permissionTarget("subagent", {}), "*");
  assert.equal(allows(rules, "subagent", { task: "y" }), true);
  rules = remember(rules, "subagent", { task: "z" });
  assert.equal(rules.always.length, 1);
});

test("没有回填的权限对象不会崩", () => {
  assert.equal(allows(null, "run_command", { command: "ls" }), false);
  assert.deepEqual(normalizePermissions("oops").always, []);
});
