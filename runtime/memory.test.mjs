import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { appendMemory, globMatch, projectMemory, projectMemoryBrief, rulesBlock, rulesForFile } from "./memory.mjs";

function makeTree() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "arca-memory-"));
  const work = path.join(root, "repo", "work");
  fs.mkdirSync(work, { recursive: true });
  fs.writeFileSync(path.join(root, "repo", "AGENTS.md"), "仓库约定：用 pnpm。\n");
  fs.writeFileSync(path.join(work, "ARCA.md"), "工作区约定：中文回复。\n");
  fs.mkdirSync(path.join(work, ".arca"));
  fs.writeFileSync(path.join(work, ".arca", "AGENTS.md"), "私有约定：不要提交 data/。\n");
  return { root, work };
}

test("项目记忆按目录顺序收拢 AGENTS.md / ARCA.md / .arca/AGENTS.md", () => {
  const { work } = makeTree();
  const memory = projectMemory(work);
  assert.ok(memory.files.length >= 3);
  assert.match(memory.block, /## 项目记忆/);
  assert.match(memory.block, /仓库约定：用 pnpm/);
  assert.match(memory.block, /工作区约定：中文回复/);
  assert.match(memory.block, /私有约定：不要提交 data/);
  // 最近的约定排在最后，权重最高。
  assert.ok(memory.block.indexOf("仓库约定") < memory.block.indexOf("工作区约定"));
  assert.ok(memory.block.indexOf("工作区约定") < memory.block.indexOf("私有约定"));
  assert.ok(memory.chars > 0);
});

test("项目记忆给子智能体的版本不带标题层级", () => {
  const { work } = makeTree();
  const brief = projectMemoryBrief(work);
  assert.match(brief, /^项目记忆：/);
  assert.doesNotMatch(brief, /^## 项目记忆/m);
  assert.match(brief, /仓库约定/);
});

test("规则按 always / auto / manual 分开注入", () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "arca-rules-"));
  const rules = path.join(work, ".arca", "rules");
  fs.mkdirSync(rules, { recursive: true });
  fs.writeFileSync(path.join(rules, "always.md"), "每次都用中文。\n");
  fs.writeFileSync(path.join(rules, "tsx.md"), "---\nglobs: *.tsx\n---\n组件用函数。\n");
  fs.writeFileSync(path.join(rules, "rare.md"), "---\napply: manual\n---\n很少用到的约定。\n");
  const idle = rulesBlock(work, "你好");
  assert.match(idle, /每次都用中文/);
  assert.match(idle, /tsx\.md（\*\.tsx/);
  assert.match(idle, /rare\.md（需要时自己去读）/);
  assert.doesNotMatch(idle, /组件用函数/);
  const hit = rulesBlock(work, "改一下 `src/App.tsx`");
  assert.match(hit, /组件用函数/);
  assert.match(rulesForFile(work, "src/App.tsx"), /组件用函数/);
  assert.equal(rulesForFile(work, "src/app.py"), "");
  assert.equal(globMatch("*.tsx", "src/App.tsx"), true);
  assert.equal(globMatch("*.tsx", "App.tsx"), true);
  assert.equal(globMatch("src/**/*.ts", "src/a/b.ts"), true);
});

test("记下的内容会进项目记忆", () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), "arca-remember-"));
  appendMemory(work, "用 pnpm");
  const memory = projectMemory(work);
  assert.match(memory.block, /用 pnpm/);
});

test("没有记忆文件时返回空块", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arca-memory-empty-"));
  const memory = projectMemory(dir);
  // 祖先目录（临时目录、盘符根）可能本来就有 AGENTS.md，这里只要求不崩且结构完整。
  assert.equal(typeof memory.block, "string");
  assert.ok(Array.isArray(memory.files));
});
