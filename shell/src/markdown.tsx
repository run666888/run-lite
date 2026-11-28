import { useMemo } from "react";
import DOMPurify from "dompurify";
import { marked, type TokenizerAndRendererExtension } from "marked";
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
  return (
    <div className="prose md">
      <div className="md-body" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}
