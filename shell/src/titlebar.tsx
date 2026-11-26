import { useEffect, useState, type PointerEvent as ReactPointerEvent } from "react";
import { PanelIcon } from "./icons";

type Bridge = {
  minimize(): void;
  toggle(): void;
  close(): void;
  beginTitleDrag?: () => void;
  titleDragMove?: () => void;
  endTitleDrag?: () => void;
};

// 桌面端由 preload 注入；网页版没有，就不画窗口按钮。
const bridge = (globalThis as { desktop?: Bridge }).desktop;

export function TitleBar({
  onToggleSide,
  layout,
  onLayout,
}: {
  onToggleSide: () => void;
  layout: "chat" | "editor";
  onLayout: (next: "chat" | "editor") => void;
}) {
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    document.documentElement.dataset.titleDrag = dragging ? "true" : "false";
    return () => {
      delete document.documentElement.dataset.titleDrag;
    };
  }, [dragging]);

  const startDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!bridge?.beginTitleDrag) return;
    event.preventDefault();
    setDragging(true);
    bridge.beginTitleDrag();
    event.currentTarget.setPointerCapture(event.pointerId);
  };
  const moveDrag = () => {
    if (dragging) bridge?.titleDragMove?.();
  };
  const endDrag = () => {
    if (!dragging) return;
    setDragging(false);
    bridge?.endTitleDrag?.();
  };

  return (
    <header className="titlebar">
      {bridge && (
        <div className="tb-traffic">
          <button className="tl tl-close" type="button" aria-label="关闭" title="关闭" onClick={() => bridge.close()}>
            <span aria-hidden="true">×</span>
          </button>
          <button className="tl tl-min" type="button" aria-label="最小化" title="最小化" onClick={() => bridge.minimize()}>
            <span aria-hidden="true">−</span>
          </button>
          <button className="tl tl-max" type="button" aria-label="最大化" title="最大化 / 还原" onClick={() => bridge.toggle()}>
            <span aria-hidden="true">＋</span>
          </button>
        </div>
      )}
      <button className="tb-btn" type="button" aria-label="侧栏" onClick={onToggleSide}>
        <PanelIcon />
      </button>
      <span className="wordmark">
        <span className="wm-run">RUN</span>
        <span className="wm-dash">-</span>
        <span className="wm-lite">LITE</span>
      </span>
      <button
        className="tb-mode-btn"
        type="button"
        data-mode={layout}
        onClick={() => onLayout(layout === "chat" ? "editor" : "chat")}
        title={layout === "chat" ? "切到编辑器" : "切回 Agent"}
        aria-label={layout === "chat" ? "切到编辑器" : "切回 Agent"}
      >
        {layout === "chat" ? (
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <path d="M4 6a2.5 2.5 0 0 1 2.5-2.5h11A2.5 2.5 0 0 1 20 6v8a2.5 2.5 0 0 1-2.5 2.5H10l-5 4v-4h-.5A2.5 2.5 0 0 1 4 14z" />
          </svg>
        ) : (
          <svg viewBox="0 0 24 24" aria-hidden="true">
            <rect x="3.5" y="4.5" width="17" height="15" rx="2" />
            <path d="M9.5 4.5v15" />
            <path d="M13 9.5h4M13 13h4" />
          </svg>
        )}
      </button>
      <div
        className="tb-drag"
        onPointerDown={startDrag}
        onPointerMove={moveDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={() => bridge?.toggle()}
      />
    </header>
  );
}
