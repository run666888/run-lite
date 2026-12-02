import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { readHookCommands, runAfterEdit } from "./hooks.mjs";

test("没有 hooks.json 时不跑", async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "arca-hooks-"));
  assert.deepEqual(readHookCommands(work), []);
  assert.equal(await runAfterEdit(work, "a.txt", {}), "");
});

test("改 .arca 里面的文件不触发钩子", async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "arca-hooks-"));
  fs.mkdirSync(path.join(work, ".arca"));
  fs.writeFileSync(path.join(work, ".arca", "hooks.json"), JSON.stringify({ afterEdit: "Write-Output nope" }));
  assert.equal(await runAfterEdit(work, ".arca/MEMORY.md", {}), "");
});

test("afterEdit 会在工作区里跑，并把 {file} 换掉", async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "arca-hooks-"));
  fs.mkdirSync(path.join(work, ".arca"));
  fs.writeFileSync(
    path.join(work, ".arca", "hooks.json"),
    JSON.stringify({ afterEdit: "Write-Output hooked-{file}" }),
  );
  const note = await runAfterEdit(work, "src/a.ts", {});
  assert.match(note, /编辑后钩子已跑/);
  assert.match(note, /hooked-src\/a\.ts/);
});
