import { useEffect, useRef, useState } from "react";

/** 退场时长，必须和 motion.css 的 --dur-exit 一致。 */
export const EXIT_MS = 200;

/**
 * 让条件渲染的浮层能播退场动画。
 *
 * open 变 false 时不立刻卸载：先挂 closing（CSS 用 .is-closing 播 apple-pop-out），
 * 等 exit 毫秒后再真正从 DOM 摘掉。期间 pointer-events 关掉，点不到。
 * 用计时器而不是 animationend：动画被系统动效偏好或 display 变化掐掉时，
 * 卸载仍然会发生，不会出现「关不掉的菜单」。
 */
export function usePresence(open: boolean, exit = EXIT_MS): { mounted: boolean; closing: boolean } {
  const [mounted, setMounted] = useState(open);
  const [closing, setClosing] = useState(false);
  const live = useRef(open);

  useEffect(() => {
    if (open) {
      live.current = true;
      setMounted(true);
      setClosing(false);
      return;
    }
    if (!live.current) return;
    setClosing(true);
    const timer = window.setTimeout(() => {
      live.current = false;
      setMounted(false);
      setClosing(false);
    }, exit);
    return () => window.clearTimeout(timer);
  }, [open, exit]);

  return { mounted, closing };
}
