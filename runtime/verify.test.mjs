import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  assertCheckCommand,
  assessOutput,
  detectCheck,
  normalizeVerify,
  parseDiagnostics,
  planCheck,
  runPlanned,
} from "./verify.mjs";

test("验收默认自动，并记住指定命令", () => {
  assert.deepEqual(normalizeVerify(null), { mode: "auto", command: "" });
  assert.deepEqual(normalizeVerify({ mode: "command", command: "  npm run typecheck  " }), {
    mode: "command",
    command: "npm run typecheck",
  });
  assert.equal(normalizeVerify({ mode: "nope" }).mode, "auto");
});

test("验收命令只放行类型检查和 lint", () => {
  assert.equal(assertCheckCommand("npm run typecheck"), "npm run typecheck");
  assert.equal(assertCheckCommand("pnpm run lint"), "pnpm run lint");
  assert.equal(assertCheckCommand("npx tsc --noEmit --pretty false"), "npx tsc --noEmit --pretty false");
  assert.throws(() => assertCheckCommand("npm test"), /run/);
  assert.throws(() => assertCheckCommand("npm run lint; Remove-Item x"), /连接符/);
  assert.throws(() => assertCheckCommand("npx rimraf dist"), /tsc/);
});

test("自动模式先找 typecheck，没有脚本就不跑", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "arca-verify-"));
  fs.writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ scripts: { test: "node --test", lint: "eslint .", typecheck: "tsc --noEmit" } }),
  );
  assert.deepEqual(detectCheck(root), { command: "npm run typecheck", label: "typecheck" });
  assert.equal(planCheck(root, { mode: "off" }), null);
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ scripts: { test: "node --test" } }));
  assert.equal(detectCheck(root), null);
  fs.rmSync(root, { recursive: true, force: true });
});

test("没有脚本时，本地 typescript 用 tsc", () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "arca-verify-tsc-"));
  fs.writeFileSync(
    path.join(root, "package.json"),
    JSON.stringify({ devDependencies: { typescript: "5.0.0" } }),
  );
  fs.writeFileSync(path.join(root, "tsconfig.json"), "{}");
  assert.equal(detectCheck(root)?.command, "npx tsc --noEmit --pretty false");
  fs.rmSync(root, { recursive: true, force: true });
});

test("从 tsc 和 eslint 输出里取出工作区内的文件和行号", () => {
  const root = path.join("D:\\repo");
  const tsc = parseDiagnostics("src\\a.ts(4,2): error TS2322: 类型不对\nC:\\Windows\\x.ts(1,1): error TS2322: 跳过\n", root);
  assert.deepEqual(tsc.items[0], { file: "src/a.ts", line: 4, column: 2, message: "类型不对" });
  assert.equal(tsc.items.length, 1);
  const stylish = parseDiagnostics(
    "D:\\repo\\src\\App.tsx\n  12:5  error  没有使用  no-unused-vars\n  8:1  warning  忽略  no-console\n",
    root,
  );
  assert.equal(stylish.items.length, 1);
  assert.equal(stylish.items[0].file, "src/App.tsx");
  assert.equal(stylish.items[0].line, 12);
  assert.match(stylish.items[0].message, /没有使用/);
});

test("退出码决定通过还是没过", () => {
  const pass = assessOutput({ label: "typecheck" }, { code: 0, out: "" }, "D:\\repo");
  assert.equal(pass.state, "pass");
  assert.match(pass.context, /通过/);
  const fail = assessOutput(
    { label: "typecheck" },
    { code: 1, out: "src/a.ts(3,1): error TS2322: 类型不对" },
    "D:\\repo",
  );
  assert.equal(fail.state, "fail");
  assert.equal(fail.summary, "1 处");
  assert.match(fail.context, /src\/a.ts:3/);
  const slow = assessOutput({ label: "tsc" }, { timedOut: true, out: "" }, "D:\\repo");
  assert.equal(slow.state, "error");
});

test("真的跑一条验收命令", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "arca-verify-run-"));
  fs.writeFileSync(path.join(root, "fail.js"), 'console.log("src/a.ts(4,1): error TS2322: 类型不对");\nprocess.exit(1);\n');
  fs.writeFileSync(path.join(root, "package.json"), JSON.stringify({ scripts: { typecheck: "node fail.js" } }));
  const report = await runPlanned({ command: "npm run typecheck", label: "typecheck" }, root, undefined);
  assert.equal(report.state, "fail");
  assert.equal(report.items[0]?.file, "src/a.ts");
  assert.equal(report.items[0]?.line, 4);
  fs.rmSync(root, { recursive: true, force: true });
});
