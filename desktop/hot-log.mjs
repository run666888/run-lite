// 看一眼热重载防护现在是什么状态：node hot-log.mjs
//
// 目的：把「防护有没有真的在跑」从翻 launch.log 变成一条命令。
// 只读 data/electron/launch.log，不碰任何运行中的进程。
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/** 把 launch.log 的正文压成一份可判断的摘要。纯函数，方便测试。 */
export function summarize(text) {
  const lines = String(text).split(/\r?\n/).filter(Boolean);
  const stamp = (line) => line.slice(0, 24);
  const body = (line) => line.slice(25);

  // 只看最后一次装载之后的部分，旧版本留下的噪音不参与统计
  let from = -1;
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    if (body(lines[i]).includes("hot guard v2 已装载")) {
      from = i;
      break;
    }
  }
  if (from < 0) {
    return {
      loaded: false,
      last: lines.length ? stamp(lines[lines.length - 1]) : "",
      total: lines.length,
    };
  }

  const since = lines.slice(from);
  const count = (needle) => since.filter((line) => body(line).includes(needle)).length;
  const counts = {
    watch: count("watch "),
    skipped: count("hot reload skipped"),
    deferred: count("hot reload deferred"),
    runtime: count("hot reload runtime"),
    ui: count("hot reload ui"),
    portKept: count("运行时端口未变"),
    busyHeal: count("hot busy"),
  };
  const recent = since
    .filter((line) => {
      const text = body(line);
      return (
        text.includes("hot reload") ||
        text.includes("hot busy") ||
        text.includes("端口未变") ||
        text.includes("启动运行时") ||
        text.includes("退出 code")
      );
    })
    .slice(-8)
    .map((line) => ({ at: stamp(line), body: body(line) }));

  const restarts = counts.runtime + counts.ui;
  const judged = counts.skipped + restarts;
  return {
    loaded: true,
    at: stamp(lines[from]),
    lines: since.length,
    counts,
    recent,
    restarts,
    verdict:
      restarts === 0
        ? "装载后没有发生重载，防护处于静默状态。"
        : `装载后 ${judged} 次判定里真正重载了 ${restarts} 次，其余被指纹挡下。`,
  };
}

function main() {
  const HERE = path.dirname(fileURLToPath(import.meta.url));
  const LOG = process.env.ARCA_LAUNCH_LOG || path.join(HERE, "..", "data", "electron", "launch.log");
  if (!fs.existsSync(LOG)) {
    console.log(`没有日志：${LOG}`);
    process.exitCode = 1;
    return;
  }
  const result = summarize(fs.readFileSync(LOG, "utf8"));
  const local = (iso) => new Date(iso).toLocaleString("zh-CN", { hour12: false });
  if (!result.loaded) {
    console.log("✗ 没有找到 hot guard v2 已装载：当前进程跑的还是旧代码，需要重启 RUN-LITE");
    console.log(`  日志最后一行：${result.last || "无"}`);
    process.exitCode = 1;
    return;
  }
  const c = result.counts;
  console.log(`✓ 防护装载于 ${local(result.at)}（之后共 ${result.lines} 行日志）`);
  console.log(`  目录事件        ${c.watch} 条`);
  console.log(`  合并去抖跳过    ${c.skipped} 次`);
  console.log(`  推迟（忙）      ${c.deferred} 次`);
  console.log(`  实际重启运行时  ${c.runtime} 次`);
  console.log(`  实际重载界面    ${c.ui} 次`);
  console.log(`  端口未变免刷新  ${c.portKept} 次`);
  console.log(`  忙标记自愈      ${c.busyHeal} 次`);
  if (result.recent.length) {
    console.log("\n最近的关键动作：");
    for (const line of result.recent) console.log(`  ${local(line.at)}  ${line.body}`);
  }
  console.log(`\n结论：${result.verdict}`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
