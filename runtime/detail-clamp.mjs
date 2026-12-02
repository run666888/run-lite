// 会话账本里最肥的一块是工具输出（实测占一半以上）。整本 sessions.json 每次落盘都要
// 重新序列化，几百 KB 的「运行命令」输出会一直拖慢写盘、撑大备份。这里在落盘前把
// 超长的 detail 截到上限，并留下被截掉多少字的记录，界面上还能看出「这里省略过」。
const DEFAULT_MAX = 20_000;
const MIN_MAX = 1_000;

// 上限可调：ARCA_TOOL_DETAIL_MAX=50000 之类；写错或太小时回落到默认值。
export function detailMax() {
  const raw = Number(process.env.ARCA_TOOL_DETAIL_MAX);
  if (!Number.isFinite(raw) || raw < MIN_MAX) return DEFAULT_MAX;
  return Math.floor(raw);
}

function limitOf(max) {
  const value = Number(max);
  if (!Number.isFinite(value) || value < MIN_MAX) return DEFAULT_MAX;
  return Math.floor(value);
}

// 截断一条输出：保留前 limit 个字，尾部标注丢了多少。cut 为 0 表示原样未动。
export function clampDetail(value, max = detailMax()) {
  const text = typeof value === "string" ? value : value == null ? "" : String(value);
  const limit = limitOf(max);
  if (text.length <= limit) return { text, cut: 0 };
  const cut = text.length - limit;
  return { text: `${text.slice(0, limit)}\n…（输出过长，后面 ${cut} 字没有保存）`, cut };
}

// 就地截断一个会话里所有工具输出。已经截过的（带 detailCut 标记）跳过，重复调用不会
// 越截越短，也不会把提示语再套一层。
export function clampSessionDetail(session, max = detailMax()) {
  const limit = limitOf(max);
  let total = 0;
  const messages = Array.isArray(session?.messages) ? session.messages : [];
  for (const message of messages) {
    const tools = Array.isArray(message?.tools) ? message.tools : [];
    for (const tool of tools) {
      if (!tool || typeof tool.detail !== "string") continue;
      if (tool.detailCut) continue;
      const { text, cut } = clampDetail(tool.detail, limit);
      if (!cut) continue;
      tool.detail = text;
      tool.detailCut = cut;
      total += cut;
    }
  }
  return total;
}
