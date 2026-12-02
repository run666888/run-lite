import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { expandMentions } from "./mentions.mjs";

test("@ 文件会展开内容，不存在的路径会跳过", () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "arca-mentions-"));
  fs.mkdirSync(path.join(work, "src"));
  fs.writeFileSync(path.join(work, "src", "a.txt"), "hello file\n");
  const note = expandMentions("看一下 @src/a.txt 和 @missing.txt", work);
  assert.match(note, /【@src\/a\.txt】/);
  assert.match(note, /hello file/);
  assert.doesNotMatch(note, /missing/);
});

test("@ 文件夹列出第一层", () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "arca-mentions-"));
  fs.mkdirSync(path.join(work, "src"));
  fs.writeFileSync(path.join(work, "src", "a.txt"), "a");
  const note = expandMentions("目录 @src/", work);
  assert.match(note, /是文件夹/);
  assert.match(note, /a\.txt/);
});
