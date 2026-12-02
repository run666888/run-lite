// 动效一致性检查：退场时长与类名必须两侧对齐。
// 用法：cd arca && node scripts/check-motion.mjs
import fs from "node:fs";

const src = (p) => fs.readFileSync(new URL(`../shell/src/${p}`, import.meta.url), "utf8");
const css = src("motion.css");
const hook = src("presence.ts");
const app = src("App.tsx");
const code = src("code.tsx");
const workspace = src("workspace.tsx");

const problems = [];
const ok = (label, detail) => console.log(`✔ ${label}${detail ? ` ${detail}` : ""}`);
const bad = (label, detail) => {
  problems.push(label);
  console.log(`✘ ${label}${detail ? ` ${detail}` : ""}`);
};

/* 1. 两侧时长一致 */
const cssExit = Number(css.match(/--dur-exit:\s*(\d+)ms/)?.[1] ?? NaN);
const tsExit = Number(hook.match(/EXIT_MS\s*=\s*(\d+)/)?.[1] ?? NaN);
if (!Number.isFinite(cssExit) || !Number.isFinite(tsExit)) bad("时长令牌缺失", `css=${cssExit} ts=${tsExit}`);
else if (cssExit !== tsExit) bad("退场时长不一致", `--dur-exit=${cssExit}ms，EXIT_MS=${tsExit}ms`);
else ok("退场时长一致", `${cssExit}ms`);

/* 2. 每个接入的弹层在 CSS 里都有对应的 .is-closing 规则 */
const expected = ["mode-pop", "drive-pop", "model-pop", "depth-pop", "stats-pop", "quick-open", "question-card", "session-menu", "ws-pop"];
for (const name of expected) {
  if (css.includes(`.${name}.is-closing`)) ok(`${name} 有退场规则`);
  else bad(`${name} 缺退场规则`, `motion.css 里没有 .${name}.is-closing`);
}

/* 3. 遮罩也走退场，且都关掉指针事件 */
const maskBlock = css.match(/\.quick-mask\.is-closing,[\s\S]*?\}/)?.[0] ?? "";
for (const name of ["quick-mask", "modal-backdrop", "ws-backdrop", "ctx-mask"]) {
  if (!maskBlock.includes(`.${name}.is-closing`)) bad(`${name} 未接入遮罩退场`);
}
if (!/pointer-events:\s*none/.test(maskBlock)) bad("遮罩退场没关 pointer-events");
if (!problems.length) ok("遮罩退场规则齐全");

/* 4. 用了 usePresence 的文件必须也输出 is-closing 类，否则等于白挂 */
for (const [file, text] of [
  ["App.tsx", app],
  ["code.tsx", code],
]) {
  const calls = [...text.matchAll(/usePresence\(/g)].length;
  const closings = [...text.matchAll(/\.closing\b/g)].length;
  if (calls === 0) continue;
  if (closings >= calls) ok(`${file} ${calls} 处 presence 都有 closing 出口`);
  else bad(`${file} presence 未接 closing`, `usePresence=${calls}，.closing=${closings}`);
}

/* 4b. 不走 usePresence、自己管退场的组件（workspace.tsx 的 ws-pop）也要真挂上 is-closing */
if (workspace.includes("EXIT_MS") && workspace.includes("requestClose")) {
  if (workspace.includes('ws-pop${closing ? " is-closing"')) ok("workspace.tsx 自持退场已挂 is-closing");
  else bad("ws-pop 自持退场没挂 is-closing");
} else bad("workspace.tsx 的退场实现被改掉了");

/* 5. 退场曲线要是 Ease In，别用进入曲线 */
if (/--ease-exit:\s*cubic-bezier\(0\.4, 0, 1, 1\)/.test(css)) ok("退场曲线是 Ease In");
else bad("退场曲线被改掉了", "期望 cubic-bezier(0.4, 0, 1, 1)");

process.exitCode = problems.length ? 1 : 0;
console.log(problems.length ? `\n${problems.length} 项不一致` : "\n动效一致性检查通过");
