import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { captureBefore, discardEdits, keepEdits, listEdits, openTurn } from "./edits.mjs";

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "arca-edits-"));
  const work = path.join(root, "repo");
  const data = path.join(root, "data");
  fs.mkdirSync(work, { recursive: true });
  return { work, data };
}

test("新建的文件丢掉之后会删掉", () => {
  const { work, data } = setup();
  const file = path.join(work, "a.txt");
  openTurn(data, "s1", "t1", work);
  captureBefore(data, "s1", work, "a.txt", file);
  fs.writeFileSync(file, "hi");
  const listed = listEdits(data, "s1");
  assert.equal(listed.files.length, 1);
  assert.equal(listed.files[0].kind, "created");
  const result = discardEdits(data, "s1");
  assert.deepEqual(result.reverted, ["a.txt"]);
  assert.equal(fs.existsSync(file), false);
  assert.equal(listEdits(data, "s1").files.length, 0);
});

test("改过的文件丢掉之后回到第一次改之前", () => {
  const { work, data } = setup();
  const file = path.join(work, "src", "a.txt");
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, "v1");
  openTurn(data, "s1", "t1", work);
  captureBefore(data, "s1", work, "src/a.txt", file);
  fs.writeFileSync(file, "v2");
  captureBefore(data, "s1", work, "src/a.txt", file);
  fs.writeFileSync(file, "v3");
  assert.equal(listEdits(data, "s1").files[0].kind, "changed");
  discardEdits(data, "s1", ["src/a.txt"]);
  assert.equal(fs.readFileSync(file, "utf8"), "v1");
});

test("没改过的文件不出现在这轮清单里", () => {
  const { work, data } = setup();
  const file = path.join(work, "a.txt");
  fs.writeFileSync(file, "same");
  openTurn(data, "s1", "t1", work);
  captureBefore(data, "s1", work, "a.txt", file);
  assert.equal(listEdits(data, "s1").files.length, 0);
});

test("留下会清掉快照，文件保持现状", () => {
  const { work, data } = setup();
  const file = path.join(work, "a.txt");
  fs.writeFileSync(file, "old");
  openTurn(data, "s1", "t1", work);
  captureBefore(data, "s1", work, "a.txt", file);
  fs.writeFileSync(file, "new");
  keepEdits(data, "s1");
  assert.equal(fs.readFileSync(file, "utf8"), "new");
  assert.equal(listEdits(data, "s1").files.length, 0);
});

test("新的一轮会收掉上一轮的快照", () => {
  const { work, data } = setup();
  const file = path.join(work, "a.txt");
  fs.writeFileSync(file, "old");
  openTurn(data, "s1", "t1", work);
  captureBefore(data, "s1", work, "a.txt", file);
  fs.writeFileSync(file, "new");
  openTurn(data, "s1", "t2", work);
  assert.equal(listEdits(data, "s1").files.length, 0);
  assert.equal(fs.readFileSync(file, "utf8"), "new");
});
