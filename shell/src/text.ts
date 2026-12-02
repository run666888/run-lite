// 和 runtime/context.mjs 的 stripDriveMarks 保持同一条规则。
const DRIVE_LINE = /(?:^|\n)[ \t]*▶[ \t]*自动推进[ \t]+\d+[ \t]*\/[ \t]*\d+[ \t]*(?=\n|$)/g;

/** 自动推进是生成时的进度，不是回复内容。从正文里拿掉，避免复制和大段空白。 */
export function stripDriveMarks(text: string, trimEdges = false): string {
  if (!text.includes("自动推进")) return text;
  DRIVE_LINE.lastIndex = 0;
  const next = text.replace(DRIVE_LINE, "").replace(/\n{3,}/g, "\n\n");
  if (next === text) return text;
  return trimEdges ? next.trim() : next;
}
