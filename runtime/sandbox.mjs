// 命令沙箱（轻量版）：拦明显破坏性的命令、限制超时与输出、把密钥从子进程环境里摘掉。
// 说明：这是进程级的约束，不是容器级隔离；工作区路径限制由 tools.mjs 的 PS 垫片负责。

const DEFAULT_TIMEOUT = 120_000;
const DEFAULT_OUTPUT = 4 * 1024 * 1024;

const DENY = [
  { test: /\brm\s+(-[a-z]*[rf][a-z]*\s+)+(?:\/|~|\$HOME)(?:\s|$)/i, reason: "不允许递归删除根目录或主目录。" },
  { test: /\bformat(?:\.com)?\s+[a-z]:/i, reason: "不允许格式化磁盘。" },
  { test: /\b(?:mkfs|diskpart|bcdedit|vssadmin)\b/i, reason: "不允许改磁盘、分区或引导记录。" },
  { test: /\bdel\s+(?:\/[a-z]+\s+){2,}[a-z]:\\?\s*$/i, reason: "不允许递归删除整个盘。" },
  { test: /\b(?:shutdown|restart-computer|stop-computer)\b/i, reason: "不允许关机或重启。" },
  { test: /\breg\s+delete\b|remove-item\s+hklm:/i, reason: "不允许删注册表。" },
  { test: /\bnet\s+user\s+\S+\s+\/delete\b/i, reason: "不允许删除系统账户。" },
  { test: /\b(?:curl|wget|iwr|invoke-webrequest)\b[^|;]*\|\s*(?:ba|z|k|da)?sh\b/i, reason: "不允许把下载内容直接交给 shell 执行。" },
  { test: /\b(?:iex|invoke-expression)\b/i, reason: "不允许动态执行字符串（Invoke-Expression）。" },
  { test: /:\s*\(\s*\)\s*\{\s*:\s*\|\s*:\s*&\s*\}\s*;\s*:/, reason: "不允许 fork 炸弹。" },
  // 下面几条补的是「换个写法就绕过」的口子：--recursive/--force、Remove-Item、cmd /c、计划任务、系统服务。
  {
    test: /\brm\b(?=[^;&|\n]*(?:-[a-z]*[rf]|--recursive|--force))[^;&|\n]*\s(?:\/|~|\$HOME)(?:\s|$)/i,
    reason: "不允许递归或强制删除根目录、主目录。",
  },
  {
    test: /\bremove-item\b(?=[^;&|\n]*-recurse)[^;&|\n]*(?:[a-z]:[\\/]?(?:\s|$|['"])|~\s|\$home)/i,
    reason: "不允许递归删除整个盘或主目录。",
  },
  {
    test: /\b(?:takeown|icacls)\b[^;&|\n]*(?:[a-z]:\\windows|\\system32\b)/i,
    reason: "不允许改系统目录的所有权或权限。",
  },
  {
    test: /\bcmd(?:\.exe)?\s+\/c\s+(?:rd|rmdir|del)\b[^;&|\n]*\/s/i,
    reason: "不允许用 cmd 递归删除。",
  },
  {
    test: /(?:^|[\s;|&])(?:invoke-command|-encodedcommand)\b/i,
    reason: "不允许远程执行或编码命令。",
  },
  {
    test: /\bschtasks\b[^;&|\n]*\/(?:create|delete|change)\b/i,
    reason: "不允许改计划任务。",
  },
  {
    test: /\bsc(?:\.exe)?\s+(?:delete|stop|config)\b/i,
    reason: "不允许改系统服务。",
  },
];

export function normalizeSandbox(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const timeout = Number(source.timeoutMs);
  const output = Number(source.outputBytes);
  return {
    enabled: source.enabled !== false,
    timeoutMs: Number.isFinite(timeout) && timeout >= 5_000 ? Math.min(timeout, 600_000) : DEFAULT_TIMEOUT,
    outputBytes: Number.isFinite(output) && output >= 16 * 1024 ? Math.min(output, 16 * 1024 * 1024) : DEFAULT_OUTPUT,
    denyExtra: Array.isArray(source.denyExtra)
      ? source.denyExtra.map((item) => String(item ?? "").trim()).filter(Boolean).slice(0, 50)
      : [],
  };
}

export function checkCommand(command, sandbox) {
  const settings = sandbox ?? normalizeSandbox(null);
  const text = String(command ?? "");
  if (!text.trim()) return { ok: false, reason: "没有要运行的命令。" };
  if (settings.enabled === false) return { ok: true };
  for (const rule of DENY) {
    if (rule.test.test(text)) return { ok: false, reason: rule.reason };
  }
  for (const extra of settings.denyExtra) {
    let pattern;
    try {
      pattern = new RegExp(extra, "i");
    } catch {
      continue;
    }
    if (pattern.test(text)) return { ok: false, reason: `命中自定义禁用规则：${extra}` };
  }
  return { ok: true };
}

const KEEP = new Set([
  "PATH", "PATHEXT", "SYSTEMROOT", "SYSTEMDRIVE", "WINDIR", "COMSPEC",
  "TEMP", "TMP", "APPDATA", "LOCALAPPDATA", "PROGRAMDATA", "PROGRAMFILES",
  "PROGRAMFILES(X86)", "PROGRAMW6432", "COMMONPROGRAMFILES",
  "NUMBER_OF_PROCESSORS", "PROCESSOR_ARCHITECTURE", "PROCESSOR_IDENTIFIER",
  "USERNAME", "USERDOMAIN", "USERPROFILE", "HOMEDRIVE", "HOMEPATH",
  "PSMODULEPATH", "LANG", "LC_ALL", "HOME", "PWD", "TERM", "COLORTERM",
]);

const SECRET = /(KEY|TOKEN|SECRET|PASSWORD|PASSWD|CREDENTIAL|AUTH)/i;

// 只把系统级变量交给子进程：API key、ARCA_ 配置都不会跟着命令跑出去。
export function sandboxEnv(base = process.env) {
  const out = {};
  for (const [name, value] of Object.entries(base ?? {})) {
    if (typeof value !== "string") continue;
    const upper = name.toUpperCase();
    if (!KEEP.has(upper)) continue;
    if (SECRET.test(upper)) continue;
    if (upper.startsWith("ARCA_")) continue;
    out[name] = value;
  }
  return out;
}
