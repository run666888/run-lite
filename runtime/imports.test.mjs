// 相对 import 必须落到真实文件上。
// 2026-11-30 的事故：desktop/main.mjs 引了 ./hot-rules.mjs，文件被清理掉，
// 应用下一次启动直接 ERR_MODULE_NOT_FOUND，界面完全起不来。
// 这个测试扫描 runtime / desktop / scripts / plugins 下的相对 import，缺文件就报错。
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DIRS = ["runtime", "desktop", "scripts", "plugins"];
const SKIP_DIRS = new Set(["node_modules", ".tmp", ".git", "dist", "release", "release-1.0.0", "release-1.1.0"]);
const PATTERN = /(?:from\s*|import\s*\(\s*|require\s*\(\s*)["'](\.{1,2}\/[^"']+)["']/g;
// 测试夹具里出现的「示例代码」不是真的 import，单独列出而不是放宽整条规则。
const FIXTURES = new Set(["runtime/symbols.test.mjs:./box"]);

function files(dir, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    if (SKIP_DIRS.has(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files(full, out);
    else if (/\.(mjs|cjs|js)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function exists(target) {
  if (fs.existsSync(target) && fs.statSync(target).isFile()) return true;
  return [".mjs", ".js", ".cjs", "/index.mjs", "/index.js"].some((ext) => fs.existsSync(target + ext));
}

test("相对 import 全部指向存在的文件", () => {
  const missing = [];
  for (const dir of DIRS) {
    for (const file of files(path.join(ROOT, dir))) {
      const rel = path.relative(ROOT, file).replace(/\\/g, "/");
      const lines = fs.readFileSync(file, "utf8").split(/\r?\n/);
      lines.forEach((line, index) => {
        for (const match of line.matchAll(PATTERN)) {
          const spec = match[1];
          if (FIXTURES.has(`${rel}:${spec}`)) continue;
          if (!exists(path.resolve(path.dirname(file), spec))) missing.push(`${rel}:${index + 1}  ${spec}`);
        }
      });
    }
  }
  assert.deepEqual(missing, [], `这些 import 指向的文件不存在：\n${missing.join("\n")}`);
});

test("打包清单包含 desktop 下的所有模块", () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8"));
  const listed = new Set(pkg.build?.files ?? []);
  assert.ok(listed.has("desktop/main.mjs"));
  // 主进程依赖的本地模块必须逐个列出来，否则装出来的 exe 少文件
  for (const file of files(path.join(ROOT, "desktop"))) {
    if (!file.endsWith(".mjs")) continue;
    // 测试文件不进安装包，列进 build.files 只是白占体积
    if (file.endsWith(".test.mjs")) continue;
    const rel = path.relative(ROOT, file).replace(/\\/g, "/");
    if (rel === "desktop/main.mjs") continue;
    assert.ok(listed.has(rel), `package.json 的 build.files 少了 ${rel}`);
  }
});
