import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { listSkills, parseFrontmatter, skillsBlock } from "./skills.mjs";

function workspace() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "arca-skill-"));
  return root;
}

function put(root, dir, text) {
  const target = path.join(root, ".arca", "skills", dir);
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, "SKILL.md"), text);
  return target;
}

test("parseFrontmatter 读出 name/description，正文不含分隔线", () => {
  const parsed = parseFrontmatter("---\nname: demo\ndescription: 一句话说明\n---\n\n# 正文\n内容\n");
  assert.equal(parsed.data.name, "demo");
  assert.equal(parsed.data.description, "一句话说明");
  assert.equal(parsed.body, "# 正文\n内容\n");
});

test("listSkills 只收带 SKILL.md 和描述的技能，按名字排序", () => {
  const root = workspace();
  put(root, "zeta", "---\nname: zeta\ndescription: 后一个\n---\n正文\n");
  put(root, "alpha", "---\nname: alpha\ndescription: 前一个\n---\n正文\n");
  put(root, "no-desc", "---\nname: no-desc\n---\n正文\n");
  put(root, "no-frontmatter", "# 没有元信息\n");
  fs.mkdirSync(path.join(root, ".arca", "skills", "empty"));
  const { skills } = listSkills(root);
  assert.deepEqual(skills.map((skill) => skill.name), ["alpha", "zeta"]);
  assert.equal(skills[0].rel, ".arca/skills/alpha/SKILL.md");
  assert.equal(skills[0].file, path.join(root, ".arca", "skills", "alpha", "SKILL.md"));
  fs.rmSync(root, { recursive: true, force: true });
});

test("skillsBlock 生成技能索引；没有技能时返回空串", () => {
  const root = workspace();
  assert.equal(skillsBlock(root), "");
  put(root, "apple-ui-design", "---\nname: apple-ui-design\ndescription: 苹果风格 UI 设计指导\n---\n正文\n");
  const block = skillsBlock(root);
  assert.match(block, /## 可用技能/);
  assert.match(block, /apple-ui-design：苹果风格 UI 设计指导/);
  assert.match(block, /正文：\.arca\/skills\/apple-ui-design\/SKILL\.md/);
  fs.rmSync(root, { recursive: true, force: true });
});
