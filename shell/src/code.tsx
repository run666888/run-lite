import { useEffect, useRef, useState } from "react";
import { usePresence } from "./presence";
import DOMPurify from "dompurify";
import { marked } from "marked";
import { renderAsync } from "docx-preview";
import { findFiles, type FoundFile } from "./api";
import { bindEditor } from "./editor-bridge";
import type * as Monaco from "monaco-editor";

export type FileKind = "text" | "image" | "video" | "audio" | "pdf" | "office" | "web" | "binary";

export type OpenFile = {
  /** 工作区内的相对路径；网页则是完整地址 */
  path: string;
  kind: FileKind;
  text?: string;
  saved?: string;
  /** 最近一次读到/写回时磁盘的修改时间，保存时用来发现别处的改动 */
  mtime?: number;
  url?: string;
  /** 打不开时留给用户看的一句原因，别拿「不是纯文本」糊弄人 */
  note?: string;
};

const IMAGE = /\.(png|jpe?g|gif|webp|bmp|ico|avif|svg)$/i;
const VIDEO = /\.(mp4|webm|mov|m4v|mkv|ogv)$/i;
const AUDIO = /\.(mp3|wav|m4a|flac|ogg|aac)$/i;
const PDF = /\.pdf$/i;
const OFFICE = /\.(docx?|pptx?|xlsx?|xlsm|zip|rar|7z|epub)$/i;

export function kindOf(file: string): FileKind {
  const value = String(file || "");
  if (IMAGE.test(value)) return "image";
  if (VIDEO.test(value)) return "video";
  if (AUDIO.test(value)) return "audio";
  if (PDF.test(value)) return "pdf";
  if (OFFICE.test(value)) return "office";
  return "text";
}

export function isText(file: OpenFile) {
  return file.kind === "text";
}

function isMarkdownFile(file: OpenFile) {
  return file.kind === "text" && /\.(md|markdown|mdx)$/i.test(file.path);
}

function isDocxFile(file: OpenFile) {
  return file.kind === "office" && /\.docx$/i.test(file.path);
}

const KIND_LABEL: Record<FileKind, string> = {
  text: "文本",
  image: "图片",
  video: "视频",
  audio: "音频",
  pdf: "PDF",
  office: "文档",
  web: "网页",
  binary: "二进制",
};

type Loader = typeof import("./monaco");

export function Viewer({
  files,
  active,
  onSelect,
  onClose,
  onChange,
  onSave,
  onOpenExternal,
  onOpen,
  tree,
  focus,
  onToggleFocus,
  onAskSelection,
}: {
  files: OpenFile[];
  active: string | null;
  onSelect: (path: string) => void;
  onClose: (path: string) => void;
  onChange: (path: string, text: string) => void;
  onSave: (path: string) => void;
  onOpenExternal: (file: OpenFile) => void;
  onOpen?: (path: string) => void;
  tree?: boolean;
  focus?: boolean;
  onToggleFocus?: () => void;
  onAskSelection?: () => void;
}) {
  const [quick, setQuick] = useState(false);
  const quickPresence = usePresence(quick);
  const [quickQuery, setQuickQuery] = useState("");
  const [quickHits, setQuickHits] = useState<FoundFile[]>([]);
  const [picked, setPicked] = useState(0);
  const [preview, setPreview] = useState(true);

  useEffect(() => {
    setPreview(true);
  }, [active]);

  const stageRef = useRef<HTMLDivElement>(null);
  const stageShown = useRef(false);
  useEffect(() => {
    const node = stageRef.current;
    if (!node) return;
    if (!stageShown.current) {
      stageShown.current = true;
      return;
    }
    node.classList.remove("is-entering");
    void node.offsetWidth;
    node.classList.add("is-entering");
  }, [active]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "p") {
        event.preventDefault();
        setQuick((value) => !value);
      }
      if (event.key === "Escape") setQuick(false);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const open = () => {
      setQuick(true);
      setQuickQuery("");
      setPicked(0);
    };
    window.addEventListener("runlite:quick-open", open);
    return () => window.removeEventListener("runlite:quick-open", open);
  }, []);

  useEffect(() => {
    if (!quick) return;
    const query = quickQuery.trim();
    if (!query) {
      setQuickHits([]);
      setPicked(0);
      return;
    }
    const timer = window.setTimeout(() => {
      findFiles(query)
        .then((result) => {
          setQuickHits(result.files);
          setPicked(0);
        })
        .catch(() => setQuickHits([]));
    }, 160);
    return () => window.clearTimeout(timer);
  }, [quick, quickQuery]);

  function openQuick(path: string) {
    setQuick(false);
    setQuickQuery("");
    onOpen?.(path);
  }

  const quickOpen = quickPresence.mounted ? (
    <div className={`quick-mask${quickPresence.closing ? " is-closing" : ""}`} onClick={() => setQuick(false)}>
      <div className="quick-open" role="dialog" aria-label="快速打开文件" onClick={(event) => event.stopPropagation()}>
        <input
          autoFocus
          value={quickQuery}
          placeholder="输入文件名或路径，回车打开"
          spellCheck={false}
          onChange={(event) => setQuickQuery(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setPicked((value) => Math.min(quickHits.length - 1, value + 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setPicked((value) => Math.max(0, value - 1));
            } else if (event.key === "Enter" && quickHits[picked]) {
              event.preventDefault();
              openQuick(quickHits[picked].path);
            }
          }}
        />
        <div className="quick-hits">
          {quickQuery.trim() === "" ? (
            <p>输入关键字，比如 run.bat 或 arca/runtime</p>
          ) : quickHits.length === 0 ? (
            <p>没有找到匹配的文件。</p>
          ) : (
            quickHits.map((hit, index) => (
              <button
                key={hit.path}
                type="button"
                data-active={index === picked ? "true" : "false"}
                onMouseEnter={() => setPicked(index)}
                onClick={() => openQuick(hit.path)}
              >
                <b>{hit.name}</b>
                <span>{hit.path}</span>
              </button>
            ))
          )}
        </div>
        <p className="quick-foot">Ctrl+P 打开 · Esc 关闭 · 最多 40 条</p>
      </div>
    </div>
  ) : null;

  if (files.length === 0) {
    return (
      <div className="dock-code">
        <div className="preview-empty">
          <p className="dock-empty">{tree ? "从左侧打开文件。" : "从「文件夹」打开文件。"}</p>
        </div>
        {quickOpen}
      </div>
    );
  }
  const current = files.find((file) => file.path === active) ?? files[0];
  const dirty = isText(current) && current.text !== current.saved;
  return (
    <div className="dock-code">
      <div className="code-tabs">
        {files.map((file) => (
          <span key={file.path} className="code-tab" data-active={file.path === current.path ? "true" : "false"}>
            <button type="button" className="code-tab-name" title={file.path} onClick={() => onSelect(file.path)}>
              {file.kind === "web" ? "网页" : file.path.split("/").pop()}
              {isText(file) && file.text !== file.saved && <i className="dot" aria-label="已修改" />}
            </button>
            <button
              type="button"
              className="code-tab-x"
              aria-label="关闭文件"
              onClick={() => {
                if (isText(file) && file.text !== file.saved && !window.confirm(`「${file.path}」还有未保存的改动，仍要关闭吗？`)) return;
                onClose(file.path);
              }}
            >
              ×
            </button>
          </span>
        ))}
      </div>
      <div className="code-stage" ref={stageRef}>
        <PreviewBody
          file={current}
          preview={preview}
          onChange={(text) => onChange(current.path, text)}
          onSave={() => onSave(current.path)}
          onOpenExternal={onOpenExternal}
        />
      </div>
      <div className="code-foot">
        <span className="code-path">{current.kind === "web" ? current.url : current.path}</span>
        <span className="code-kind">{KIND_LABEL[current.kind]}</span>
        {isText(current) ? (
          <>
            {isMarkdownFile(current) && (
              <button className="text-button" type="button" onClick={() => setPreview((value) => !value)}>
                {preview ? "源码" : "预览"}
              </button>
            )}
            <span className="code-state" data-dirty={dirty ? "true" : "false"}>
              {dirty ? "有改动" : "已保存"}
            </span>
            <button className="text-button" type="button" onClick={() => onSave(current.path)}>
              保存
            </button>
            {onAskSelection && (
              <button className="text-button" type="button" onClick={onAskSelection} title="把选中的这段交给模型改">
                改选中
              </button>
            )}
          </>
        ) : (
          <button className="text-button" type="button" onClick={() => onOpenExternal(current)}>
            用系统程序打开
          </button>
        )}
        {onToggleFocus && (
          <button
            className="text-button code-focus"
            type="button"
            onClick={onToggleFocus}
            title={focus ? "还原窗口（Esc）" : "占满窗口，不进入系统全屏"}
          >
            {focus ? "还原窗口" : "占满窗口"}
          </button>
        )}
      </div>
      {quickOpen}
    </div>
  );
}

function PreviewBody({
  file,
  preview,
  onChange,
  onSave,
  onOpenExternal,
}: {
  file: OpenFile;
  preview: boolean;
  onChange: (text: string) => void;
  onSave: () => void;
  onOpenExternal: (file: OpenFile) => void;
}) {
  if (file.kind === "text") {
    if (isMarkdownFile(file) && preview) return <MarkdownPreview text={file.text ?? ""} />;
    return <CodeEditor path={file.path} text={file.text ?? ""} onChange={onChange} onSave={onSave} />;
  }
  if (file.kind === "image") {
    return (
      <div className="preview-media">
        <img src={file.url} alt={file.path} />
      </div>
    );
  }
  if (file.kind === "video") {
    return (
      <div className="preview-media">
        <video src={file.url} controls playsInline preload="metadata" />
      </div>
    );
  }
  if (file.kind === "audio") {
    return (
      <div className="preview-media audio">
        <audio src={file.url} controls preload="metadata" />
      </div>
    );
  }
  if (file.kind === "pdf") {
    return <iframe className="preview-frame" src={`${file.url}#view=FitH`} title={file.path} />;
  }
  if (file.kind === "web") {
    return <iframe className="preview-frame" src={file.url} title={file.path} />;
  }
  if (isDocxFile(file)) {
    return <DocxPreview file={file} />;
  }
  return (
    <div className="preview-fallback">
      <p className="dock-empty">
        {file.note
          ? file.note
          : file.kind === "office"
            ? "Office 文档、压缩包这类文件不在这里拆开，交给系统里装好的程序打开最稳。"
            : "这个文件不是纯文本，先交给系统程序打开。"}
      </p>
      <button className="ghost" type="button" onClick={() => onOpenExternal(file)}>
        用系统程序打开
      </button>
    </div>
  );
}

function MarkdownPreview({ text }: { text: string }) {
  const html = DOMPurify.sanitize(marked.parse(text, { gfm: true, breaks: false }) as string, {
    USE_PROFILES: { html: true },
  });
  return (
    <div className="md-view">
      <div className="md-body" dangerouslySetInnerHTML={{ __html: html }} />
    </div>
  );
}

function DocxPreview({ file }: { file: OpenFile }) {
  const host = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "done" | "error">("loading");

  useEffect(() => {
    let dead = false;
    setState("loading");
    void (async () => {
      try {
        if (!file.url) throw new Error("没有文件地址");
        const response = await fetch(file.url);
        if (!response.ok) throw new Error(`读取失败（${response.status}）`);
        const data = await response.arrayBuffer();
        if (dead || !host.current) return;
        await renderAsync(data, host.current, undefined, {
          className: "docx-body",
          inWrapper: true,
          ignoreWidth: true,
          ignoreHeight: false,
          breakPages: true,
          useBase64URL: true,
        });
        if (!dead) setState("done");
      } catch {
        if (!dead) setState("error");
      }
    })();
    return () => {
      dead = true;
    };
  }, [file.url]);

  return (
    <div className="docx-view">
      {state === "loading" && <p className="docx-note">正在排版文档…</p>}
      {state === "error" && <p className="docx-note">这个文档暂时打不开。</p>}
      <div ref={host} className="docx-host" data-state={state} />
    </div>
  );
}

function applyModel(loader: Loader, editor: Monaco.editor.IStandaloneCodeEditor, path: string, text: string) {
  const { monaco, languageOf } = loader;
  const uri = monaco.Uri.file(`/run-lite/${path}`);
  let model = monaco.editor.getModel(uri);
  if (!model) model = monaco.editor.createModel(text, languageOf(path), uri);
  else if (model.getValue() !== text) model.setValue(text);
  if (editor.getModel() !== model) editor.setModel(model);
}

function CodeEditor({
  path,
  text,
  onChange,
  onSave,
}: {
  path: string;
  text: string;
  onChange: (text: string) => void;
  onSave: () => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const loader = useRef<Loader | null>(null);
  const editor = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const pending = useRef<{ path: string; text: string } | null>(null);
  const changeRef = useRef(onChange);
  const saveRef = useRef(onSave);
  changeRef.current = onChange;
  saveRef.current = onSave;
  const pathRef = useRef(path);
  pathRef.current = path;

  useEffect(() => {
    bindEditor({
      path: () => pathRef.current,
      selection: () => {
        const instance = editor.current;
        const model = instance?.getModel();
        const sel = instance?.getSelection();
        if (!instance || !model || !sel || sel.isEmpty()) return null;
        return {
          text: model.getValueInRange(sel),
          startLine: sel.startLineNumber,
          endLine: sel.endLineNumber,
        };
      },
      markers: () => {
        const model = editor.current?.getModel();
        const monaco = loader.current?.monaco;
        if (!model || !monaco) return [];
        return monaco.editor.getModelMarkers({ resource: model.uri }).map((marker) => ({
          line: marker.startLineNumber,
          message: marker.message,
          severity: marker.severity >= 8 ? ("error" as const) : ("warning" as const),
        }));
      },
    });
    return () => bindEditor(null);
  }, []);

  useEffect(() => {
    let dead = false;
    void (async () => {
      const module = await import("./monaco");
      if (dead || !host.current) return;
      loader.current = module;
      const instance = module.monaco.editor.create(host.current, {
        value: "",
        theme: "runlite",
        automaticLayout: true,
        fontSize: 14,
        lineHeight: 21,
        minimap: { enabled: false },
        scrollBeyondLastLine: false,
        renderLineHighlight: "line",
        smoothScrolling: true,
        tabSize: 2,
        fontFamily: '"Anthropic Mono", "Cascadia Mono", Consolas, monospace',
        fontLigatures: false,
        padding: { top: 12, bottom: 8 },
        scrollbar: { verticalScrollbarSize: 8, horizontalScrollbarSize: 8, useShadows: false },
        overviewRulerLanes: 0,
        hideCursorInOverviewRuler: true,
        overviewRulerBorder: false,
        wordWrap: "off",
        quickSuggestions: { other: true, comments: false, strings: true },
        suggestOnTriggerCharacters: true,
        wordBasedSuggestions: "currentDocument",
        inlineSuggest: { enabled: true },
        tabCompletion: "on",
      });
      instance.addCommand(module.monaco.KeyMod.CtrlCmd | module.monaco.KeyCode.KeyS, () => saveRef.current());
      instance.onDidChangeModelContent(() => {
        const model = instance.getModel();
        if (model) changeRef.current(model.getValue());
      });
      editor.current = instance;
      const queued = pending.current;
      pending.current = null;
      if (queued) applyModel(module, instance, queued.path, queued.text);
    })();
    return () => {
      dead = true;
      loader.current = null;
      const instance = editor.current;
      editor.current = null;
      instance?.dispose();
    };
  }, []);

  useEffect(() => {
    const module = loader.current;
    const instance = editor.current;
    if (!module || !instance) {
      pending.current = { path, text };
      return;
    }
    applyModel(module, instance, path, text);
  }, [path, text]);

  return <div className="code-editor" ref={host} />;
}
