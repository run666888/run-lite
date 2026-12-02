import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ignoredHotFile, treeStamp } from "../desktop/hot-rules.mjs";

test("测试文件、临时文件、隐藏文件不触发重启", () => {
  assert.equal(ignoredHotFile("providers.test.mjs"), true);
  assert.equal(ignoredHotFile("runtime\\server.cors.test.mjs"), true);
  assert.equal(ignoredHotFile("server.mjs.arca-tmp"), true);
  assert.equal(ignoredHotFile("server.mjs.arca-tmp.2"), true);
  assert.equal(ignoredHotFile("notes.bak"), true);
  assert.equal(ignoredHotFile("node_modules/pkg/index.mjs"), true);
  assert.equal(ignoredHotFile(".tmp/build.log"), true);
  assert.equal(ignoredHotFile("server.mjs"), false);
  assert.equal(ignoredHotFile("sub/plugins.mjs"), false);
  // 监听不到文件名时交给目录指纹判断，不能一律忽略
  assert.equal(ignoredHotFile(undefined), false);
  assert.equal(ignoredHotFile(""), false);
});

test("目录指纹只看源码：改测试文件不变，改源码必变", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arca-hot-"));
  try {
    fs.writeFileSync(path.join(dir, "server.mjs"), "export const a = 1;\n");
    fs.writeFileSync(path.join(dir, "server.test.mjs"), "// 初始\n");
    const before = treeStamp(dir);
    assert.match(before, /^[0-9a-f]{40}$/);

    fs.writeFileSync(path.join(dir, "server.test.mjs"), "// 改一下测试文件，内容更长一些\n");
    assert.equal(treeStamp(dir), before);

    fs.writeFileSync(path.join(dir, "server.mjs"), "export const a = 2;\n");
    assert.notEqual(treeStamp(dir), before);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("不存在的目录指纹为空字符串", () => {
  assert.equal(treeStamp(path.join(os.tmpdir(), "arca-hot-does-not-exist-9f3a")), "");
});
