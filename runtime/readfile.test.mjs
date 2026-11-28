import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { tools } from "./tools.mjs";

const readFile = tools.find((tool) => tool.id === "read_file");

function withWorkspace(lines) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "runlite-read-"));
  fs.writeFileSync(path.join(dir, "big.txt"), lines.join("\n"));
  return dir;
}

test("read_file 默认只给前 2000 行，并说明还有多少", () => {
  const dir = withWorkspace(Array.from({ length: 5000 }, (_, i) => `line ${i + 1}`));
  try {
    const result = readFile.run({ path: "big.txt" }, { workspace: dir });
    assert.match(result.summary, /5000 行/);
    assert.match(result.context, /还有 3000 行没显示/);
    assert.ok(result.context.includes("line 2000"));
    assert.ok(!result.context.includes("line 2001"));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("read_file 用 offset 能接着读下一页", () => {
  const dir = withWorkspace(Array.from({ length: 5000 }, (_, i) => `line ${i + 1}`));
  try {
    const result = readFile.run({ path: "big.txt", offset: 4000, limit: 500 }, { workspace: dir });
    assert.ok(result.context.includes("line 4001"));
    assert.ok(result.context.includes("line 4500"));
    assert.match(result.context, /还有 500 行没显示/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("read_file 短文件不受影响", () => {
  const dir = withWorkspace(["a", "b", "c"]);
  try {
    const result = readFile.run({ path: "big.txt" }, { workspace: dir });
    assert.match(result.summary, /3 行/);
    assert.ok(result.context.includes("a\nb\nc"));
    assert.doesNotMatch(result.context, /还有 \d+ 行/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
