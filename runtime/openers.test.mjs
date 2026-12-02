import test from "node:test";
import assert from "node:assert/strict";

import { guiEnv, openerFor } from "./openers.mjs";

test("guiEnv 去掉会让 Electron 程序变成 Node 的变量", () => {
  const env = guiEnv({
    PATH: "x",
    ELECTRON_RUN_AS_NODE: "1",
    ATOM_SHELL_INTERNAL_RUN_AS_NODE: "1",
    ELECTRON_NO_ASAR: "1",
    KEEP: "1",
  });
  assert.equal(env.PATH, "x");
  assert.equal(env.KEEP, "1");
  assert.equal("ELECTRON_RUN_AS_NODE" in env, false);
  assert.equal("ATOM_SHELL_INTERNAL_RUN_AS_NODE" in env, false);
  assert.equal("ELECTRON_NO_ASAR" in env, false);
});

test("不在清单里的程序不能被打开", () => {
  assert.equal(openerFor("README.md", "not-a-real-app"), null);
});
