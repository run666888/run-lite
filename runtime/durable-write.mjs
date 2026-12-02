import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";

// 先写入独立临时文件，fsync 后再改名。rename 本身是原子的，但没有 fsync 时
// 断电或崩溃可能回到旧内容。Windows 上目标文件被短暂占用时，退避后再试。
export function writeDurable(file, payload) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  // 临时名带上进程号和随机段：两个会话同时写同一个文件时，不会互相踩掉对方还没改名的中间文件。
  const temporary = `${file}.${process.pid}.${randomUUID()}.tmp`;
  const data = typeof payload === "string" || Buffer.isBuffer(payload) ? payload : String(payload);
  const fd = fs.openSync(temporary, "w");
  try {
    fs.writeSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  for (let attempt = 0; ; attempt += 1) {
    try {
      fs.renameSync(temporary, file);
      return;
    } catch (error) {
      const retryable = error?.code === "EPERM" || error?.code === "EBUSY" || error?.code === "EACCES";
      if (!retryable) throw error;
      if (attempt >= 4) {
        const out = fs.openSync(file, "w");
        try {
          fs.writeSync(out, data);
          fs.fsyncSync(out);
        } finally {
          fs.closeSync(out);
        }
        try {
          fs.unlinkSync(temporary);
        } catch {
          // 临时文件删不掉不影响已经写好的目标
        }
        return;
      }
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60 * (attempt + 1));
    }
  }
}
