import { useCallback, useMemo, type MouseEvent } from "react";
import DOMPurify from "dompurify";
import { marked, Renderer, type TokenizerAndRendererExtension, type Tokens } from "marked";
import katex from "katex";

marked.setOptions({ gfm: true, breaks: true });

/**
 * 公式处理：先渲染成占位符，等 DOMPurify 净化完再换成 katex 输出。
 * 这样 katex 生成的 MathML/HTML 不会被净化器改写。
 */
function mathPlaceholder(tex: string, display: boolean): string {
  return `<span data-runlite-math="${encodeURIComponent(tex)}" data-display="${display ? 1 : 0}"></span>`;
}

const mathBlock: TokenizerAndRendererExtension = {
  name: "mathBlock",
  level: "block",
  start(src: string) {
    const i = src.search(/\$\$|\\\[/);
    return i < 0 ? undefined : i;
  },
  tokenizer(src: string) {
    const m = /^(?:\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\])[ \t]*(?:\n+|$)/.exec(src);
    if (!m) return undefined;
    const tex = (m[1] ?? m[2] ?? "").trim();
    if (!tex) return undefined;
    return { type: "mathBlock", raw: m[0], text: tex };
  },
  renderer(token) {
    return `${mathPlaceholder(token.text as string, true)}\n`;
  },
};

const mathInline: TokenizerAndRendererExtension = {
  name: "mathInline",
  level: "inline",
  start(src: string) {
    const i = src.search(/\$|\\\(/);
    return i < 0 ? undefined : i;
  },
  tokenizer(src: string) {
    const m = /^(?:\$((?:[^$\\\n]|\\.)+?)\$(?!\d)|\\\(((?:[^\\\n]|\\.)+?)\\\))/.exec(src);
    if (!m) return undefined;
    const raw = m[1];
    const tex = (m[1] ?? m[2] ?? "").trim();
    if (!tex) return undefined;
    // 排除 "$5 和 $10" 这类金额写法：内容首尾不能是空白
    if (raw !== undefined && (/^\s/.test(raw) || /\s$/.test(raw))) return undefined;
    return { type: "mathInline", raw: m[0], text: tex };
  },
  renderer(token) {
    return mathPlaceholder(token.text as string, false);
  },
};

marked.use({ extensions: [mathBlock, mathInline] });

/**
 * 代码块：包一层 .md-code，右上角挂「复制」按钮。
 * 复制按钮点击后在容器上用事件委托处理（见 Markdown 组件），
 * 这样按钮可以跟着一次性渲染出来的 HTML 走，不需要给每块代码注册 React 组件。
 * 正文用 data-* 挂状态，避免和 React 的渲染节奏打架。
 */
const COPY_LABEL = "复制";
const COPY_BUTTON = `<button type="button" class="md-copy" data-md-copy aria-label="${COPY_LABEL}这段代码" title="${COPY_LABEL}"><span class="md-copy-icon" aria-hidden="true"></span></button>`;
const codeRenderer = new Renderer();

function escapeAttr(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

marked.use({
  renderer: {
    code(token: Tokens.Code) {
      const body = codeRenderer.code(token);
      const lang = (token.lang ?? "").trim().split(/\s+/)[0] ?? "";
      return `<div class="md-code"${lang ? ` data-lang="${escapeAttr(lang)}"` : ""}>${COPY_BUTTON}${body}</div>`;
    },
  },
});

/** 剪贴板：优先异步 API，Electron 里偶尔不可用时退回 execCommand。 */
async function writeClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const area = document.createElement("textarea");
      area.value = text;
      area.setAttribute("readonly", "");
      area.style.position = "fixed";
      area.style.top = "-1000px";
      area.style.opacity = "0";
      document.body.append(area);
      area.select();
      const ok = document.execCommand("copy");
      area.remove();
      return ok;
    } catch {
      return false;
    }
  }
}

const MATH_PLACEHOLDER = /<span[^>]*\sdata-runlite-math="([^"]*)"[^>]*>\s*<\/span>/g;
const KATEX_OPTS = { throwOnError: false, strict: false, trust: false } as const;

function renderMath(html: string): string {
  return html.replace(MATH_PLACEHOLDER, (all: string, encoded: string) => {
    try {
      const tex = decodeURIComponent(encoded);
      const displayMode = /data-display="1"/.test(all);
      return katex.renderToString(tex, { ...KATEX_OPTS, displayMode });
    } catch {
      return all;
    }
  });
}

const PURIFY = {
  USE_PROFILES: { html: true, mathMl: true },
  ADD_ATTR: ["target", "rel"],
};

/** 对话消息渲染：GFM（表格、标题、链接、引用、分隔线）+ 代码块 */
export function Markdown({ text }: { text: string }) {
  const html = useMemo(() => {
    const source = text.replace(/\r\n/g, "\n");
    const raw = marked.parse(source, { gfm: true, breaks: true, async: false }) as string;
    return renderMath(DOMPurify.sanitize(raw, PURIFY));
  }, [text]);

  const onCopyClick = useCallback(async (event: MouseEvent<HTMLDivElement>) => {
    const button = (event.target as HTMLElement).closest<HTMLElement>("[data-md-copy]");
    if (!button) return;
    const code = button.closest(".md-code")?.querySelector("code");
    const body = code?.textContent ?? "";
    if (!body.trim()) return;
    const ok = await writeClipboard(body);
    // 按钮上不放文字：图标态由 data-copied 驱动（复制图标 → 对勾），文案只进 tooltip。
    button.dataset.copied = ok ? "true" : "error";
    button.title = ok ? "已复制" : "复制失败";
    window.setTimeout(() => {
      delete button.dataset.copied;
      button.title = COPY_LABEL;
    }, 1400);
  }, []);

  return (
    <div className="prose md" onClick={(event) => void onCopyClick(event)}>
      <div className="md-body" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
