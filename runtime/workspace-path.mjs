import fs from "node:fs";
import path from "node:path";

function isDirectory(target) {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

// 记下目录的设备号和 inode，用来在「路径还在，但文件夹被改名」之后把名字找回来。
// inode 为 0 的文件系统跟不住，调用方应保持原路径。
export function directoryIdentity(target) {
  try {
    const stat = fs.statSync(target);
    if (!stat.isDirectory() || !stat.ino) return null;
    return { ino: Number(stat.ino), dev: Number(stat.dev), parent: path.dirname(target) };
  } catch {
    return null;
  }
}

// 原路径还在就用原路径（符号链接保留用户打开的那个名字，不换成目标目录）。
// 原路径不见了，就在同一父目录里按 inode 找改名后的文件夹。
export function followRenamedDirectory(stored, identity) {
  const current = typeof stored === "string" ? stored : "";
  if (current && isDirectory(current)) return current;
  if (!identity || !identity.parent || !identity.ino) return current;
  try {
    for (const name of fs.readdirSync(identity.parent)) {
      const full = path.join(identity.parent, name);
      let stat;
      try {
        stat = fs.statSync(full);
      } catch {
        continue;
      }
      if (stat.isDirectory() && Number(stat.ino) === Number(identity.ino) && Number(stat.dev) === Number(identity.dev)) {
        return full;
      }
    }
  } catch {
    // 父目录也不在了，名字无法再跟上
  }
  return current;
}

// 展示名永远取磁盘上的当前 basename，不冻在创建会话的那一刻。
// 符号链接 / junction 显示用户点开的名字，不显示目标目录的名字。
export function workspaceLabel(stored) {
  const text = String(stored ?? "").replace(/[\\/]+$/, "");
  const fallback = text ? path.basename(text) : "未关联";
  if (!text || !isDirectory(text)) return { label: fallback, missing: true };
  try {
    const stat = fs.lstatSync(text);
    if (stat.isSymbolicLink()) return { label: path.basename(text), missing: false };
    return { label: path.basename(fs.realpathSync.native(text)), missing: false };
  } catch {
    return { label: fallback, missing: false };
  }
}
