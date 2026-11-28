import { useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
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
  onToggleLayout,
  layout,
  sideOpen,
}: {
  onToggleSide: () => void;
  onToggleLayout: () => void;
  layout: "chat" | "editor";
  sideOpen: boolean;
}) {
  const [dragging, setDragging] = useState(false);
  const [trafficOpen, setTrafficOpen] = useState(false);
  const trafficRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!trafficOpen) return;
    const closeIfOutside = (event: PointerEvent) => {
      if (!trafficRef.current?.contains(event.target as Node)) setTrafficOpen(false);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setTrafficOpen(false);
    };
    document.addEventListener("pointerdown", closeIfOutside);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("pointerdown", closeIfOutside);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [trafficOpen]);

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
        <div className="tb-traffic" data-open={trafficOpen ? "true" : "false"} ref={trafficRef}>
          <button
            className="tb-traffic-toggle"
            type="button"
            aria-label="窗口控制"
            aria-expanded={trafficOpen}
            title="窗口控制"
            onClick={() => setTrafficOpen((value) => !value)}
          >
            <i className="tb-dot tb-dot-close" aria-hidden="true" />
            <i className="tb-dot tb-dot-min" aria-hidden="true" />
            <i className="tb-dot tb-dot-max" aria-hidden="true" />
          </button>
          <div className="tb-traffic-actions" aria-hidden={!trafficOpen}>
            <button
              className="tl tl-close"
              type="button"
              tabIndex={trafficOpen ? 0 : -1}
              aria-label="关闭"
              title="关闭"
              onClick={() => {
                setTrafficOpen(false);
                bridge.close();
              }}
            >
              <svg className="tl-glyph" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M3.9 3.9 12.1 12.1M12.1 3.9 3.9 12.1" />
              </svg>
            </button>
            <button
              className="tl tl-min"
              type="button"
              tabIndex={trafficOpen ? 0 : -1}
              aria-label="最小化"
              title="最小化"
              onClick={() => {
                setTrafficOpen(false);
                bridge.minimize();
              }}
            >
              <svg className="tl-glyph" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M2.6 8h10.8" />
              </svg>
            </button>
            <button
              className="tl tl-max"
              type="button"
              tabIndex={trafficOpen ? 0 : -1}
              aria-label="最大化"
              title="最大化 / 还原"
              onClick={() => {
                setTrafficOpen(false);
                bridge.toggle();
              }}
            >
              <svg className="tl-glyph tl-glyph-fill" viewBox="0 0 16 16" aria-hidden="true">
                <path d="M1.9 1.9h10L1.9 11.9z" />
                <path d="M14.1 14.1H4.1l10-10z" />
              </svg>
            </button>
          </div>
        </div>
      )}
      {!sideOpen && (
        <button className="tb-btn" type="button" aria-label="展开侧栏" title="展开侧栏" onClick={onToggleSide}>
          <PanelIcon />
        </button>
      )}
      <span className="wordmark" aria-label="RUN-LITE">
        <span className="wm-run">RUN</span>
        <span className="wm-dash">-</span>
        <span className="wm-lite">LITE</span>
      </span>
      <button
        className="tb-layout-toggle"
        type="button"
        data-mode={layout}
        onClick={onToggleLayout}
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
