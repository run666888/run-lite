import { useEffect, useState } from "react";
import {
  addMcp,
  getEngine,
  getHandoff,
  installPlugin,
  listMcp,
  listPlugins,
  openExternal,
  reloadMcp,
  removeMcp,
  removePlugin,
  saveConfig,
  testModel,
  togglePlugin,
  updateMcp,
} from "./api";
import { FileIcon, FolderIcon, GaugeIcon } from "./icons";
import { formatSize } from "./tree";
import { stripDriveMarks } from "./text";
import type {
  ChatMessage,
  Config,
  ContextView,
  Drive,
  EngineStatus,
  FileListing,
  Goal,
  Mode,
  ModePreset,
  PendingQuestion,
  PlanStep,
  McpList,
  PluginList,
  QuickIcon,
  SubagentRun,
  Todo,
  ToolCard,
  UsageSummary,
} from "./types";

// 「继续 n/m」是生成进度，不放进本轮操作列表。
function summarizeSteps(steps: PlanStep[]) {
  const visible = steps.filter((step) => {
    if (step.id === "drive" || step.id.startsWith("drive-")) return false;
    return !["记下要求", "模型流式回复", "整理回复"].includes(step.label);
  });
  const grouped = new Map<string, { id: string; label: string; state: PlanStep["state"]; count: number }>();
  for (const step of visible) {
    const item = grouped.get(step.label);
    if (!item) {
      grouped.set(step.label, { id: step.id, label: step.label, state: step.state, count: 1 });
      continue;
    }
    item.count += 1;
    if (step.state === "run" || (step.state !== "done" && item.state === "done")) item.state = step.state;
  }
  return [...grouped.values()].map((step) => ({
    ...step,
    label: step.count > 1 ? `${step.label} ×${step.count}` : step.label,
  }));
}

export function PlanPane({ steps, todos = [] }: { steps: PlanStep[]; todos?: Todo[] }) {
  const summarizedSteps = summarizeSteps(steps);
  if (!summarizedSteps.length && !todos.length) return <p className="dock-empty">暂无待办或工具操作。</p>;
  const done = todos.filter((todo) => todo.status === "completed").length;
  return (
    <div className="plan-pane">
      {todos.length > 0 && (
        <section className="todo-block">
          <div className="todo-head">
            <span>待办</span>
            <small>
              {done}/{todos.length}
            </small>
          </div>
          <ul className="todos">
            {todos.map((todo) => (
              <li key={todo.id} data-state={todo.status}>
                <i>{todo.status === "completed" ? "✓" : todo.status === "in_progress" ? "▶" : "·"}</i>
                <span>{todo.content}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {summarizedSteps.length > 0 && (
        <section>
          <div className="todo-head">
            <span>本轮操作</span>
          </div>
          <ol className="steps">
            {summarizedSteps.map((step) => (
              <li key={step.id} data-state={step.state}>
                <i />
                <span>{step.label}</span>
              </li>
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

export function FilePane({
  listing,
  loading,
  error,
  onOpen,
  onInsert,
  onSend,
}: {
  listing: FileListing | null;
  loading: boolean;
  error: string;
  onOpen: (path: string) => void;
  onInsert: (path: string) => void;
  onSend: (path: string) => void;
}) {
  const parts = (listing?.path ?? "").split("/").filter(Boolean);
  return (
    <div className="file-pane">
      <div className="crumbs">
        <button type="button" className="crumb" onClick={() => onOpen("")}>
          工作区
        </button>
        {parts.map((part, index) => (
          <button key={`${part}-${index}`} type="button" className="crumb" onClick={() => onOpen(parts.slice(0, index + 1).join("/"))}>
            {part}
          </button>
        ))}
      </div>
      {error && <p className="banner">{error}</p>}
      <div className="file-scroll">
        {listing?.parent !== null && listing && (
          <button type="button" className="file-row" onClick={() => onOpen(listing.parent ?? "")}>
            <FolderIcon />
            <span>上一级</span>
          </button>
        )}
        {listing?.entries.map((entry) => {
          const rel = listing.path ? `${listing.path}/${entry.name}` : entry.name;
          if (entry.kind === "dir") {
            return (
              <button key={entry.name} type="button" className="file-row" onClick={() => onOpen(rel)}>
                <FolderIcon />
                <span>{entry.name}</span>
              </button>
            );
          }
          return (
            <button
              key={entry.name}
              type="button"
              className="file-row"
              onClick={() => onInsert(rel)}
              onDoubleClick={() => onSend(rel)}
            >
              <FileIcon />
              <span>{entry.name}</span>
              <small>{formatSize(entry.size)}</small>
            </button>
          );
        })}
        {listing && listing.entries.length === 0 && <p className="dock-empty">这个文件夹是空的。</p>}
        {loading && <p className="dock-empty">正在列出</p>}
      </div>
      <p className="file-hint">单击放进输入框，双击直接读取。</p>
      {listing?.truncated && <p className="file-hint">只显示前 200 项。</p>}
    </div>
  );
}

function clockText(at: number) {
  return new Date(at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" });
}

function dayText(key: string) {
  if (!key) return "还没有";
  const today = new Date();
  const todayKey = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, "0")}-${String(today.getDate()).padStart(2, "0")}`;
  if (key === todayKey) return "今天";
  const [, month, day] = key.split("-");
  return `${Number(month)} 月 ${Number(day)} 日`;
}

export function GoalPane({
  goal,
  onPatch,
}: {
  goal?: Goal | null;
  onPatch: (patch: { objective?: string; status?: Goal["status"]; manual?: boolean }) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(goal?.objective ?? "");
  if (!goal) {
    return (
      <div className="goal-pane">
        <p className="dock-empty">暂无目标。</p>
      </div>
    );
  }
  return (
    <div className="goal-pane">
      <div className="goal-card" data-status={goal.status}>
        <div className="goal-head">
          <span className="goal-tag">{goal.status === "done" ? "已完成" : "进行中"}</span>
          <small>
            {goal.manual ? "手动设定" : "本会话目标"}
          </small>
        </div>
        {editing ? (
          <div className="goal-edit">
            <textarea
              value={draft}
              rows={3}
              autoFocus
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") setEditing(false);
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  const text = draft.trim();
                  if (text) onPatch({ objective: text });
                  setEditing(false);
                }
              }}
            />
            <div className="goal-actions">
              <button className="ghost" type="button" onClick={() => setEditing(false)}>
                取消
              </button>
              <button
                className="primary"
                type="button"
                onClick={() => {
                  const text = draft.trim();
                  if (text) onPatch({ objective: text });
                  setEditing(false);
                }}
              >
                保存目标
              </button>
            </div>
          </div>
        ) : (
          <p className="goal-text" onDoubleClick={() => setDraft(goal.objective)}>
            {goal.objective}
          </p>
        )}
        {!editing && (
          <div className="goal-actions">
            <button
              className="ghost"
              type="button"
              onClick={() => {
                setDraft(goal.objective);
                setEditing(true);
              }}
            >
              编辑
            </button>
            {goal.status === "active" ? (
              <button className="ghost" type="button" onClick={() => onPatch({ status: "done" })}>
                标记完成
              </button>
            ) : (
              <button className="ghost" type="button" onClick={() => onPatch({ status: "active" })}>
                重新开始
              </button>
            )}
            {goal.manual && (
              <button className="ghost" type="button" onClick={() => onPatch({ manual: false })}>
                恢复自动跟上
              </button>
            )}
          </div>
        )}
      </div>
      {goal.history?.some((item) => item.kind !== "update") && (
        <div className="goal-history">
          <p className="file-hint">目标记录</p>
          <ul>
            {[...goal.history]
              .filter((item) => item.kind !== "update")
              .reverse()
              .slice(0, 8)
              .map((item, index) => (
                <li key={`${item.at}-${index}`}>
                  <small>{clockText(item.at)}</small>
                  <span>{item.text}</span>
                  <em>{historyKind(item.kind)}</em>
                </li>
              ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function historyKind(kind: string) {
  if (kind === "created") return "建立";
  if (kind === "update") return "跟随";
  if (kind === "manual") return "手动";
  if (kind === "done") return "完成";
  if (kind === "active") return "重开";
  return "备注";
}

export function ContextPane({
  view,
  messages,
  sessionId,
  engineOn,
  onRestore,
  onHandoff,
}: {
  view?: ContextView | null;
  messages: ChatMessage[];
  sessionId: string;
  engineOn?: boolean;
  onRestore: (blockId: string) => void;
  onHandoff: (full: boolean) => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [openId, setOpenId] = useState<string | null>(null);
  const [full, setFull] = useState(false);
  const [busy, setBusy] = useState<"" | "copy" | "save" | "new">("");
  const [handoffNote, setHandoffNote] = useState("");
  const [engine, setEngine] = useState<EngineStatus | null>(null);

  useEffect(() => {
    if (!engineOn || !sessionId) {
      setEngine(null);
      return;
    }
    let alive = true;
    const load = () => {
      getEngine(sessionId)
        .then((next) => {
          if (alive) setEngine(next);
        })
        .catch(() => {
          if (alive) setEngine(null);
        });
    };
    load();
    const timer = window.setInterval(load, 6000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [engineOn, sessionId]);

  if (!view) {
    return <p className="dock-empty">暂无上下文。</p>;
  }
  const biliStats = engine?.stats ?? engine?.bili ?? null;
  const pct = Math.min(100, Math.round(view.pressure * 100));
  const q = query.trim().toLowerCase();
  const blocks = view.blocks.filter((block) => !q || block.id.includes(q) || block.summary.toLowerCase().includes(q));
  const items = view.items.filter((item) => !q || `${item.preview} ${item.role}`.toLowerCase().includes(q));
  const restored = view.restored ?? [];

  async function buildHandoff() {
    const document = await getHandoff(sessionId, full);
    const summary = `${document.stats.blocks} 个块 · ${document.stats.included} 条对话 · ${Math.round(document.chars / 1000)}k 字`;
    return { document, summary };
  }

  async function copyHandoff() {
    if (busy) return;
    setBusy("copy");
    setHandoffNote("");
    try {
      const { document, summary } = await buildHandoff();
      await navigator.clipboard.writeText(document.markdown);
      setHandoffNote(`已复制 ${summary}`);
    } catch (error) {
      setHandoffNote(error instanceof Error ? `没有复制成功：${error.message}` : "没有复制成功");
    } finally {
      setBusy("");
    }
  }

  async function saveHandoff() {
    if (busy) return;
    setBusy("save");
    setHandoffNote("");
    try {
      const { document, summary } = await buildHandoff();
      const blob = new Blob([document.markdown], { type: "text/markdown;charset=utf-8" });
      const href = URL.createObjectURL(blob);
      const anchor = window.document.createElement("a");
      anchor.href = href;
      anchor.download = document.filename;
      anchor.click();
      window.setTimeout(() => URL.revokeObjectURL(href), 4000);
      setHandoffNote(`已存成 ${document.filename} · ${summary}`);
    } catch (error) {
      setHandoffNote(error instanceof Error ? `没有存下来：${error.message}` : "没有存下来");
    } finally {
      setBusy("");
    }
  }

  async function startHandoff() {
    if (busy) return;
    setBusy("new");
    setHandoffNote("");
    try {
      await onHandoff(full);
      setHandoffNote("已经开了一个接手会话，直接从那里接着做。");
    } catch (error) {
      setHandoffNote(error instanceof Error ? `没有开成：${error.message}` : "没有开成");
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="context-pane">
      <section className="handoff-card">
        <div className="handoff-head">
          <strong>对话交接</strong>
          <small>导出成 Markdown：粘到别处，或直接开一个新会话接住。</small>
        </div>
        <div className="handoff-actions">
          <button className="ghost" type="button" disabled={busy !== ""} onClick={() => void copyHandoff()}>
            {busy === "copy" ? "复制中…" : "复制交接"}
          </button>
          <button className="ghost" type="button" disabled={busy !== ""} onClick={() => void saveHandoff()}>
            {busy === "save" ? "存盘中…" : "存成文件"}
          </button>
          <button className="primary" type="button" disabled={busy !== ""} onClick={() => void startHandoff()}>
            {busy === "new" ? "正在开…" : "新会话接手"}
          </button>
        </div>
        <label className="handoff-full">
          <input type="checkbox" checked={full} onChange={(event) => setFull(event.target.checked)} />
          连压缩块的原文一起带上（文档会长很多）
        </label>
        <p className="handoff-note">
          {handoffNote || `会带上 ${view.blocks.length} 个块摘要、目标与待办，和最近的可见对话。`}
        </p>
      </section>
      <div className="meter" aria-hidden>
        <i style={{ width: `${pct}%` }} data-hot={view.nudge === "空闲" ? "false" : "true"} />
      </div>
      <p className="context-stat">
        {view.source === "engine" ? "压缩后 " : ""}
        {view.source === "estimate"
          ? "bili 还没回报这一轮用量，百分比先不显示"
          : `${Math.round(view.visibleTokens)} / ${view.limit} · ${pct}% · ${view.nudge}`}
      </p>
      <p className="file-hint">
        {view.source === "engine" && typeof view.rawTokens === "number"
          ? `压缩前约 ${view.rawTokens} token（本地估算）· 引擎 ${view.engineBlocks ?? 0} 块`
          : `文本 ${view.textTokens} · 工具 ${view.toolTokens} · 摘要 ${view.summaryTokens} · 已收起 ${view.shadowedTokens}`}
      </p>
      {engineOn && (
        <p className="file-hint engine-stat">
          {engine
            ? engine.running
              ? `billion-context ${engine.version} · ${Math.round(biliStats?.contextTokens ?? 0)} / ${biliStats?.contextWindow ?? "?"} token · ${biliStats?.blocks ?? 0} 块 · 命中 ${Math.round(biliStats?.cacheHitPct ?? 0)}%`
              : engine.state === "error"
                ? `billion-context 没起来：${engine.error || "未知错误"}`
                : "billion-context 未启动"
            : "正在问 billion-context…"}
        </p>
      )}
      <input
        className="context-search"
        value={query}
        placeholder="在摘要和原文里找"
        onChange={(event) => setQuery(event.target.value)}
      />
      {blocks.length > 0 && (
        <ul className="blocks">
          {blocks.map((block) => {
            const open = openId === block.id;
            const originals = messages
              .filter((message) => typeof message.seq === "number" && message.seq >= block.startSeq && message.seq <= block.endSeq)
              .slice(0, 12);
            return (
              <li key={block.id} data-open={open ? "true" : "false"}>
                <button
                  className="block-head"
                  type="button"
                  aria-expanded={open}
                  onClick={() => setOpenId(open ? null : block.id)}
                >
                  <strong>
                    {block.id} · 第 {block.tier} 层
                  </strong>
                  <small>
                    {block.startSeq}-{block.endSeq} · {block.shadowedTokens} token
                  </small>
                  <i aria-hidden>{open ? "收起" : "点开"}</i>
                </button>
                {open && (
                  <div className="block-body">
                    <p className="block-summary">{block.summary}</p>
                    {block.verified && block.verified.length > 0 && (
                      <p className="file-hint">核对过：{block.verified.join("、")}</p>
                    )}
                    {originals.length > 0 && (
                      <div className="block-originals">
                        {originals.map((message) => (
                          <div key={message.id}>
                            <b>
                              #{message.seq} {roleLabel(message.role)}
                            </b>
                            <pre>{stripDriveMarks(String(message.content ?? ""), true).slice(0, 800)}</pre>
                          </div>
                        ))}
                      </div>
                    )}
                    <button className="ghost" type="button" onClick={() => onRestore(block.id)}>
                      放回上下文
                    </button>
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {restored.length > 0 && (
        <div className="restored-blocks">
          <p className="file-hint">已经放回来的块</p>
          {restored.map((block) => (
            <p key={block.id}>
              <b>{block.id}</b> 序号 {block.startSeq}-{block.endSeq} · {block.tier} 层 ·{" "}
              {block.restoredAt ? clockText(block.restoredAt) : "较早"}
            </p>
          ))}
        </div>
      )}
      <ul className="context-items">
        {items.map((item, index) => (
          <li key={`${item.state}-${item.seq}-${index}`} data-state={item.state}>
            <b>#{item.seq}</b>
            <span title={item.role}>{roleLabel(item.role)}</span>
            <em>{item.preview || "空"}</em>
            <small>{item.tokens}</small>
          </li>
        ))}
      </ul>
    </div>
  );
}

function roleLabel(role: string) {
  if (role === "user") return "用户";
  if (role === "assistant") return "助手";
  if (role === "tool") return "工具";
  if (role === "system") return "系统";
  if (role === "summary") return "摘要";
  return role.slice(0, 2);
}

export function SkillsPane({ config, onChange }: { config: Config; onChange: (config: Config) => void }) {
  const [error, setError] = useState("");

  async function toggle(id: string) {
    const next = config.skills[id] === false;
    const previous = config;
    setError("");
    onChange({ ...config, skills: { ...config.skills, [id]: next } });
    try {
      onChange(await saveConfig({ skills: { [id]: next } }));
    } catch (caught) {
      onChange(previous);
      setError(caught instanceof Error ? caught.message : "保存失败");
    }
  }

  return (
    <div className="skills-pane">
      <p className="file-hint">关掉的技能不会出现在模型的工具列表里，对话也不会调用它。</p>
      {error && <p className="banner">{error}</p>}
      {config.catalog.map((skill) => (
        <div className="skill-row" key={skill.id}>
          <div>
            <strong>
              {skill.name}
              <em>{skill.risk === "write" ? "会改动" : "只读"}</em>
            </strong>
            <p>{skill.description}</p>
          </div>
          <button
            className="switch"
            type="button"
            aria-pressed={config.skills[skill.id] !== false}
            aria-label={skill.name}
            onClick={() => void toggle(skill.id)}
          >
            <i />
          </button>
        </div>
      ))}
    </div>
  );
}

export function ModelPane({ config, onOpenSettings }: { config: Config; onOpenSettings: () => void }) {
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [testing, setTesting] = useState(false);

  async function probe() {
    setError("");
    setNote("");
    setTesting(true);
    try {
      const result = await testModel({});
      setNote(`通了，${result.latencyMs} ms。${result.sample ? `对方回了「${result.sample}」。` : ""}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "探测失败");
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="model-pane">
      <div className="fact">
        <span>接口</span>
        <strong>{config.providerLabel}</strong>
      </div>
      <div className="fact">
        <span>模型</span>
        <strong title={config.legacyModel ? `${config.legacyModel} → ${config.wireModel}` : config.wireModel}>{config.wireModel}</strong>
      </div>
      <div className="fact">
        <span>密钥</span>
        <strong data-on={config.hasKey ? "true" : "false"}>{config.hasKey ? "已保存" : "未填写"}</strong>
      </div>
      <div className="fact">
        <span>窗口</span>
        <strong>{config.contextLimit.toLocaleString("zh-CN")}</strong>
      </div>
      <div className="fact">
        <span>思考</span>
        <strong>{config.thinkingKind === "off" ? "关" : config.thinkingKind === "stream" ? "开，看得见" : "开，不显示"}</strong>
      </div>
      {error && <p className="banner">{error}</p>}
      {note && <p className="note">{note}</p>}
      <div className="pane-actions">
        <button className="ghost" type="button" disabled={!config.hasKey || testing} onClick={() => void probe()}>
          {testing ? "探测中" : "探测"}
        </button>
        <button className="ghost" type="button" onClick={onOpenSettings}>
          详细设置
        </button>
      </div>
      {!config.hasKey && <p className="file-hint">没填密钥时，本机技能照样能用，但不会有模型推理。</p>}
    </div>
  );
}

export function GaugeBadge({ pressure }: { pressure: number }) {
  const pct = Math.min(100, Math.round(pressure * 100));
  return (
    <span className="gauge-badge" data-hot={pct >= 80 ? "true" : "false"} title={`上下文占用 ${pct}%`}>
      <GaugeIcon />
      {pct}%
    </span>
  );
}

export function ToolView({
  tool,
  deciding = false,
  onDecide,
  onOpenFile,
}: {
  tool: ToolCard;
  deciding?: boolean;
  onDecide?: (approved: boolean, remember?: boolean) => void;
  onOpenFile?: (path: string) => void;
}) {
  const [open, setOpen] = useState(false);
  if (tool.state === "need_approval") {
    return (
      <div className="approval">
        <div>
          <strong>
            {tool.name}需要确认
            {tool.risk === "write" && <em>会改动</em>}
          </strong>
          <p>{tool.summary}</p>
        </div>
        <div className="approval-actions">
          <button className="ghost" type="button" disabled={deciding} onClick={() => onDecide?.(false)}>
            拒绝
          </button>
          <button
            className="ghost always"
            type="button"
            disabled={deciding}
            title="以后同类的操作直接放行，不再询问"
            onClick={() => onDecide?.(true, true)}
          >
            总是允许
          </button>
          <button className="primary" type="button" disabled={deciding} onClick={() => onDecide?.(true)}>
            {deciding ? "稍等" : "允许"}
          </button>
        </div>
      </div>
    );
  }

  const label =
    tool.state === "running"
      ? "进行中"
      : tool.state === "error"
        ? "失败"
        : tool.state === "denied"
          ? "已拒绝"
          : "完成";
  return (
    <div className="tool" data-state={tool.state} data-open={open ? "true" : "false"}>
      <div className="tool-head">
        <button type="button" className="tool-toggle" disabled={!tool.detail} onClick={() => setOpen((value) => !value)}>
          <i data-state={tool.state} />
          <span>{tool.name}</span>
          <em>{tool.summary}</em>
          <small>{label}</small>
          {tool.detail && <b className="tool-chevron">{open ? "收起" : "展开"}</b>}
        </button>
        {tool.file && tool.state !== "error" && onOpenFile && (
          <button
            type="button"
            className="tool-open"
            title={`在编辑器打开 ${tool.file}`}
            aria-label={`在编辑器打开 ${tool.file}`}
            onClick={() => onOpenFile(tool.file as string)}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 1.5h5L13 6v8.5H4z" fill="none" stroke="currentColor" strokeWidth="1.2" />
              <path d="M9 1.5V6h4" fill="none" stroke="currentColor" strokeWidth="1.2" />
            </svg>
            打开
          </button>
        )}
      </div>
      {tool.verify && <VerifyStrip verify={tool.verify} onOpenFile={onOpenFile} />}
      {open && tool.detail && <pre className="tool-detail">{tool.detail}</pre>}
    </div>
  );
}

function VerifyStrip({
  verify,
  onOpenFile,
}: {
  verify: NonNullable<ToolCard["verify"]>;
  onOpenFile?: (path: string) => void;
}) {
  const items = verify.items ?? [];
  return (
    <div className="verify" data-state={verify.state}>
      <p className="verify-line">
        <span>验收</span>
        <em>{verify.summary}</em>
      </p>
      {items.length > 0 && (
        <ul>
          {items.map((item) => {
            const where = `${item.file}:${item.line}`;
            const body = (
              <>
                <b>{where}</b>
                <span>{item.message}</span>
              </>
            );
            return (
              <li key={`${where}:${item.message}`}>
                {onOpenFile ? (
                  <button type="button" onClick={() => onOpenFile(item.file)}>
                    {body}
                  </button>
                ) : (
                  <div>{body}</div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// 一轮里所有工具调用收进一条「过程」；默认收起，只有需要确认时才自动打开。
export function ProcessGroup({
  tools,
  running = false,
  deciding = false,
  onDecide,
  onOpenFile,
}: {
  tools: ToolCard[];
  running?: boolean;
  deciding?: boolean;
  onDecide?: (approved: boolean, remember?: boolean) => void;
  onOpenFile?: (path: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const waiting = tools.some((tool) => tool.state === "need_approval");
  const verifyFail = tools.some((tool) => tool.verify?.state === "fail" || tool.verify?.state === "error");
  useEffect(() => {
    if (waiting || verifyFail) setOpen(true);
  }, [waiting, verifyFail]);
  if (!tools.length) return null;
  const settled = tools.filter((tool) => tool.state !== "running" && tool.state !== "need_approval").length;
  return (
    <div className="process" data-open={open ? "true" : "false"}>
      <button type="button" className="process-head" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <span className="process-dot" data-running={running ? "true" : "false"} />
        <b>过程</b>
        <span>
          {running ? `进行中 ${settled}/${tools.length}` : verifyFail ? "验收没过" : `${tools.length} 步`}
        </span>
        <i>{open ? "收起" : "展开"}</i>
      </button>
      {open && (
        <div className="process-body">
          {tools.map((tool) => (
            <ToolView key={tool.id} tool={tool} deciding={deciding} onDecide={onDecide} onOpenFile={onOpenFile} />
          ))}
        </div>
      )}
    </div>
  );
}

function formatTokens(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 10_000) return `${Math.round(value / 1000)}k`;
  return value.toLocaleString("zh-CN");
}

function formatDuration(from: number, to?: number) {
  const ms = Math.max(0, (to ?? Date.now()) - from);
  if (ms < 1000) return "刚刚";
  const seconds = Math.round(ms / 1000);
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes} 分 ${seconds % 60} 秒`;
  return `${Math.floor(minutes / 60)} 小时 ${minutes % 60} 分`;
}

export function AgentsPane({ agents }: { agents: SubagentRun[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  if (!agents.length) {
    return (
      <div className="agents-pane">
        <p className="dock-empty">还没有分出去的任务。</p>
      </div>
    );
  }
  const running = agents.filter((agent) => agent.state === "running");
  const done = agents.filter((agent) => agent.state === "done");
  const failed = agents.filter((agent) => agent.state === "error");
  const tokens = agents.reduce((sum, agent) => sum + (agent.tokens || 0), 0);
  const groups = [
    { id: "running", title: "进行中", items: running },
    { id: "done", title: "完成", items: done },
    { id: "error", title: "没有完成", items: failed },
  ].filter((group) => group.items.length > 0);
  return (
    <div className="agents-pane">
      <div className="agents-head">
        <strong>分头进行</strong>
        <small>
          {running.length} 进行中 · {done.length} 完成
          {failed.length ? ` · ${failed.length} 没有完成` : ""} · {formatTokens(tokens)} token
        </small>
      </div>
      {groups.map((group) => (
        <section className="agent-group" key={group.id}>
          <h4>{group.title}</h4>
          <ul>
            {group.items.map((agent) => (
              <li key={agent.id} data-state={agent.state} data-open={openId === agent.id ? "true" : "false"}>
                <button
                  type="button"
                  aria-expanded={openId === agent.id}
                  onClick={() => setOpenId(openId === agent.id ? null : agent.id)}
                >
                  <span>{agent.task}</span>
                  <small>
                    {formatDuration(agent.startedAt, agent.endedAt)}
                    {agent.tokens ? ` · ${formatTokens(agent.tokens)}` : ""}
                  </small>
                </button>
                {openId === agent.id && <AgentDetail agent={agent} />}
              </li>
            ))}
          </ul>
        </section>
      ))}
    </div>
  );
}

function AgentDetail({ agent }: { agent: SubagentRun }) {
  return (
    <div className="agent-detail">
      <p>{agent.task}</p>
      <pre>{agent.detail || agent.summary || "还没有返回内容。"}</pre>
      <small>
        {clockText(agent.startedAt)} 开始 · {formatDuration(agent.startedAt, agent.endedAt)}
        {agent.tokens ? ` · 约 ${formatTokens(agent.tokens)} token` : ""}
      </small>
    </div>
  );
}

type HeatMode = "day" | "week" | "cumulative";

function weekKey(date: string) {
  const value = new Date(`${date}T00:00:00`);
  const offset = (value.getDay() + 6) % 7;
  value.setDate(value.getDate() - offset);
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
}

function buildHeat(usage: UsageSummary, mode: HeatMode) {
  const days = usage.days;
  const weekTotals = new Map<string, number>();
  for (const day of days) {
    const key = weekKey(day.date);
    weekTotals.set(key, (weekTotals.get(key) ?? 0) + day.total);
  }
  let running = 0;
  const cells: { date: string; value: number; label: string }[] = [];
  const first = days[0];
  if (first) {
    const pad = (new Date(`${first.date}T00:00:00`).getDay() + 6) % 7;
    for (let index = 0; index < pad; index += 1) cells.push({ date: `pad-${index}`, value: -1, label: "" });
  }
  for (const day of days) {
    running += day.total;
    if (mode === "day") cells.push({ date: day.date, value: day.total, label: "当日" });
    else if (mode === "week") {
      const key = weekKey(day.date);
      cells.push({ date: day.date, value: weekTotals.get(key) ?? 0, label: `周 ${dayText(key)}` });
    } else cells.push({ date: day.date, value: running, label: "累计" });
  }
  const real = cells.filter((cell) => cell.value >= 0);
  const max = Math.max(1, ...real.map((cell) => cell.value));
  return cells.map((cell) => ({
    ...cell,
    level: cell.value <= 0 ? 0 : Math.min(4, Math.ceil((cell.value / max) * 4)),
  }));
}

export function UsagePane({ usage }: { usage?: UsageSummary | null }) {
  const [mode, setMode] = useState<HeatMode>("day");
  if (!usage) return <p className="dock-empty">正在读用量账本…</p>;
  const cells = buildHeat(usage, mode);
  const total = usage.totals.tokens;
  const share = usage.peak.tokens && total ? Math.round((usage.peak.tokens / total) * 100) : 0;
  const change = usage.prev30.tokens
    ? Math.round(((usage.last30.tokens - usage.prev30.tokens) / usage.prev30.tokens) * 100)
    : 0;
  const realCells = cells.filter((cell) => cell.value >= 0);
  const sum = realCells.reduce((accumulator, cell) => accumulator + Math.max(0, cell.value), 0);
  // 「每周」视图每个日格填的都是整周总量，按格相加会重复七次，所以这里按周去重再合计。
  const weekTotals = new Map<string, number>();
  for (const day of usage.days) {
    const key = weekKey(day.date);
    weekTotals.set(key, (weekTotals.get(key) ?? 0) + day.total);
  }
  const weekSum = [...weekTotals.values()].reduce((accumulator, value) => accumulator + value, 0);
  return (
    <div className="usage-pane">
      <div className="usage-cards">
        <UsageCard label="累计 Token" value={formatTokens(total)} hint={`输入 ${formatTokens(usage.totals.input)} · 输出 ${formatTokens(usage.totals.output)}`} />
        <UsageCard label="今天" value={formatTokens(usage.todayTokens)} hint={`昨天 ${formatTokens(usage.yesterdayTokens)}`} />
        <UsageCard label="近 7 天" value={formatTokens(usage.last7.tokens)} hint={`近 30 天 ${formatTokens(usage.last30.tokens)}`} />
        <UsageCard label="峰值日" value={formatTokens(usage.peak.tokens)} hint={dayText(usage.peak.date)} />
        <UsageCard label="最长会话" value={formatTokens(usage.longestSession.total)} hint={usage.longestSession.title || "还没有"} />
        <UsageCard label="连续活跃" value={`${usage.currentStreak} 天`} hint={`最长 ${usage.longestStreak} 天`} />
        <UsageCard label="活跃天数" value={String(usage.activeDays)} hint={`平均 ${formatTokens(usage.avgPerActiveDay)}/天`} />
        <UsageCard label="子智能体" value={`${usage.agents} 个`} hint={`约 ${formatTokens(usage.agentTokens)} token`} />
        {usage.channels && (
          <>
            <UsageCard
              label="桌面入口"
              value={formatTokens(usage.channels.local.tokens)}
              hint={`${usage.channels.local.sessions} 个会话${usage.channels.local.turns ? ` · ${usage.channels.local.turns} 轮` : ""}`}
            />
            <UsageCard
              label="QQ 通道"
              value={formatTokens(usage.channels.qq.tokens)}
              hint={
                usage.channels.qq.sessions
                  ? `${usage.channels.qq.sessions} 个会话${usage.channels.qq.turns ? ` · ${usage.channels.qq.turns} 轮` : ""}`
                  : "还没从 QQ 跑过回合"
              }
            />
          </>
        )}
      </div>
      <div className="heat-head">
        <div>
          <strong>Token 热力图</strong>
          <small>最近 {realCells.length} 天 · 深色代表用量大</small>
        </div>
        <div className="seg">
          <button type="button" aria-pressed={mode === "day"} onClick={() => setMode("day")}>
            每日
          </button>
          <button type="button" aria-pressed={mode === "week"} onClick={() => setMode("week")}>
            每周
          </button>
          <button type="button" aria-pressed={mode === "cumulative"} onClick={() => setMode("cumulative")}>
            累计
          </button>
        </div>
      </div>
      <div className="heatmap">
        <div className="heat-grid">
          {cells.map((cell) => (
            <i
              key={cell.date}
              data-level={cell.level}
              data-pad={cell.value < 0 ? "true" : "false"}
              title={
                cell.value < 0
                  ? ""
                  : `${cell.date} · ${cell.label} ${formatTokens(cell.value)} token${cell.label === "累计" ? "（到这天为止）" : ""}`
              }
            />
          ))}
        </div>
        <div className="heat-legend">
          <span>少</span>
          <i data-level="0" />
          <i data-level="1" />
          <i data-level="2" />
          <i data-level="3" />
          <i data-level="4" />
          <span>多</span>
          <em>
            {mode === "week" ? `合计 ${formatTokens(weekSum)}` : mode === "cumulative" ? `合计 ${formatTokens(total)}` : `当前范围 ${formatTokens(sum)}`}
          </em>
        </div>
      </div>
      <div className="usage-insights">
        <p>
          近 30 天 {formatTokens(usage.last30.tokens)} token
          {usage.prev30.tokens ? `，比前 30 天${change >= 0 ? "多" : "少"} ${Math.abs(change)}%` : ""}。
        </p>
        <p>
          最活跃的是{usage.busiestWeekday.name}；峰值日 {dayText(usage.peak.date)}
          {total ? `，占累计 ${share}%` : ""}。
        </p>
        <p>
          会话 {usage.sessions} 个，其中 {usage.agentSessions} 个用过子智能体。账本按字符折算 token，和模型账单会有偏差。
        </p>
      </div>
    </div>
  );
}

function UsageCard({ label, value, hint }: { label: string; value: string; hint: string }) {
  return (
    <div className="usage-card">
      <small>{label}</small>
      <b>{value}</b>
      <em>{hint}</em>
    </div>
  );
}

// 64 点阵：8×8 的小方块，思考时按对角线错峰亮起，颜色跟着相位转，像彩色马赛克在加载。
export function Mosaic({
  size = 8,
  cell = 2,
  running = true,
  label,
}: {
  size?: number;
  cell?: number;
  running?: boolean;
  label?: string;
}) {
  return (
    <span
      className="mosaic"
      data-running={running ? "true" : "false"}
      style={{ gridTemplateColumns: `repeat(${size}, ${cell}px)`, gridAutoRows: `${cell}px` }}
      role="img"
      aria-label={label ?? (running ? "正在思考" : "思考")}
    >
      {Array.from({ length: size * size }, (_, index) => (
        <i
          key={index}
          data-col={index % size}
          style={{ animationDelay: `${((index % size) + Math.floor(index / size)) * 0.075}s` }}
        />
      ))}
    </span>
  );
}

export function Think({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const clean = text.replace(/\s+/g, " ").trim();
  const count = text.trim().length;
  const size = count >= 1000 ? `${(count / 1000).toFixed(1)}k 字` : `${count} 字`;
  return (
    <div className="think" data-open={open ? "true" : "false"}>
      <button type="button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>
        <Mosaic size={4} cell={2} running={false} label="思考过程" />
        <span className="think-label">思考过程</span>
        <small>{size}</small>
        {!open && clean ? <em>{clean.slice(0, 90)}</em> : null}
        <i className="think-caret" aria-hidden="true">{open ? "▴" : "▾"}</i>
      </button>
      {open && <p className="think-body">{text}</p>}
    </div>
  );
}

export function QuestionCard({
  question,
  onAnswer,
  closing = false,
}: {
  question: PendingQuestion;
  onAnswer: (answer: string) => void;
  /** 关闭动画进行中：卡片只淡出，不再接受点击 */
  closing?: boolean;
}) {
  const [custom, setCustom] = useState(false);
  const [value, setValue] = useState("");
  const submit = () => {
    const text = value.trim();
    if (!text) return;
    onAnswer(text);
  };
  return (
    <div className={`question-card${closing ? " is-closing" : ""}`} role="group" aria-label="待确认的选择">
      <div className="question-head">
        <span className="question-kicker">
          <i aria-hidden="true" />
          需要你定一下
        </span>
        <small className="question-timer">最多等 5 分钟</small>
      </div>
      <p className="question-text">{question.question}</p>
      {question.options.length > 0 && (
        <div className="question-options">
          {question.options.map((option, index) => (
            <button key={option} type="button" className="question-option" onClick={() => onAnswer(option)}>
              <b aria-hidden="true">{String.fromCharCode(65 + index)}</b>
              <span>{option}</span>
              <svg viewBox="0 0 16 16" aria-hidden="true">
                <path d="M6 3.5 10.5 8 6 12.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </button>
          ))}
        </div>
      )}
      {custom ? (
        <div className="question-input">
          <input
            autoFocus
            value={value}
            placeholder="写你的回答，回车发送"
            onChange={(event) => setValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") submit();
              if (event.key === "Escape") setCustom(false);
            }}
          />
          <button type="button" className="primary" onClick={submit} disabled={!value.trim()}>
            发送
          </button>
        </div>
      ) : (
        <div className="question-actions">
          <button type="button" className="ghost" onClick={() => setCustom(true)}>
            自己写
          </button>
          <button type="button" className="ghost" onClick={() => onAnswer("")}>
            先跳过
          </button>
        </div>
      )}
    </div>
  );
}

const QUICK_KIND_LABEL: Record<QuickIcon["kind"], string> = {
  new: "新对话",
  settings: "打开设置页",
  dock: "打开工作台页",
  url: "打开网址",
  file: "打开文件",
  folder: "打开文件夹",
  prompt: "填入提示词",
};

const SETTINGS_OPTIONS: [string, string][] = [
  ["general", "通用"],
  ["model", "模型接入"],
  ["generation", "生成与窗口"],
  ["skills", "技能"],
  ["usage", "用量"],
  ["workspace", "工作区"],
  ["about", "关于与状态"],
];

export function QuickIcons({
  icons,
  activeDock,
  onRun,
  onEdit,
}: {
  icons: QuickIcon[];
  activeDock: string | null;
  onRun: (icon: QuickIcon) => void;
  onEdit: () => void;
}) {
  return (
    <div className="quick-icons" role="toolbar" aria-label="快捷图标">
      {icons.map((icon) => (
        <button
          key={icon.id}
          type="button"
          className="quick-icon"
          title={`${icon.label} · ${
            icon.kind === "settings"
              ? `设置 · ${SETTINGS_OPTIONS.find(([value]) => value === icon.value)?.[1] ?? "通用"}`
              : QUICK_KIND_LABEL[icon.kind]
          }`}
          aria-label={icon.label}
          aria-pressed={icon.kind === "dock" && activeDock === icon.value}
          onClick={() => onRun(icon)}
        >
          <b>{icon.icon}</b>
          <span>{icon.label}</span>
        </button>
      ))}
      <button type="button" className="quick-icon quick-add" title="自定义快捷图标" aria-label="自定义快捷图标" onClick={onEdit}>
        <b>＋</b>
        <span>自定义</span>
      </button>
    </div>
  );
}

const MODE_LABEL: Record<Mode, string> = { ask: "询问", approve: "批准", auto: "自动" };
const DRIVE_LABEL: Record<Drive, string> = { once: "一次", task: "任务推进", create: "创造模式", plan: "只出方案", research: "深研究" };
const EFFORT_LABEL: Record<string, string> = { low: "低", medium: "中", high: "高" };

function presetChips(preset: ModePreset) {
  const chips: string[] = [];
  if (preset.drive && preset.drive !== "once") chips.push(DRIVE_LABEL[preset.drive]);
  if (preset.thinking === true) chips.push("思考开");
  if (preset.thinking === false) chips.push("思考关");
  if (preset.temperature != null) chips.push(`温度 ${preset.temperature}`);
  if (preset.maxTokens != null) chips.push(`输出 ${preset.maxTokens}`);
  if (preset.effort) chips.push(`力度 ${EFFORT_LABEL[preset.effort]}`);
  if (preset.model) chips.push(preset.model);
  return chips;
}

export function ModePane({
  presets,
  defaultId,
  onApply,
  onSave,
}: {
  presets: ModePreset[];
  defaultId: string;
  onApply: (preset: ModePreset) => void;
  onSave: (presets: ModePreset[], defaultId: string) => Promise<void>;
}) {
  const [editing, setEditing] = useState<ModePreset | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function startNew() {
    setError("");
    setEditing({
      id: "",
      name: "",
      mode: "approve",
      drive: "once",
      thinking: null,
      temperature: null,
      maxTokens: null,
      effort: null,
      model: "",
      note: "",
      custom: true,
    });
  }

  function patchDraft(patch: Partial<ModePreset>) {
    setEditing((current) => (current ? { ...current, ...patch } : current));
  }

  async function saveDraft() {
    if (!editing) return;
    if (!editing.name.trim()) {
      setError("给预设起个名字。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const id = editing.id || `custom-${Date.now().toString(36)}`;
      const next = editing.id
        ? presets.map((preset) => (preset.id === id ? { ...editing, id } : preset))
        : [...presets, { ...editing, id }];
      await onSave(next, defaultId);
      setEditing(null);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  async function makeDefault(preset: ModePreset) {
    setBusy(true);
    setError("");
    try {
      await onSave(presets, preset.id);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  async function removePreset(preset: ModePreset) {
    if (!preset.custom) {
      setError("内置预设不能删，可以复制成一个自定义预设再改。");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const next = presets.filter((item) => item.id !== preset.id);
      await onSave(next, defaultId === preset.id ? next[0]?.id ?? "" : defaultId);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="presets-pane">
      <p className="file-hint">
        预设保存的是「输入栏模式 + 生成参数」。点应用会立刻切换当前设置；「设为默认」决定以后新开场时先落在哪一档。
      </p>
      {error && <p className="banner">{error}</p>}
      <div className="preset-grid">
        {presets.map((preset) => (
          <article
            className="preset-card"
            data-default={preset.id === defaultId ? "true" : "false"}
            key={preset.id}
          >
            <header>
              <strong>{preset.name}</strong>
              <em>
                {MODE_LABEL[preset.mode]}
                {preset.drive && preset.drive !== "once" ? ` · ${DRIVE_LABEL[preset.drive]}` : ""}
              </em>
            </header>
            {preset.note && <p>{preset.note}</p>}
            {presetChips(preset).length > 0 && (
              <div className="preset-chips">
                {presetChips(preset).map((chip) => (
                  <span key={chip}>{chip}</span>
                ))}
              </div>
            )}
            <div className="preset-acts">
              <button type="button" className="primary" onClick={() => onApply(preset)}>
                应用
              </button>
              <button
                type="button"
                className="ghost"
                onClick={() => void makeDefault(preset)}
                disabled={busy || preset.id === defaultId}
              >
                {preset.id === defaultId ? "默认" : "设为默认"}
              </button>
              <button type="button" className="ghost" onClick={() => setEditing({ ...preset })}>
                编辑
              </button>
              {preset.custom && (
                <button type="button" className="ghost" onClick={() => void removePreset(preset)}>
                  删除
                </button>
              )}
            </div>
          </article>
        ))}
        <button type="button" className="preset-add" onClick={startNew}>
          <b>＋</b>
          <span>新建预设</span>
        </button>
      </div>

      {editing && (
        <div className="preset-editor">
          <div className="preset-editor-head">
            <strong>{editing.id ? "编辑预设" : "新建预设"}</strong>
            <button type="button" className="text-button" onClick={() => setEditing(null)}>
              收起
            </button>
          </div>
          <div className="preset-fields">
            <label className="field">
              <span>名称</span>
              <input
                value={editing.name}
                maxLength={20}
                placeholder="例如：夜间写码"
                onChange={(event) => patchDraft({ name: event.target.value })}
              />
            </label>
            <label className="field">
              <span>输入栏模式</span>
              <select value={editing.mode} onChange={(event) => patchDraft({ mode: event.target.value as Mode })}>
                <option value="ask">询问 · 只聊</option>
                <option value="approve">批准 · 写之前先问</option>
                <option value="auto">自动 · 直接动手</option>
              </select>
            </label>
            <label className="field">
              <span>工作模式</span>
              <select value={editing.drive ?? "once"} onChange={(event) => patchDraft({ drive: event.target.value as Drive })}>
                <option value="once">一次 · 说完就停</option>
                <option value="task">任务推进 · 没做完自己接着做</option>
                <option value="create">创造模式 · 自己定目标自己迭代</option>
                <option value="plan">只出方案 · 只读不改</option>
                <option value="research">深研究 · 检索后写带来源的报告</option>
              </select>
            </label>
            <label className="field">
              <span>思考链</span>
              <select
                value={editing.thinking === null ? "auto" : editing.thinking ? "on" : "off"}
                onChange={(event) =>
                  patchDraft({
                    thinking: event.target.value === "auto" ? null : event.target.value === "on",
                  })
                }
              >
                <option value="auto">跟随模型</option>
                <option value="on">打开</option>
                <option value="off">关闭</option>
              </select>
            </label>
            <label className="field">
              <span>温度</span>
              <input
                type="number"
                min={0}
                max={2}
                step={0.05}
                value={editing.temperature ?? ""}
                placeholder="留空跟随模型"
                onChange={(event) =>
                  patchDraft({ temperature: event.target.value === "" ? null : Number(event.target.value) })
                }
              />
            </label>
            <label className="field">
              <span>最大输出</span>
              <input
                type="number"
                min={256}
                max={384000}
                step={256}
                value={editing.maxTokens ?? ""}
                placeholder="留空跟随模型"
                onChange={(event) =>
                  patchDraft({ maxTokens: event.target.value === "" ? null : Math.round(Number(event.target.value)) })
                }
              />
            </label>
            <label className="field">
              <span>推理力度</span>
              <select
                value={editing.effort ?? ""}
                onChange={(event) =>
                  patchDraft({ effort: (event.target.value || null) as ModePreset["effort"] })
                }
              >
                <option value="">跟随模型</option>
                <option value="low">低</option>
                <option value="medium">中</option>
                <option value="high">高</option>
              </select>
            </label>
            <label className="field preset-wide">
              <span>固定模型（可选）</span>
              <input
                value={editing.model}
                placeholder="留空就用上面的模型接入"
                onChange={(event) => patchDraft({ model: event.target.value })}
              />
            </label>
            <label className="field preset-wide">
              <span>说明</span>
              <textarea
                rows={2}
                value={editing.note}
                maxLength={200}
                placeholder="这个预设适合什么场景"
                onChange={(event) => patchDraft({ note: event.target.value })}
              />
            </label>
          </div>
          <div className="preset-editor-foot">
            <button type="button" className="ghost" onClick={() => setEditing(null)}>
              取消
            </button>
            <button type="button" className="primary" onClick={() => void saveDraft()} disabled={busy}>
              {busy ? "保存中" : "保存预设"}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

const SKILL_GROUPS: { title: string; ids: string[] }[] = [
  { title: "文件与命令", ids: ["list_dir", "read_file", "search_text", "write_file", "replace_text", "run_command"] },
  { title: "查找与联网", ids: ["glob", "grep", "web_fetch", "web_search"] },
  { title: "上下文", ids: ["compress", "decompress", "search_context", "acp_status"] },
  { title: "任务与协作", ids: ["todo_write", "ask_user_question", "subagent", "get_goal", "update_goal"] },
];

export function SkillsManager({ config, onChange }: { config: Config; onChange: (config: Config) => void }) {
  const [query, setQuery] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const known = new Set(SKILL_GROUPS.flatMap((group) => group.ids));
  const extras = config.catalog.filter((skill) => !known.has(skill.id));
  const groups = [
    ...SKILL_GROUPS.map((group) => ({
      title: group.title,
      skills: group.ids
        .map((id) => config.catalog.find((skill) => skill.id === id))
        .filter((skill): skill is Config["catalog"][number] => Boolean(skill)),
    })),
    { title: "插件、MCP 与其它", skills: extras },
  ].filter((group) => group.skills.length);
  const keyword = query.trim().toLowerCase();
  const enabled = config.catalog.filter((skill) => config.skills[skill.id] !== false).length;

  async function toggle(id: string) {
    const next = config.skills[id] === false;
    onChange({ ...config, skills: { ...config.skills, [id]: next } });
    setError("");
    try {
      onChange(await saveConfig({ skills: { [id]: next } }));
    } catch (caught) {
      onChange(config);
      setError(caught instanceof Error ? caught.message : "保存失败");
    }
  }

  async function setAll(value: boolean) {
    setBusy(true);
    setError("");
    try {
      const skills: Record<string, boolean> = {};
      for (const skill of config.catalog) skills[skill.id] = value;
      onChange(await saveConfig({ skills }));
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "保存失败");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="skills-manager">
      <div className="skills-head">
        <div>
          <strong>{enabled}</strong> / {config.catalog.length} 个技能开启
          <small>关掉的不会出现在模型工具里</small>
        </div>
        <div className="skills-head-acts">
          <button type="button" className="ghost" onClick={() => void setAll(true)} disabled={busy}>
            全部开启
          </button>
          <button type="button" className="ghost" onClick={() => void setAll(false)} disabled={busy}>
            全部关闭
          </button>
        </div>
      </div>
      <input
        className="skills-search"
        value={query}
        placeholder="搜索技能名称或说明"
        onChange={(event) => setQuery(event.target.value)}
      />
      {error && <p className="banner">{error}</p>}
      {groups.map((group) => {
        const skills = group.skills.filter((skill) =>
          !keyword ? true : `${skill.name} ${skill.id} ${skill.description}`.toLowerCase().includes(keyword),
        );
        if (!skills.length) return null;
        return (
          <section className="skill-group" key={group.title}>
            <header>
              <span>{group.title}</span>
              <small>{skills.length}</small>
            </header>
            {skills.map((skill) => (
              <div className="skill-row" key={skill.id} data-off={config.skills[skill.id] === false}>
                <div>
                  <strong>
                    {skill.name}
                    {skill.plugin === "mcp" ? <em className="skill-plugin">MCP</em> : skill.plugin ? <em className="skill-plugin">插件</em> : null}
                    <em>{skill.risk === "write" ? "会改动" : "只读"}</em>
                  </strong>
                  <p>{skill.description}</p>
                  {skill.id !== skill.name && <small className="skill-id">{skill.id}</small>}
                </div>
                <button
                  className="switch"
                  type="button"
                  aria-pressed={config.skills[skill.id] !== false}
                  aria-label={skill.name}
                  onClick={() => void toggle(skill.id)}
                >
                  <i />
                </button>
              </div>
            ))}
          </section>
        );
      })}
    </div>
  );
}

export function PluginsPane({ onReloadConfig }: { onReloadConfig: () => void }) {
  const [data, setData] = useState<PluginList | null>(null);
  const [source, setSource] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [armed, setArmed] = useState("");

  async function refresh() {
    try {
      setData(await listPlugins());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "读不到插件列表");
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function run(key: string, action: () => Promise<PluginList>) {
    setBusy(key);
    setError("");
    try {
      setData(await action());
      onReloadConfig();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "操作失败");
    } finally {
      setBusy("");
    }
  }

  const plugins = data?.plugins ?? [];

  return (
    <div className="plugins-pane">
      <p className="file-hint">
        插件是本地一段 ESM 代码，加载后会把自己的工具接进模型。只安装你信任的目录；卸载不会删除别处的源目录。
      </p>
      <div className="plugins-head">
        <div>
          <strong>{plugins.filter((plugin) => plugin.enabled).length}</strong> / {plugins.length} 个插件启用
          {data?.root && <small>{data.root}</small>}
        </div>
        <div className="plugins-head-acts">
          <button type="button" className="ghost" onClick={() => void refresh()} disabled={busy === "refresh"}>
            刷新
          </button>
          {data?.root && (
            <button type="button" className="ghost" onClick={() => void openExternal({ path: data.root })}>
              打开目录
            </button>
          )}
        </div>
      </div>
      <div className="plugins-install">
        <input
          value={source}
          placeholder="插件源目录，例如 D:\\my-plugins\\hello"
          onChange={(event) => setSource(event.target.value)}
        />
        <button
          type="button"
          className="primary"
          disabled={busy === "install" || !source.trim()}
          onClick={() =>
            void run("install", async () => {
              const next = await installPlugin(source.trim());
              setSource("");
              return next;
            })
          }
        >
          {busy === "install" ? "安装中" : "安装插件"}
        </button>
      </div>
      {error && <p className="banner">{error}</p>}
      {!plugins.length && <p className="dock-empty">暂无插件。</p>}
      {plugins.map((plugin) => (
        <article className="plugin-card" data-enabled={plugin.enabled} key={plugin.id}>
          <div className="plugin-copy">
            <strong>
              {plugin.name}
              <em>v{plugin.version}</em>
              {plugin.error && <em className="plugin-error">加载失败</em>}
            </strong>
            <p>{plugin.description || "没有写说明。"}</p>
            {plugin.error && <p className="plugin-error">{plugin.error}</p>}
            <small>
              {plugin.id} · {plugin.tools.length} 个工具
              {plugin.tools.length ? `（${plugin.tools.map((tool) => tool.name).join("、")}）` : ""}
            </small>
          </div>
          <div className="plugin-acts">
            <button
              className="switch"
              type="button"
              aria-pressed={plugin.enabled}
              aria-label={plugin.name}
              disabled={Boolean(plugin.error) || busy === plugin.id}
              onClick={() =>
                void run(plugin.id, () => togglePlugin(plugin.id, !plugin.enabled))
              }
            >
              <i />
            </button>
            <button
              type="button"
              className="ghost"
              data-armed={armed === plugin.id ? "true" : "false"}
              onClick={() => {
                if (armed !== plugin.id) {
                  setArmed(plugin.id);
                  window.setTimeout(() => setArmed((current) => (current === plugin.id ? "" : current)), 2600);
                  return;
                }
                setArmed("");
                void run(plugin.id, () => removePlugin(plugin.id));
              }}
            >
              {armed === plugin.id ? "确认删除" : "删除"}
            </button>
          </div>
        </article>
      ))}
    </div>
  );
}

export function McpPane({ onReloadConfig }: { onReloadConfig: () => void }) {
  const [data, setData] = useState<McpList | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [armed, setArmed] = useState("");
  const [name, setName] = useState("");
  const [command, setCommand] = useState("");
  const [args, setArgs] = useState("");
  const [env, setEnv] = useState("");

  async function refresh() {
    try {
      setData(await listMcp());
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "读不到 MCP 列表");
    }
  }

  useEffect(() => {
    void refresh();
  }, []);

  async function run(key: string, action: () => Promise<McpList>) {
    setBusy(key);
    setError("");
    try {
      setData(await action());
      onReloadConfig();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "操作失败");
    } finally {
      setBusy("");
    }
  }

  const servers = data?.servers ?? [];
  const ready = servers.filter((server) => server.status === "ready").length;

  return (
    <div className="plugins-pane">
      <p className="file-hint">只添加你信任的服务器。启用会在本机启动这条命令，环境变量只有它自己能看到，界面上不再回显。</p>
      <div className="plugins-head">
        <div>
          <strong>{ready}</strong> / {servers.length} 个已连上
          {data?.path && <small>{data.path}</small>}
        </div>
        <div className="plugins-head-acts">
          <button type="button" className="ghost" onClick={() => void refresh()} disabled={busy === "refresh"}>
            刷新
          </button>
        </div>
      </div>
      <div className="mcp-form">
        <input value={name} placeholder="名称，例如 GitHub" onChange={(event) => setName(event.target.value)} />
        <input value={command} placeholder="命令，例如 npx 或 node" onChange={(event) => setCommand(event.target.value)} />
        <textarea value={args} placeholder={"参数，每行一个\n-y\n@modelcontextprotocol/server-github"} onChange={(event) => setArgs(event.target.value)} />
        <textarea value={env} placeholder={"环境变量，每行 KEY=VALUE\nGITHUB_PERSONAL_ACCESS_TOKEN="} onChange={(event) => setEnv(event.target.value)} />
        <button
          type="button"
          className="primary"
          disabled={busy === "add" || !command.trim()}
          onClick={() =>
            void run("add", async () => {
              const next = await addMcp({ name: name.trim() || command.trim(), command: command.trim(), args, env });
              setName("");
              setCommand("");
              setArgs("");
              setEnv("");
              return next;
            })
          }
        >
          {busy === "add" ? "添加中" : "添加"}
        </button>
      </div>
      {error && <p className="banner">{error}</p>}
      {!servers.length && <p className="dock-empty">还没有 MCP 服务器。添加后先不启动，确认命令再打开。</p>}
      {servers.map((server) => (
        <article className="plugin-card" data-enabled={server.enabled} key={server.id}>
          <div className="plugin-copy">
            <strong>
              {server.name}
              <em>{server.status === "ready" ? "已连接" : server.status === "error" ? "连不上" : server.status === "connecting" ? "连接中" : "未启用"}</em>
            </strong>
            <p>
              {server.command} {server.args.join(" ")}
            </p>
            {server.error && <p className="plugin-error">{server.error}</p>}
            <small>
              {server.id}
              {server.envKeys.length ? ` · 环境变量 ${server.envKeys.join("、")}` : ""}
              {server.tools.length ? ` · ${server.tools.map((tool) => tool.name).join("、")}` : " · 还没有工具"}
            </small>
          </div>
          <div className="plugin-acts">
            {server.enabled && (
              <button
                type="button"
                className="ghost"
                disabled={busy === server.id}
                onClick={() => void run(server.id, () => reloadMcp(server.id))}
              >
                重连
              </button>
            )}
            <button
              className="switch"
              type="button"
              aria-pressed={server.enabled}
              aria-label={server.name}
              disabled={busy === server.id}
              onClick={() => void run(server.id, () => updateMcp(server.id, { enabled: !server.enabled }))}
            >
              <i />
            </button>
            <button
              type="button"
              className="ghost"
              data-armed={armed === server.id ? "true" : "false"}
              onClick={() => {
                if (armed !== server.id) {
                  setArmed(server.id);
                  window.setTimeout(() => setArmed((current) => (current === server.id ? "" : current)), 2600);
                  return;
                }
                setArmed("");
                void run(server.id, () => removeMcp(server.id));
              }}
            >
              {armed === server.id ? "确认删除" : "删除"}
            </button>
          </div>
        </article>
      ))}
    </div>
  );
}
