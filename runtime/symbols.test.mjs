import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { formatSymbols, searchSymbols } from "./symbols.mjs";

test("符号搜索能分开定义和引用", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "arca-symbols-"));
  fs.mkdirSync(path.join(root, "src"));
  fs.writeFileSync(
    path.join(root, "src", "box.ts"),
    "export class Box {\n  open() { return true }\n}\n",
  );
  fs.writeFileSync(path.join(root, "src", "use.ts"), "import { Box } from './box'\nconst item = new Box()\n");
  const found = searchSymbols(root, "Box");
  assert.equal(found.defs.length, 1);
  assert.match(found.defs[0], /class src\/box\.ts:1/);
  assert.ok(found.refs.some((line) => line.startsWith("src/use.ts:2")));
  const text = formatSymbols(found);
  assert.match(text, /定义 1 处/);
  assert.match(text, /引用/);
});

test("小写查询也能找到定义", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "arca-symbols-"));
  fs.writeFileSync(path.join(root, "main.py"), "def greet(name):\n    return name\ngreet('a')\n");
  const found = searchSymbols(root, "greet");
  assert.equal(found.defs.length, 1);
  assert.match(found.defs[0], /function main\.py:1/);
  assert.equal(found.refs.length, 1);
});
