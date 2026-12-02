import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { writeDurable } from "./durable-write.mjs";

test("写盘：同一个目标连续写，最后留最新内容、不留临时文件", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arca-dw-"));
  try {
    const file = path.join(dir, "a.txt");
    writeDurable(file, "one");
    writeDurable(file, "two");
    assert.equal(fs.readFileSync(file, "utf8"), "two");
    assert.deepEqual(fs.readdirSync(dir), ["a.txt"]);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("写盘：二进制快照按字节写回，不被转成字符串", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arca-dw-"));
  try {
    const file = path.join(dir, "logo.bin");
    const bytes = Buffer.from([0, 255, 65, 10]);
    writeDurable(file, bytes);
    assert.deepEqual(fs.readFileSync(file), bytes);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
