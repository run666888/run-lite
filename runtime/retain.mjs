// 备份目录的保留策略：按份数和总体积双上限裁剪，先删最旧的。
// 原来只按份数删，遇到大账本会把磁盘吃满；这里补上体积这一维。
import fs from "node:fs";
import path from "node:path";

const DEFAULTS = {
  keep: 24,
  maxBytes: 40 * 1024 * 1024,
  pattern: /^sessions-\d{8}-\d{2}\.json$/,
};

function readEntries(dir, pattern) {
  let names = [];
  try {
    names = fs.readdirSync(dir);
  } catch {
    return [];
  }
  const files = [];
  for (const name of names) {
    if (!pattern.test(name)) continue;
    const full = path.join(dir, name);
    try {
      const stat = fs.statSync(full);
      if (!stat.isFile()) continue;
      files.push({ name, full, size: stat.size, time: stat.mtimeMs });
    } catch {
      // 统计失败就当它不存在，不打断整个落盘流程
    }
  }
  return files.sort((a, b) => a.time - b.time);
}

function remove(files) {
  let bytes = 0;
  let count = 0;
  for (const file of files) {
    try {
      fs.rmSync(file.full, { force: true });
      bytes += file.size;
      count++;
    } catch {
      // 删不掉（占用 / 权限）就留着，下一轮再试
    }
  }
  return { count, bytes };
}

export function pruneBackups(dir, options = {}) {
  const keep = Number.isFinite(Number(options.keep)) ? Math.max(1, Math.floor(Number(options.keep))) : DEFAULTS.keep;
  const maxBytes = Number.isFinite(Number(options.maxBytes)) ? Math.max(0, Math.floor(Number(options.maxBytes))) : DEFAULTS.maxBytes;
  const pattern = options.pattern instanceof RegExp ? options.pattern : DEFAULTS.pattern;

  let files = readEntries(dir, pattern);

  // 第一刀：超过份数上限的最旧几份
  const overshoot = files.length - keep;
  const byCount = overshoot > 0 ? files.slice(0, overshoot) : [];
  const countResult = remove(byCount);
  files = files.slice(byCount.length);

  // 第二刀：总量仍然超限时，继续从最旧的删
  let total = files.reduce((sum, file) => sum + file.size, 0);
  const bySize = [];
  while (total > maxBytes && files.length > 1) {
    const oldest = files.shift();
    bySize.push(oldest);
    total -= oldest.size;
  }
  const sizeResult = remove(bySize);

  return {
    removedByCount: countResult.count,
    removedBySize: sizeResult.count,
    kept: files.length,
    bytes: files.reduce((sum, file) => sum + file.size, 0),
    // 便于测试和排查：实际清掉的总字节数
    removedBytes: countResult.bytes + sizeResult.bytes,
    keptNames: files.map((file) => file.name),
  };
}
