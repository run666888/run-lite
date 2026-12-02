import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pruneBackups } from "./retain.mjs";

function makeDir(files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arca-retain-"));
  files.forEach((size, index) => {
    const name = `sessions-2026010${index + 1}-00.json`;
    fs.writeFileSync(path.join(dir, name), "x".repeat(size));
    // 显式拉开 mtime，避免同一毫秒内排序不稳
    const time = new Date(Date.UTC(2026, 0, index + 1));
    fs.utimesSync(path.join(dir, name), time, time);
  });
  return dir;
}

test("超过份数上限时从最旧的删起", () => {
  const dir = makeDir([10, 10, 10, 10, 10]);
  try {
    const result = pruneBackups(dir, { keep: 3, maxBytes: 1_000 });
    assert.equal(result.removedByCount, 2);
    assert.equal(result.kept, 3);
    assert.deepEqual(result.keptNames.sort(), [
      "sessions-20260103-00.json",
      "sessions-20260104-00.json",
      "sessions-20260105-00.json",
    ].sort());
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("份数没超但总量超限时，继续从最旧的删，至少留最新一份", () => {
  const dir = makeDir([400, 400, 400]);
  try {
    const result = pruneBackups(dir, { keep: 24, maxBytes: 900 });
    assert.equal(result.removedByCount, 0);
    assert.equal(result.removedBySize, 1, "800+400 超 900，删一份刚好 800");
    assert.equal(result.kept, 2);
    assert.equal(result.bytes, 800);

    const tight = pruneBackups(dir, { keep: 24, maxBytes: 10 });
    assert.equal(tight.kept, 1, "再紧也不能把最新一份删光");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("只认自己的备份文件名，目录不存在也不报错", () => {
  const dir = makeDir([10]);
  try {
    fs.writeFileSync(path.join(dir, "config.json"), "{}");
    fs.writeFileSync(path.join(dir, "sessions.json"), "{}");
    const result = pruneBackups(dir, { keep: 1, maxBytes: 1_000 });
    assert.equal(result.kept, 1);
    assert.ok(fs.existsSync(path.join(dir, "config.json")), "别人的文件不能删");
    assert.ok(fs.existsSync(path.join(dir, "sessions.json")), "正本不能删");
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  const missing = pruneBackups(path.join(os.tmpdir(), "arca-retain-不存在-" + Date.now()), {});
  assert.equal(missing.kept, 0);
  assert.equal(missing.removedByCount, 0);
});
