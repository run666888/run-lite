import * as monaco from "monaco-editor";
import editorWorker from "monaco-editor/esm/vs/editor/editor.worker?worker";
import cssWorker from "monaco-editor/esm/vs/language/css/css.worker?worker";
import htmlWorker from "monaco-editor/esm/vs/language/html/html.worker?worker";
import jsonWorker from "monaco-editor/esm/vs/language/json/json.worker?worker";
import tsWorker from "monaco-editor/esm/vs/language/typescript/ts.worker?worker";

self.MonacoEnvironment = {
  getWorker(_id: string, label: string) {
    if (label === "json") return new jsonWorker();
    if (label === "css" || label === "scss" || label === "less") return new cssWorker();
    if (label === "html" || label === "handlebars" || label === "razor") return new htmlWorker();
    if (label === "typescript" || label === "javascript") return new tsWorker();
    return new editorWorker();
  },
};

const LANGUAGES: Record<string, string> = {
  ts: "typescript",
  tsx: "typescript",
  mts: "typescript",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  json: "json",
  jsonc: "json",
  css: "css",
  scss: "scss",
  less: "less",
  html: "html",
  htm: "html",
  md: "markdown",
  markdown: "markdown",
  py: "python",
  sh: "shell",
  bash: "shell",
  bat: "bat",
  cmd: "bat",
  ps1: "powershell",
  yml: "yaml",
  yaml: "yaml",
  toml: "ini",
  ini: "ini",
  sql: "sql",
  rs: "rust",
  go: "go",
  java: "java",
  c: "c",
  h: "c",
  cpp: "cpp",
  hpp: "cpp",
  xml: "xml",
  svg: "xml",
  txt: "plaintext",
};

export function languageOf(path: string) {
  const name = path.split(/[\\/]/).pop() ?? path;
  const ext = name.includes(".") ? name.split(".").pop()!.toLowerCase() : "";
  return LANGUAGES[ext] ?? "plaintext";
}

monaco.editor.defineTheme("runlite", {
  base: "vs-dark",
  inherit: true,
  rules: [
    { token: "comment", foreground: "6f7480", fontStyle: "italic" },
    { token: "keyword", foreground: "c792ea" },
    { token: "string", foreground: "9ece6a" },
    { token: "number", foreground: "e8b872" },
    { token: "type", foreground: "7cc7ff" },
    { token: "function", foreground: "82aaff" },
    { token: "variable", foreground: "e6e6e9" },
    { token: "constant", foreground: "ffb86c" },
  ],
  colors: {
    "editor.background": "#1b1c1f",
    "editor.foreground": "#e6e6e9",
    "editorLineNumber.foreground": "#4a4d55",
    "editorLineNumber.activeForeground": "#9aa0ad",
    "editor.lineHighlightBackground": "#212328",
    "editor.selectionBackground": "#2f4f86",
    "editor.inactiveSelectionBackground": "#26364f",
    "editorCursor.foreground": "#5b8def",
    "editorIndentGuide.background1": "#26282e",
    "editorIndentGuide.activeBackground1": "#3a3d45",
    "editorGutter.background": "#1b1c1f",
    "editorWidget.background": "#212226",
    "editorWidget.border": "#2f3137",
    "editorSuggestWidget.background": "#212226",
    "editorSuggestWidget.selectedBackground": "#2c2f36",
    "scrollbarSlider.background": "#ffffff14",
    "scrollbarSlider.hoverBackground": "#ffffff26",
  },
});

const compiler = {
  allowNonTsExtensions: true,
  allowJs: true,
  jsx: monaco.languages.typescript.JsxEmit.React,
  target: monaco.languages.typescript.ScriptTarget.Latest,
  moduleResolution: monaco.languages.typescript.ModuleResolutionKind.NodeJs,
};
monaco.languages.typescript.typescriptDefaults.setCompilerOptions(compiler);
monaco.languages.typescript.javascriptDefaults.setCompilerOptions(compiler);
monaco.languages.typescript.typescriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
monaco.languages.typescript.javascriptDefaults.setDiagnosticsOptions({ noSemanticValidation: true, noSyntaxValidation: false });
monaco.languages.typescript.typescriptDefaults.setEagerModelSync(true);

function waitFor(token: { isCancellationRequested: boolean; onCancellationRequested: (fn: () => void) => void }, ms: number) {
  return new Promise<void>((resolve) => {
    if (token.isCancellationRequested) {
      resolve();
      return;
    }
    const timer = setTimeout(resolve, ms);
    token.onCancellationRequested(() => {
      clearTimeout(timer);
      resolve();
    });
  });
}

const inlineProvider = {
  async provideInlineCompletions(
    model: monaco.editor.ITextModel,
    position: monaco.Position,
    _context: monaco.languages.InlineCompletionContext,
    token: monaco.CancellationToken,
  ) {
    const file = model.uri.path.replace(/^\/run-lite\//, "");
    if (/\.env($|\.)/i.test(file)) return { items: [] };
    const line = model.getLineContent(position.lineNumber);
    if (line.slice(position.column - 1).trim()) return { items: [] };
    if (line.slice(0, position.column - 1).trim().length < 2) return { items: [] };
    await waitFor(token, 450);
    if (token.isCancellationRequested) return { items: [] };
    const offset = model.getOffsetAt(position);
    const text = model.getValue();
    const controller = new AbortController();
    token.onCancellationRequested(() => controller.abort());
    try {
      const response = await fetch("/api/complete", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          path: file,
          language: model.getLanguageId(),
          prefix: text.slice(Math.max(0, offset - 1800), offset),
          suffix: text.slice(offset, offset + 600),
        }),
        signal: controller.signal,
      });
      if (!response.ok) return { items: [] };
      const data = (await response.json()) as { text?: string };
      const insertText = String(data.text ?? "");
      if (!insertText.trim()) return { items: [] };
      const end = model.getLineMaxColumn(position.lineNumber);
      return {
        items: [
          {
            insertText,
            range: new monaco.Range(position.lineNumber, position.column, position.lineNumber, end),
          },
        ],
      };
    } catch {
      return { items: [] };
    }
  },
  freeInlineCompletions() {},
};

for (const language of new Set(Object.values(LANGUAGES))) {
  monaco.languages.registerInlineCompletionsProvider(language, inlineProvider);
}

export { monaco };
