// 权限规则：把「总是允许」记成可以复用的匹配式，省得每一步都点头。
// 规则很克制：只记工具 + 一个前缀（命令前两段 / 文件所在目录），不会因为点过一次就放开整类操作。

const MAX_RULES = 200;

function text(value) {
  return typeof value === "string" ? value : "";
}

export function normalizePermissions(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const always = Array.isArray(source.always)
    ? source.always
        .filter((rule) => rule && typeof rule === "object" && text(rule.tool) && typeof rule.match === "string")
        .slice(-MAX_RULES)
        .map((rule) => ({
          tool: text(rule.tool).slice(0, 64),
          match: text(rule.match).replace(/\s+/g, " ").slice(0, 300),
          at: Number(rule.at) || 0,
        }))
        .filter((rule) => rule.match)
    : [];
  return { autoRead: source.autoRead !== false, always };
}

// 一条规则能覆盖的范围：命令按前两段（npm test / git status），写文件按目录，其它工具整类。
// 含链式分隔符（; && || 管道 & 换行 反引号）或子表达式 $( 时，前两段没有意义：
// 归一化会把「npm test\nRemove-Item …」压成「npm test Remove-Item …」，命中「npm test」规则就等于放行任意命令。
// 这种命令只认整条完全相等。
const CHAINED = /[;&|`\n\r{}()]/;

export function permissionTarget(toolId, args) {
  const id = text(toolId);
  const input = args && typeof args === "object" ? args : {};
  if (id === "run_command") {
    const raw = text(input.command);
    const command = raw.replace(/\s+/g, " ").trim();
    if (!command) return "";
    if (CHAINED.test(raw)) return command;
    return command.split(" ").slice(0, 2).join(" ");
  }
  if (id === "write_file" || id === "replace_text") {
    const raw = text(input.path).replace(/\\/g, "/").trim();
    if (!raw) return "";
    const cut = raw.lastIndexOf("/");
    return cut === -1 ? "." : raw.slice(0, cut) || ".";
  }
  if (id === "subagent") return "*";
  return "*";
}

export function allows(permissions, toolId, args) {
  const list = Array.isArray(permissions?.always) ? permissions.always : [];
  if (!list.length) return false;
  const id = text(toolId);
  const target = permissionTarget(id, args);
  // 整条命令（含分隔符）只认完全相等，下面不做前缀扩展。
  const command = id === "run_command"
    ? text(args?.command).replace(/\s+/g, " ").trim()
    : "";
  for (const rule of list) {
    if (rule.tool !== id) continue;
    if (rule.match === "*") return true;
    if (!target) continue;
    if (id === "run_command") {
      if (target === rule.match) return true;
      if (target !== command && command.startsWith(`${rule.match} `)) return true;
    } else if (target === rule.match || target.startsWith(`${rule.match}/`)) return true;
  }
  return false;
}

export function remember(permissions, toolId, args) {
  const id = text(toolId);
  const target = permissionTarget(id, args);
  if (!id || !target) return normalizePermissions(permissions);
  const base = normalizePermissions(permissions);
  const kept = base.always.filter((rule) => !(rule.tool === id && rule.match === target));
  kept.push({ tool: id, match: target, at: Date.now() });
  return { autoRead: base.autoRead, always: kept.slice(-MAX_RULES) };
}
