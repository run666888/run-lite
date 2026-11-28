import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { loadPlugins } from "./plugins.mjs";

function makePlugin(tools) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "arca-plugins-"));
  const dir = path.join(root, "demo");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "plugin.json"),
    JSON.stringify({ id: "demo", name: "演示", entry: "index.mjs", tools }),
  );
  fs.writeFileSync(
    path.join(dir, "index.mjs"),
    "export const tools = { a: () => 1, b: () => 2, c: () => 3 };\n",
  );
  return root;
}

test("没写 risk 的插件工具按写操作处理", async () => {
  const root = makePlugin([{ id: "a", name: "A" }]);
  const plugins = await loadPlugins(root);
  assert.equal(plugins[0].enabled, true);
  assert.equal(plugins[0].tools[0].risk, "write");
});

test("乱写 risk 也按写操作处理", async () => {
  const root = makePlugin([{ id: "b", name: "B", risk: "danger" }]);
  const plugins = await loadPlugins(root);
  assert.equal(plugins[0].tools[0].risk, "write");
});

test("明说 read 的才当只读", async () => {
  const root = makePlugin([{ id: "c", name: "C", risk: "read" }]);
  const plugins = await loadPlugins(root);
  assert.equal(plugins[0].tools[0].risk, "read");
});
