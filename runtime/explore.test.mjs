import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { exploreTools } from "./explore.mjs";

const globTool = exploreTools.find((tool) => tool.id === "glob");

function makeWorkspace() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arca-explore-"));
  fs.writeFileSync(path.join(dir, "a.md"), "hi\n");
  fs.mkdirSync(path.join(dir, "sub"));
  fs.writeFileSync(path.join(dir, "sub", "b.mjs"), "export {};\n");
  return dir;
}

test("glob 正常列出工作区内的文件", () => {
  const workspace = makeWorkspace();
  const result = globTool.run({ pattern: "**/*.mjs" }, { workspace });
  assert.match(result.context, /sub\/b\.mjs/);
  assert.doesNotMatch(result.context, /a\.md/);
});

test("glob 拒绝用 .. 跳出工作区", () => {
  const workspace = makeWorkspace();
  assert.throws(
    () => globTool.run({ pattern: "**/*", path: ".." }, { workspace }),
    /只能在工作区里找/,
  );
});

test("glob 拒绝同名前缀目录（D:\\a 与 D:\\a-evil）", () => {
  const workspace = makeWorkspace();
  const evil = `${workspace}-evil`;
  fs.mkdirSync(evil, { recursive: true });
  fs.writeFileSync(path.join(evil, "secret.txt"), "不该被看到\n");
  assert.throws(
    () => globTool.run({ pattern: "**/*", path: `../${path.basename(evil)}` }, { workspace }),
    /只能在工作区里找/,
  );
});

test("glob 允许从工作区内的子目录开始", () => {
  const workspace = makeWorkspace();
  const result = globTool.run({ pattern: "**/*", path: "sub" }, { workspace });
  assert.match(result.context, /sub\/b\.mjs/);
  assert.doesNotMatch(result.context, /a\.md/);
});
