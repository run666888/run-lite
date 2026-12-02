import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { directoryIdentity, followRenamedDirectory, workspaceLabel } from "./workspace-path.mjs";

test("目录改名后能按 inode 跟上，展示名变成新名字", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "runlite-ws-"));
  const before = path.join(root, "old-name");
  fs.mkdirSync(before);
  const identity = directoryIdentity(before);
  if (!identity) {
    fs.rmSync(root, { recursive: true, force: true });
    return;
  }
  const after = path.join(root, "new-name");
  fs.renameSync(before, after);
  try {
    assert.equal(followRenamedDirectory(before, identity), after);
    assert.equal(workspaceLabel(after).label, "new-name");
    assert.equal(workspaceLabel(after).missing, false);
    assert.equal(workspaceLabel(before).missing, true);
    assert.equal(workspaceLabel(before).label, "old-name");
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
