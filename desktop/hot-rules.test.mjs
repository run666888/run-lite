// hot-rules 的回归测试：node --test hot-rules.test.mjs
// 这些规则一旦被改坏，表现是「保存一次源码就重启运行时 / 整页刷新」，很难在运行时看出来，
// 所以用测试锁住：该挡的挡住，该放行的放行，指纹只在真实变化时改变。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { changedSince, ignoredHotFile, treeStamp } from "./hot-rules.mjs";

test("临时态与中间产物必须被忽略", () => {
  const blocked = [
    "server.mjs.arca-tmp",
    "runtime/tools.mjs.arca-tmp",
    "context.mjs.tmp",
    "App.tsx.bak",
    "notes.swp",
    "config.json~",
    ".env",
    "node_modules/electron/index.js",
    "runtime/__pycache__/tools.cpython-311.pyc",
    "runtime/tools.test.mjs",
    "runtime/usage.test.js",
    "logs/runtime.log",
  ];
  for (const file of blocked) {
    assert.equal(ignoredHotFile(file), true, `应忽略：${file}`);
  }
});

test("源码与产物必须放行", () => {
  const allowed = [
    "server.mjs",
    "runtime/context.mjs",
    "runtime/tools.mjs",
    "App.tsx",
    "index.html",
    "assets/editor.worker-BCzxt1at.js",
    "assets/index-CmqL_9Eu.js",
    "assets/monaco-m7IbwLew.css",
  ];
  for (const file of allowed) {
    assert.equal(ignoredHotFile(file), false, `应放行：${file}`);
  }
});

test("空值与相对写法不崩", () => {
  assert.equal(ignoredHotFile(undefined), false);
  assert.equal(ignoredHotFile(""), false);
  assert.equal(ignoredHotFile("./"), false);
  // fs.watch 在 Windows 上可能给 .\server.mjs，"." 不是隐藏文件
  assert.equal(ignoredHotFile(".\\server.mjs"), false);
  assert.equal(ignoredHotFile("./runtime/tools.mjs"), false);
});

test("目录不存在时指纹为空串而不是抛错", () => {
  const missing = path.join(os.tmpdir(), `hot-rules-none-${process.pid}-${Date.now()}`);
  assert.equal(treeStamp(missing), "");
});

test("指纹：内容不变则稳定，改动源码则变，只碰临时文件则不变", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "hot-rules-"));
  try {
    fs.writeFileSync(path.join(dir, "server.mjs"), "export const a = 1;\n");
    fs.mkdirSync(path.join(dir, "assets"));
    fs.writeFileSync(path.join(dir, "assets", "index-abc12345.js"), "console.log(1);\n");

    const first = treeStamp(dir);
    assert.equal(treeStamp(dir), first, "未改动时指纹必须一致");

    // 只写临时文件与测试文件：指纹不能变，否则一次保存会多触发一次重启
    fs.writeFileSync(path.join(dir, "server.mjs.arca-tmp"), "写一半\n");
    fs.writeFileSync(path.join(dir, "server.test.mjs"), "import test from 'node:test';\n");
    assert.equal(treeStamp(dir), first, "临时文件和测试文件不应改变指纹");

    // 改内容必须改变指纹
    fs.writeFileSync(path.join(dir, "server.mjs"), "export const a = 2;\n");
    const second = treeStamp(dir);
    assert.notEqual(second, first, "源码变化必须改变指纹");

    // 只把 mtime 往后推、内容不变，也要改变指纹（覆盖写入同一份内容也算一次真实构建）
    const later = new Date(Date.now() + 5000);
    fs.utimesSync(path.join(dir, "server.mjs"), later, later);
    assert.notEqual(treeStamp(dir), second, "mtime 变化必须改变指纹");

    // 新增文件必须改变指纹
    const third = treeStamp(dir);
    fs.writeFileSync(path.join(dir, "cli.mjs"), "export const c = 3;\n");
    assert.notEqual(treeStamp(dir), third, "新增源码必须改变指纹");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("changedSince：首次视为变了，相同指纹不再重载", () => {
  assert.equal(changedSince(undefined, "abc"), true, "没有记录时必须重载");
  assert.equal(changedSince(undefined, ""), true, "目录不存在（空串）也算变了");
  assert.equal(changedSince("abc", "abc"), false, "指纹相同不重载");
  assert.equal(changedSince("abc", "abd"), true, "指纹不同要重载");
});
