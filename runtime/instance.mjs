// 同一个数据目录只允许一个运行时。
//
// 之前桌面端每重启一次就再拉一个运行时，旧的又不肯退出：它们各自持有一份
// sessions 内存快照，谁最后落盘就用谁覆盖 sessions.json，用户最新的几句对话
// 会被旧快照顶掉。这里用运行时自己写的锁文件把「一份数据一个进程」钉死。
import fs from "node:fs";
import path from "node:path";

function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return error?.code === "EPERM";
  }
}

function readLock(file) {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// 拿到锁返回锁文件路径；有活着的占用者就在 waitMs 内重试，超时抛出
// code = "DATA_IN_USE" 的错误。桌面端热重启时新旧进程会短暂重叠，
// 重试让新进程等旧进程把锁交出来，而不是崩掉再被自动拉起。
export function acquireInstanceLock(dataDir, waitMs = 4000) {
  const file = path.join(dataDir, "runtime.lock");
  fs.mkdirSync(dataDir, { recursive: true });
  const deadline = Date.now() + waitMs;
  for (;;) {
    const previous = readLock(file);
    if (!previous || previous.pid === process.pid || !alive(previous.pid)) break;
    if (Date.now() >= deadline) {
      const error = new Error(
        `已经有一个运行时（pid ${previous.pid}${previous.port ? `，端口 ${previous.port}` : ""}）在用这份数据。`,
      );
      error.code = "DATA_IN_USE";
      error.owner = previous;
      throw error;
    }
    sleep(120);
  }
  fs.writeFileSync(file, JSON.stringify({ pid: process.pid, port: Number(process.env.ARCA_PORT) || 0, at: Date.now() }));
  process.once("exit", () => {
    try {
      const now = readLock(file);
      if (!now || now.pid === process.pid) fs.unlinkSync(file);
    } catch {
      // 删不掉也没关系：下次启动会按 pid 是否存活判断
    }
  });
  return file;
}
