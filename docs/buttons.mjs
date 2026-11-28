// 生成按钮级清单：每个 <button> 的文件、行号、组件、可见文字、aria/title、onClick、disabled。
// 用法：node docs/buttons.mjs --out docs/buttons.md
import fs from "node:fs";
import path from "node:path";

const root = path.resolve(import.meta.dirname, "..");
const src = path.join(root, "shell/src");
const files = fs
  .readdirSync(src)
  .filter((name) => name.endsWith(".tsx"))
  .sort();

const rows = [];
for (const name of files) {
  const rel = `shell/src/${name}`;
  const text = fs.readFileSync(path.join(src, name), "utf8");
  const lineAt = (idx) => text.slice(0, idx).split("\n").length;

  const comps = [];
  const compRe = /^(?:export )?(?:default )?function ([A-Z][A-Za-z0-9_]*)/gm;
  let cm;
  while ((cm = compRe.exec(text))) comps.push({ name: cm[1], idx: cm.index });
  const compOf = (idx) => {
    let found = "";
    for (const c of comps) if (c.idx < idx) found = c.name;
    return found;
  };

  const re = /<button\b/g;
  let m;
  while ((m = re.exec(text))) {
    const start = m.index;
    const close = text.indexOf("</button>", start);
    if (close === -1) continue;
    const block = text.slice(start, close + 9);
    const openEnd = (() => {
      let depth = 0;
      let quote = null;
      for (let i = 6; i < block.length; i += 1) {
        const ch = block[i];
        if (quote) {
          if (ch === quote && block[i - 1] !== "\\") quote = null;
          continue;
        }
        if (ch === '"' || ch === "'" || ch === "`") {
          quote = ch;
          continue;
        }
        if (ch === "{") depth += 1;
        else if (ch === "}") depth -= 1;
        else if (ch === ">" && depth === 0) return i;
      }
      return block.length - 1;
    })();
    const openTag = block.slice(0, openEnd + 1).replace(/\s+/g, " ");
    const inner = block.slice(openEnd + 1, -9);
    const plain = inner
      .replace(/\{[^{}]*\}/g, " ")
      .replace(/<[^>]+>/g, " ")
      .replace(/\s+/g, " ")
      .trim();
    const attr = (attrName) => {
      const mm = openTag.match(new RegExp(`${attrName}=(?:"([^"]*)"|\\{([^{}]*)\\})`));
      return mm ? (mm[1] ?? mm[2] ?? "").trim() : "";
    };
    const text0 = plain.slice(0, 60) || attr("aria-label") || attr("title") || "(仅图标)";
    rows.push({
      file: rel,
      line: lineAt(start),
      endLine: lineAt(close),
      component: compOf(start),
      text: text0,
      aria: attr("aria-label"),
      title: attr("title"),
      onClick: attr("onClick"),
      disabled: /disabled[=\s>]/.test(openTag) ? "是" : "",
    });
  }
}

const esc = (value) => String(value).replace(/\|/g, "\\|").replace(/\n/g, " ");
const out = [];
out.push("# arca 按钮级清单（自动生成）");
out.push("");
out.push(`生成时间：${new Date().toISOString()}`);
out.push("");
out.push(`共 ${rows.length} 个 \`<button>\`，行号按 \`split("\\n")\` 计算。onClick 里的表达式即真实处理函数，可据此定位状态与接口。`);
out.push("");
out.push("| 文件:行 | 组件 | 文字 / aria / title | onClick | disabled |");
out.push("| --- | --- | --- | --- | --- |");
for (const r of rows) {
  const label = [r.text, r.aria && `aria=${r.aria}`, r.title && `title=${r.title}`].filter(Boolean).join(" / ");
  out.push(`| \`${r.file}:${r.line}-${r.endLine}\` | ${esc(r.component)} | ${esc(label)} | \`${esc(r.onClick) || "—"}\` | ${r.disabled} |`);
}
out.push("");

const output = `${out.join("\n")}\n`;
const outIndex = process.argv.indexOf("--out");
if (outIndex !== -1 && process.argv[outIndex + 1]) {
  fs.writeFileSync(path.resolve(root, process.argv[outIndex + 1]), output, "utf8");
} else {
  process.stdout.write(output);
}
