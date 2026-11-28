import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { safeTarget, secretFiles } from "./git.mjs";

const WORKSPACE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

test("git diff 的路径不能变成选项", () => {
  assert.throws(() => safeTarget(WORKSPACE, "--output=C:\\Windows\\Temp\\pwn.txt"), /不能以 - 开头/);
  assert.throws(() => safeTarget(WORKSPACE, "--no-index"), /不能以 - 开头/);
  assert.throws(() => safeTarget(WORKSPACE, "--ext-diff"), /不能以 - 开头/);
  assert.throws(() => safeTarget(WORKSPACE, "-c core.pager=calc"), /不能以 - 开头/);
});

test("git diff 的路径不能跳出工作区", () => {
  assert.throws(() => safeTarget(WORKSPACE, "../../Windows/System32/drivers/etc/hosts"), /超出了工作区/);
  assert.throws(() => safeTarget(WORKSPACE, "C:/Windows/win.ini"), /绝对路径或网络路径/);
  assert.throws(() => safeTarget(WORKSPACE, "\\\\fileserver\\share\\x"), /绝对路径或网络路径/);
});

test("工作区内的路径转成相对路径，交给 -- 分隔", () => {
  assert.equal(safeTarget(WORKSPACE, "arca\\runtime\\git.mjs"), "arca/runtime/git.mjs");
  assert.equal(safeTarget(WORKSPACE, "arca/runtime/server.mjs"), "arca/runtime/server.mjs");
  assert.equal(safeTarget(WORKSPACE, ""), "");
  assert.equal(safeTarget(WORKSPACE, "."), ".");
});

test("提交前能认出 .env 与私钥", () => {
  const status = [
    " M src/app.ts",
    "?? .env",
    "?? config/.env.local",
    "?? deploy/cert.pem",
    "?? keys/id_rsa",
  ].join("\n");
  assert.deepEqual(secretFiles(status), [".env", "config/.env.local", "deploy/cert.pem", "keys/id_rsa"]);
});

test(".env.example 这类模板不算密钥", () => {
  const status = ["?? .env.example", "?? .env.sample", "?? .env.template"].join("\n");
  assert.deepEqual(secretFiles(status), []);
});

test("重命名条目取目标文件名", () => {
  assert.deepEqual(secretFiles('R  src/a.ts -> deploy/.env'), ["deploy/.env"]);
});
