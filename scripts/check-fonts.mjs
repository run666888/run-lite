// 字体一致性检查：允许 @font-face 声明和 var(--sans/--serif/--mono)，
// 其它硬编码的 font-family 一律报出来。
import fs from "node:fs";
import path from "node:path";

const root = path.resolve("shell/src");
const files = fs.readdirSync(root).filter((name) => /\.(css|tsx|ts)$/.test(name));
const bad = [];
for (const name of files) {
  const text = fs.readFileSync(path.join(root, name), "utf8");
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    const match = line.match(/font-family:\s*([^;]+);/i) || line.match(/fontFamily:\s*([^,;]+)/);
    if (!match) return;
    const value = match[1].trim();
    if (value.startsWith("var(--")) return;
    if (name === "styles.css" && index < 30) return; // @font-face 自身
    if (name === "code.tsx") return; // Monaco 编辑器字体
    if (name === "v2.css" && /Segoe Script/.test(value)) return; // 手写体 logo
    bad.push(`${name}:${index + 1} ${value}`);
  });
}
if (bad.length) {
  console.log(`找到 ${bad.length} 处硬编码字体：`);
  for (const item of bad) console.log("  " + item);
  process.exitCode = 1;
} else {
  console.log("字体一致：全部走 --sans / --serif / --mono。");
}
