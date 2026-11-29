import fs from "node:fs";
import path from "node:path";

// 技能包：工作区里的 .arca/skills/<目录>/SKILL.md。只把「名字 + 描述 + 路径」注入系统提示，
// 正文由模型按需 read_file，避免每次请求都背上整套设计文档。
const SKILL_DIR = path.join(".arca", "skills");
const MAX_SKILLS = 32;
const MAX_DESCRIPTION = 240;
const MAX_INDEX_CHARS = 4000;

export function parseFrontmatter(text) {
  const normalized = String(text ?? "").replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) return { data: {}, body: normalized };
  const end = normalized.indexOf("\n---", 4);
  if (end === -1) return { data: {}, body: normalized };
  const head = normalized.slice(4, end);
  const body = normalized.slice(end + 4).replace(/^\n+/, "");
  const data = {};
  for (const line of head.split("\n")) {
    const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line.trim());
    if (!match) continue;
    const value = match[2].trim().replace(/^["']|["']$/g, "");
    if (value) data[match[1].toLowerCase()] = value;
  }
  return { data, body };
}

export function skillRoot(workspace) {
  return path.join(path.resolve(workspace || "."), SKILL_DIR);
}

export function listSkills(workspace) {
  const base = path.resolve(workspace || ".");
  const root = skillRoot(base);
  let entries;
  try {
    entries = fs.readdirSync(root, { withFileTypes: true });
  } catch {
    return { root, skills: [] };
  }
  const skills = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
    const dir = path.join(root, entry.name);
    const file = path.join(dir, "SKILL.md");
    let text;
    try {
      text = fs.readFileSync(file, "utf8");
    } catch {
      continue;
    }
    const { data } = parseFrontmatter(text);
    const name = String(data.name || entry.name).trim().slice(0, 60);
    const description = String(data.description ?? "").replace(/\s+/g, " ").trim().slice(0, MAX_DESCRIPTION);
    if (!name || !description) continue;
    skills.push({
      name,
      description,
      dir,
      file,
      rel: path.relative(base, file).replace(/\\/g, "/"),
    });
    if (skills.length >= MAX_SKILLS) break;
  }
  skills.sort((a, b) => a.name.localeCompare(b.name));
  return { root, skills };
}

export function skillsBlock(workspace) {
  const { skills } = listSkills(workspace);
  if (!skills.length) return "";
  const lines = [
    "",
    "",
    "## 可用技能（技能包）",
    "下面是用户导入的专项技能。任务匹配时，先用 read_file 读对应的 SKILL.md 正文再动手；不要凭描述猜细节，也不用把整套文档背下来。",
  ];
  let chars = 0;
  for (const skill of skills) {
    const line = `- ${skill.name}：${skill.description}（正文：${skill.rel}）`;
    if (chars + line.length > MAX_INDEX_CHARS) break;
    chars += line.length;
    lines.push(line);
  }
  return lines.join("\n");
}
