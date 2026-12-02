import { Fragment, useEffect, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { listModels, napcatAction, napcatStatus, saveConfig, testModel, testQq } from "./api";
import { McpPane, ModePane, PluginsPane, SkillsManager, UsagePane } from "./panels";
import { recentWorkspaces, shortPath } from "./workspace";
import type { Config, Effort, ModePreset, ModelProfile, NapcatStatus, ProviderConfig, SettingsSection, UsageSummary } from "./types";

type UpdateState = {
  state: "dev" | "idle" | "checking" | "available" | "downloading" | "ready" | "latest" | "error";
  version: string;
  available: { version?: string; date?: string; notes?: string } | null;
  percent: number;
  error: string;
};

type UpdatesBridge = {
  state: () => Promise<UpdateState>;
  check: () => Promise<UpdateState>;
  install: () => Promise<boolean>;
  onState: (callback: (state: UpdateState) => void) => void;
};

function updatesBridge() {
  return (globalThis as { updates?: UpdatesBridge }).updates;
}

function previewRevision() {
  const rev = Number(__PREVIEW_REV__);
  return Number.isFinite(rev) && rev > 0 ? Math.floor(rev) : 0;
}

function releaseLine(update: UpdateState | null, hasBridge: boolean) {
  if (!hasBridge) return "网页版没有更新检查；安装版会从 GitHub Release 拉新版本，下载完点一下重启就换新。";
  if (!update) return "正在读取版本…";
  if (update.state === "checking") return "正在问 GitHub 有没有新版本…";
  if (update.state === "available") return `发现 ${update.available?.version ?? "新版本"}，开始下载…`;
  if (update.state === "downloading") return `正在下载 ${update.percent}%…`;
  if (update.state === "ready") return `新版 ${update.available?.version ?? ""} 已经下载好，重启一下就能装上。`;
  if (update.state === "latest") return `当前 ${update.version}，已经是最新版本。`;
  if (update.state === "error") return `更新没走通：${update.error || "未知错误"}`;
  return update.version ? `当前 ${update.version}。` : "当前是正式版。";
}

// 版本与更新：主进程负责检查/下载/安装，这里只显示状态和一个按钮。
export function UpdateBanner() {
  const [update, setUpdate] = useState<UpdateState | null>(null);
  const bridge = updatesBridge();
  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    void bridge.state().then((next) => {
      if (alive) setUpdate(next);
    }).catch(() => {});
    bridge.onState((next) => {
      if (alive) setUpdate(next);
    });
    return () => {
      alive = false;
    };
  }, [bridge]);
  if (!bridge || !update) return null;
  const visible = update.state === "available" || update.state === "downloading" || update.state === "ready" || update.state === "error";
  if (!visible) return null;
  const label =
    update.state === "ready"
      ? `新版 ${update.available?.version ?? ""} 已下载，可以装上`
      : update.state === "downloading"
        ? `正在下载新版 ${update.percent}%`
        : update.state === "error"
          ? `更新没走通：${update.error || "未知错误"}`
          : `有新版本 ${update.available?.version ?? ""}`;
  return (
    <div className="update-banner" role="status">
      <p>{label}</p>
      {update.state === "downloading" && (
        <div className="update-bar" aria-hidden="true">
          <i style={{ width: `${Math.max(2, update.percent)}%` }} />
        </div>
      )}
      {update.state === "ready" ? (
        <button className="primary" type="button" onClick={() => void bridge.install()}>
          重启并安装
        </button>
      ) : (
        <button
          className="primary"
          type="button"
          disabled={update.state === "downloading"}
          onClick={() => void bridge.check()}
        >
          {update.state === "downloading" ? "下载中" : update.state === "error" ? "重试" : "一键更新"}
        </button>
      )}
    </div>
  );
}

function UpdatesRow() {
  const [update, setUpdate] = useState<UpdateState | null>(null);
  const [busy, setBusy] = useState(false);
  const [asked, setAsked] = useState(false);
  const bridge = updatesBridge();

  useEffect(() => {
    if (!bridge) return;
    let alive = true;
    void bridge
      .state()
      .then((next) => {
        if (alive) setUpdate(next);
      })
      .catch(() => {});
    bridge.onState((next) => {
      if (alive) setUpdate(next);
    });
    return () => {
      alive = false;
    };
  }, [bridge]);

  const check = async () => {
    if (!bridge) return;
    setBusy(true);
    setAsked(true);
    try {
      setUpdate(await bridge.check());
    } finally {
      setBusy(false);
    }
  };

  const install = async () => {
    if (!bridge) return;
    await bridge.install();
  };

  const ready = update?.state === "ready";
  const working = busy || update?.state === "checking" || update?.state === "downloading";
  const preview = update?.state === "dev";
  const revision = previewRevision();
  return (
    <div className="row">
      <div>
        <strong>
          版本与更新
          {preview && <em className="preview-mark">预览版</em>}
        </strong>
        {preview ? (
          <p>0.0.{revision}</p>
        ) : (
          <p>{releaseLine(update, Boolean(bridge))}</p>
        )}
        {preview && <p className="update-note">本地第 {revision} 次修改，不连更新源。</p>}
        {update?.state === "downloading" && (
          <div className="update-bar" aria-hidden="true">
            <i style={{ width: `${Math.max(2, update.percent)}%` }} />
          </div>
        )}
        {update?.available?.notes && (update.state === "ready" || (update.state === "available" && asked)) && (
          <p className="update-note">{update.available.notes.split("\n").slice(0, 6).join(" ")}</p>
        )}
      </div>
      <div className="choices">
        {ready ? (
          <button className="primary" type="button" onClick={() => void install()}>
            重启并安装
          </button>
        ) : (
          <button className="primary" type="button" disabled={working} onClick={() => void check()}>
            {working ? "正在更新…" : update?.state === "available" ? "一键更新" : "检查更新"}
          </button>
        )}
      </div>
    </div>
  );
}

const presets = [
  { id: "deepseek", label: "DeepSeek", baseUrl: "https://api.deepseek.com", model: "deepseek-flash", thinking: true },
  { id: "openai", label: "GPT", baseUrl: "https://api.openai.com/v1", model: "gpt-4.1", thinking: false },
  { id: "anthropic", label: "Claude", baseUrl: "https://api.anthropic.com", model: "claude-sonnet-4-6", thinking: true },
  { id: "opencode", label: "OpenCode Go", baseUrl: "https://opencode.ai/inference/go/openai/v1", model: "glm-5.3", thinking: false },
  { id: "compatible", label: "其他兼容", baseUrl: "", model: "", thinking: false },
] as const;

const sections: { id: SettingsSection; title: string; hint: string; group: string; glyph: string }[] = [
  { id: "general", title: "通用", hint: "外观与本地数据", group: "常用", glyph: "◐" },
  { id: "model", title: "模型接入", hint: "地址、模型名、密钥", group: "常用", glyph: "⌘" },
  { id: "generation", title: "生成与窗口", hint: "温度、输出、思考", group: "常用", glyph: "✳" },
  { id: "tuning", title: "按模型调优", hint: "每个模型一套参数", group: "常用", glyph: "◧" },
  { id: "presets", title: "模式预设", hint: "询问/批准/自动 + 参数", group: "常用", glyph: "◈" },
  { id: "skills", title: "技能", hint: "模型能用的工具", group: "能力", glyph: "✦" },
  { id: "verify", title: "验收", hint: "写入之后的类型检查", group: "能力", glyph: "✓" },
  { id: "edits", title: "编辑回退", hint: "改完留不留备份", group: "数据", glyph: "↺" },
  { id: "plugins", title: "插件", hint: "本地插件与工具", group: "能力", glyph: "⧉" },
  { id: "mcp", title: "MCP", hint: "接现成的 MCP 服务器", group: "能力", glyph: "⌁" },
  { id: "qq", title: "QQ 通知", hint: "NapCat 推送与拍板", group: "能力", glyph: "＠" },
  { id: "usage", title: "用量", hint: "Token 统计与热力图", group: "数据", glyph: "▦" },
  { id: "workspace", title: "工作区", hint: "能看和改的文件夹", group: "数据", glyph: "▤" },
  { id: "about", title: "关于与状态", hint: "当前生效的参数", group: "关于", glyph: "ⓘ" },
];

function familyOf(baseUrl: string) {
  try {
    const host = new URL(baseUrl).hostname.toLowerCase();
    if (host.endsWith("deepseek.com")) return "deepseek";
    if (host.endsWith("openai.com")) return "openai";
    if (host.endsWith("anthropic.com")) return "anthropic";
    if (host.endsWith("opencode.ai")) return "opencode";
  } catch {
    return "compatible";
  }
  return "compatible";
}

function familyLabel(baseUrl: string) {
  const family = familyOf(baseUrl);
  return presets.find((item) => item.id === family)?.label ?? "兼容接口";
}

function familyNote(family: ReturnType<typeof familyOf>, model: string) {
  if (family === "deepseek") {
    const legacy = model === "deepseek-chat" || model === "deepseek-reasoner" ? "这个旧名字会改成 deepseek-flash 再发出。" : "";
    return `思考开着时，带工具的请求必须把思考全文带回，否则接口会直接拒绝。窗口按 100 万估算。占比是本地字数，不是接口返回的 usage。${legacy}`;
  }
  if (family === "openai") {
    return "GPT 不把思考过程回传到对话接口，所以不会出现「正在想」。推理档位（思考深度）只对推理模型生效，例如 o 系列、gpt-5；gpt-4.1 这类普通对话模型选了也不会改变请求。";
  }
  if (family === "anthropic") {
    return "Claude 走另一套消息接口。思考是单独的一块，签名留在本机，下一轮工具调用要原样带回。4.6 及以后按 100 万估算，更早的按 20 万。";
  }
  if (family === "opencode") {
    return "OpenCode 的网关，走 OpenAI 兼容接口，地址要以 /openai/v1 结尾。每次请求会自动带上会话号，方便它复用缓存。";
  }
  return "这个地址按 OpenAI 兼容接口发送。只有流里真的带了思考字段，才会显示「正在想」。";
}

export function Settings({
  config,
  onChange,
  onPickWorkspace,
  onClose,
  section,
  onSection,
  theme,
  onTheme,
  uiScale,
  onUiScale,
  usage,
  onRefreshUsage,
  onApplyPreset,
  onSavePresets,
  onPluginsChanged,
}: {
  config: Config;
  onChange: (config: Config) => void;
  onPickWorkspace: () => void;
  onClose: () => void;
  section: SettingsSection;
  onSection: (section: SettingsSection) => void;
  theme: "light" | "runlite";
  onTheme: (theme: "light" | "runlite") => void;
  uiScale: number;
  onUiScale: (scale: number) => void;
  usage: UsageSummary | null;
  onRefreshUsage: () => void;
  onApplyPreset: (preset: ModePreset) => void;
  onSavePresets: (presets: ModePreset[], defaultId: string) => Promise<void>;
  onPluginsChanged: () => void;
}) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingNew, setEditingNew] = useState(false);
  const [editName, setEditName] = useState("");
  const [editBaseUrl, setEditBaseUrl] = useState("");
  const [editModel, setEditModel] = useState("");
  const [editChoices, setEditChoices] = useState<string[]>([]);
  const [editKey, setEditKey] = useState("");
  const [editModels, setEditModels] = useState<string[]>([]);
  const [thinking, setThinking] = useState(config.thinking);
  const [engine, setEngine] = useState<"bili" | "local">(config.engine ?? "local");
  const [fileOpen, setFileOpen] = useState<"builtin" | "system" | "ask">(config.fileOpen ?? "builtin");
  const [verifyMode, setVerifyMode] = useState<"off" | "auto" | "command">(config.verify?.mode ?? "auto");
  const [verifyCommand, setVerifyCommand] = useState(config.verify?.command ?? "");
  const [verifyNote, setVerifyNote] = useState("");
  const [contextLimit, setContextLimit] = useState(config.contextCustom ? String(config.contextLimit) : "");
  const [temperature, setTemperature] = useState(config.temperature == null ? "" : String(config.temperature));
  const [maxTokens, setMaxTokens] = useState(config.maxTokens == null ? "" : String(config.maxTokens));
  const [effort, setEffort] = useState<Effort | "">(config.effort ?? "");
  const [profileModel, setProfileModel] = useState(config.model);
  const [pThinking, setPThinking] = useState<"" | "on" | "off">("");
  const [pEffort, setPEffort] = useState<Effort | "">("");
  const [pTemp, setPTemp] = useState("");
  const [pMax, setPMax] = useState("");
  const [pWindow, setPWindow] = useState("");
  const [pMemo, setPMemo] = useState("");
  const [pPrompt, setPPrompt] = useState("");
  const [pState, setPState] = useState("");
  const [pError, setPError] = useState("");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [testing, setTesting] = useState(false);
  const [pulling, setPulling] = useState(false);
  const [query, setQuery] = useState("");
  const body = useRef<HTMLDivElement>(null);
  const navRef = useRef<HTMLElement>(null);
  const glidePlaced = useRef(false);
  const [glide, setGlide] = useState({ top: 0, height: 0, on: false, move: false });
  const recent = recentWorkspaces();
  const activeProvider = config.activeProvider;
  const activeProviderInfo = activeProvider ? config.providers?.[activeProvider] : undefined;
  const family = familyOf(activeProviderInfo?.baseUrl ?? "");

  useEffect(() => {
    setThinking(config.thinking);
    setContextLimit(config.contextCustom ? String(config.contextLimit) : "");
    setTemperature(config.temperature == null ? "" : String(config.temperature));
    setMaxTokens(config.maxTokens == null ? "" : String(config.maxTokens));
    setEffort(config.effort ?? "");
    setEditingId(null);
    setEditingNew(false);
    setEditModels([]);
  }, [config]);

  useEffect(() => {
    loadProfile(profileModel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileModel, config.modelProfiles]);

  useLayoutEffect(() => {
    const nav = navRef.current;
    const current = nav?.querySelector<HTMLElement>(".subnav-page[aria-current='true']");
    if (!nav || !current) {
      setGlide((prev) => ({ ...prev, on: false }));
      return;
    }
    const move = glidePlaced.current;
    glidePlaced.current = true;
    setGlide({ top: current.offsetTop, height: current.offsetHeight, on: true, move });
  }, [section, query]);

  function loadProfile(modelId: string) {
    const saved = config.modelProfiles?.[modelId];
    setPThinking(saved?.thinking === true ? "on" : saved?.thinking === false ? "off" : "");
    setPEffort((saved?.effort as Effort | null | undefined) ?? "");
    setPTemp(saved?.temperature == null ? "" : String(saved.temperature));
    setPMax(saved?.maxTokens == null ? "" : String(saved.maxTokens));
    setPWindow(saved?.contextLimit == null ? "" : String(saved.contextLimit));
    setPMemo(saved?.note ?? "");
    setPPrompt(saved?.prompt ?? "");
    setPState("");
    setPError("");
  }

  async function saveProfile() {
    setPError("");
    setPState("");
    const draft: ModelProfile = {};
    if (pThinking) draft.thinking = pThinking === "on";
    if (pEffort) draft.effort = pEffort;
    if (pTemp.trim()) draft.temperature = Number(pTemp);
    if (pMax.trim()) draft.maxTokens = Math.round(Number(pMax));
    if (pWindow.trim()) draft.contextLimit = Number(pWindow);
    if (pMemo.trim()) draft.note = pMemo.trim();
    if (pPrompt.trim()) draft.prompt = pPrompt.trim();
    try {
      const next = await saveConfig({ modelProfiles: { ...(config.modelProfiles ?? {}), [profileModel]: draft } });
      onChange(next);
      setPState("已保存在本机。切到这个模型时自动生效，界面和请求都按它走。");
    } catch (caught) {
      setPError(caught instanceof Error ? caught.message : "没有保存上");
    }
  }

  async function clearProfile() {
    setPError("");
    setPState("");
    const rest = { ...(config.modelProfiles ?? {}) };
    delete rest[profileModel];
    try {
      const next = await saveConfig({ modelProfiles: rest });
      onChange(next);
      setPState("这个模型的档位已清掉，之后跟随全局设置。");
    } catch (caught) {
      setPError(caught instanceof Error ? caught.message : "没有清掉");
    }
  }

  useEffect(() => {
    body.current?.scrollTo({ top: 0 });
  }, [section]);
  useEffect(() => {
    if (section === "usage") onRefreshUsage();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [section]);

  function payload() {
    return {
      thinking,
      contextLimit: contextLimit.trim() ? Number(contextLimit) : null,
      temperature: temperature.trim() ? Number(temperature) : null,
      maxTokens: maxTokens.trim() ? Number(maxTokens) : null,
      effort: effort || null,
      engine,
    };
  }

  async function save(event?: FormEvent) {
    event?.preventDefault();
    setError("");
    setNote("");
    try {
      const next = await saveConfig(payload());
      onChange(next);
      setThinking(next.thinking);
      setEngine(next.engine ?? "local");
      setContextLimit(next.contextCustom ? String(next.contextLimit) : "");
      setNote("已写到本机。");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "保存失败");
    }
  }

  async function saveVerify(mode: "off" | "auto" | "command", command = verifyCommand) {
    setVerifyNote("");
    const trimmed = command.trim();
    if (mode === "command" && !trimmed) {
      setVerifyMode("command");
      setVerifyNote("");
      return;
    }
    try {
      const next = await saveConfig({ verify: { mode, command: trimmed } });
      onChange(next);
      setVerifyMode(next.verify?.mode ?? mode);
      setVerifyCommand(next.verify?.command ?? trimmed);
    } catch (caught) {
      setVerifyNote(caught instanceof Error ? caught.message : "没有记住");
    }
  }

  async function toggleReview() {
    setError("");
    setNote("");
    try {
      const next = await saveConfig({ edits: { review: !(config.edits?.review === true) } });
      onChange(next);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "没有记住");
    }
  }

  async function chooseFileOpen(mode: "builtin" | "system" | "ask") {
    setError("");
    setNote("");
    try {
      const next = await saveConfig({ fileOpen: mode });
      onChange(next);
      setFileOpen(next.fileOpen ?? "builtin");
      setNote("文件打开方式已保存。");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "保存失败");
    }
  }

  function providerHasKey(id: string) {
    return Boolean(config.providers?.[id]?.hasKey);
  }
  function openProvider(provider: ProviderConfig | null) {
    setError("");
    setNote("");
    setEditModels([]);
    setEditKey("");
    if (!provider) {
      setEditingNew(true);
      setEditingId(`custom-${Date.now().toString(36)}`);
      setEditName("新供应商");
      setEditBaseUrl("https://");
      setEditModel("");
      setEditChoices([]);
      return;
    }
    setEditingNew(false);
    setEditingId(provider.id);
    setEditName(provider.name || provider.id);
    setEditBaseUrl(provider.baseUrl);
    setEditModel(provider.model);
    setEditChoices(provider.choices ?? []);
  }

  async function submitProvider(event?: FormEvent) {
    event?.preventDefault();
    if (!editingId) return;
    setError("");
    setNote("");
    try {
      const draft = {
        id: editingId,
        name: editName.trim() || editingId,
        baseUrl: editBaseUrl.trim(),
        model: editModel.trim(),
        choices: editChoices,
        ...(editKey ? { apiKey: editKey } : {}),
      };
      const next = await saveConfig({ providers: { ...(config.providers ?? {}), [editingId]: draft } });
      onChange(next);
      setEditKey("");
      setEditingNew(false);
      setNote("已写到本机。");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "保存失败");
    }
  }

  async function switchProvider(id: string) {
    setError("");
    setNote("");
    try {
      onChange(await saveConfig({ activeProvider: id }));
      setNote("已切换，请求立即按新供应商发出。");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "切换失败");
    }
  }

  async function deleteProvider(id: string) {
    setError("");
    setNote("");
    try {
      const rest = { ...(config.providers ?? {}) };
      delete rest[id];
      onChange(await saveConfig({ providers: rest }));
      if (editingId === id) {
        setEditingId(null);
        setEditingNew(false);
      }
      setNote("已删除。");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "删除失败");
    }
  }

  async function clearProviderKey(id: string) {
    setError("");
    try {
      onChange(await saveConfig({ providers: { ...(config.providers ?? {}), [id]: { apiKey: "" } } }));
      setNote("密钥已清除。");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "清除失败");
    }
  }

  async function pull() {
    setError("");
    setNote("");
    setPulling(true);
    try {
      const result = await listModels({ ...(editingId ? { providerId: editingId } : {}), baseUrl: editBaseUrl.trim(), ...(editKey ? { apiKey: editKey } : {}) });
      setEditModels(result.models);
      if (!result.models.length) setNote("这个接口没有返回模型清单。");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "拉取失败");
    } finally {
      setPulling(false);
    }
  }

  async function probe(draft?: { providerId: string; baseUrl?: string; model?: string; apiKey?: string }) {
    setError("");
    setNote("");
    setTesting(true);
    try {
      const result = await testModel(draft ?? { providerId: config.activeProvider });
      const via = result.legacy ? `，由 ${result.legacy} 改送到 ${result.wireModel}` : "";
      setNote(`通了，${result.latencyMs} ms${via}。窗口按 ${result.contextLimit} 估算。${result.sample ? `对方回了「${result.sample}」。` : ""}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "探测失败");
    } finally {
      setTesting(false);
    }
  }

  const keyword = query.trim().toLowerCase();
  const visible = keyword ? sections.filter((item) => `${item.title}${item.hint}${item.group}`.toLowerCase().includes(keyword)) : sections;

  return (
    <section className="subpage settings-page">
      <header className="settings-head">
        <div>
          <h1>设置</h1>
          <p>界面只负责绘制。模型请求、文件和命令都在旁边的运行时里，密钥不会回到页面上。</p>
        </div>
        <button className="ghost" type="button" onClick={onClose}>
          返回
        </button>
      </header>

      <div className="settings-split">
        <nav className="subnav" aria-label="设置分区" ref={navRef}>
          <span
            className="subnav-glider"
            data-on={glide.on ? "true" : "false"}
            data-move={glide.move ? "true" : "false"}
            style={{ top: glide.top, height: glide.height }}
            aria-hidden="true"
          />
          <input
            className="settings-search"
            value={query}
            placeholder="搜索设置"
            aria-label="搜索设置"
            onChange={(event) => setQuery(event.target.value)}
          />
          {visible.map((item, index) => (
            <Fragment key={item.id}>
              {(index === 0 || visible[index - 1].group !== item.group) && <span className="subnav-group">{item.group}</span>}
              <button
                type="button"
                className="subnav-page"
                aria-current={section === item.id ? "true" : undefined}
                onClick={() => onSection(item.id)}
              >
                <i aria-hidden>{item.glyph}</i>
                <span>
                  <strong>{item.title}</strong>
                  <small>{item.hint}</small>
                </span>
              </button>
            </Fragment>
          ))}
          {visible.length === 0 && <p className="subnav-empty">没有匹配的设置。</p>}
        </nav>

        <div className="settings-body" ref={body}>
          <div className="settings-savebar">
            <span>改动只写在这台电脑上。</span>
            <div>
              <button className="ghost" type="button" disabled={testing} onClick={() => void probe()}>
                {testing ? "探测中" : "探测"}
              </button>
              {activeProviderInfo?.hasKey && (
                <button className="ghost" type="button" onClick={() => void clearProviderKey(config.activeProvider)}>
                  清除密钥
                </button>
              )}
              <button className="primary" type="button" onClick={() => void save()}>
                保存改动
              </button>
            </div>
          </div>
          {error && <p className="banner">{error}</p>}
          {note && <p className="note">{note}</p>}

          {section === "general" && (
            <section className="panel-section">
              <h2>通用</h2>
              <p>这些只影响这台电脑上的窗口，不改动模型和对话。</p>
              <div className="panel">
                <div className="row">
                  <div>
                    <strong>外观</strong>
                    <p>深色是 Runlite，浅色更接近纸面。切换立即生效，下次打开还记着。</p>
                  </div>
                  <div className="choices" role="group" aria-label="外观">
                    <button type="button" aria-pressed={theme === "runlite"} onClick={() => onTheme("runlite")}>
                      深色
                    </button>
                    <button type="button" aria-pressed={theme === "light"} onClick={() => onTheme("light")}>
                      浅色
                    </button>
                  </div>
                </div>
                <div className="row">
                  <div>
                    <strong>界面字号</strong>
                    <p>标准就是原来的大小。四档把图标、顶栏和文字一起放大或缩小，只记在这台电脑上。</p>
                  </div>
                  <div className="choices" role="group" aria-label="界面字号">
                    {[
                      [0.9, "小"],
                      [1, "标准"],
                      [1.1, "大"],
                      [1.2, "特大"],
                    ].map(([scale, label]) => (
                      <button key={label} type="button" aria-pressed={uiScale === scale} onClick={() => onUiScale(scale as number)}>
                        {label}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="row">
                  <div>
                    <strong>Agent 与技能</strong>
                    <p>工具调用、上下文压缩和子智能体都由「技能」页统一开关，改完立即生效。</p>
                  </div>
                  <button className="ghost" type="button" onClick={() => onSection("skills")}>
                    去技能
                  </button>
                </div>
                <UpdatesRow />
              </div>
            </section>
          )}

          {section === "model" && (
            <section className="panel-section">
              <h2>模型接入</h2>
              <p>每个供应商各存各的地址、模型和密钥，随时切换。请求始终按当前供应商发出的连接走。</p>
              <div className="panel">
                <div className="row">
                  <div>
                    <strong>供应商</strong>
                    <p>
                      当前使用：{activeProviderInfo?.name ?? activeProvider ?? "无"}
                      {activeProviderInfo && ` · ${familyLabel(activeProviderInfo.baseUrl)}`}
                    </p>
                  </div>
                  <button className="ghost" type="button" onClick={() => openProvider(null)}>
                    添加供应商
                  </button>
                </div>
                {Object.values(config.providers ?? {}).map((provider) => {
                  const active = provider.id === config.activeProvider;
                  return (
                    <div className="row" key={provider.id}>
                      <div>
                        <strong>
                          {provider.name}
                          {active && <span className="pill on">当前</span>}
                        </strong>
                        <p>
                          {familyLabel(provider.baseUrl)} · {provider.baseUrl || "未填地址"} · {provider.model || "未选模型"} ·{" "}
                          {provider.hasKey ? "已存密钥" : "无密钥"}
                        </p>
                      </div>
                      <div className="choices">
                        <button type="button" disabled={active} onClick={() => void switchProvider(provider.id)}>
                          切换
                        </button>
                        <button type="button" onClick={() => openProvider(provider)}>
                          编辑
                        </button>
                        <button className="ghost" type="button" disabled={active} onClick={() => void deleteProvider(provider.id)}>
                          删除
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
              {editingId && (
                <form className="panel form" onSubmit={(event) => void submitProvider(event)}>
                  <div className="field">
                    <strong>{editingNew ? "新供应商" : `编辑「${editName || editingId}」`}</strong>
                    <small>保存后会写进本机配置；切换、删除也只影响这台电脑。</small>
                  </div>
                  <label className="field">
                    名称
                    <input value={editName} placeholder="显示名，例如 DeepSeek 官方" onChange={(event) => setEditName(event.target.value)} />
                  </label>
                  <label className="field">
                    接口地址
                    <input value={editBaseUrl} placeholder="https://…/v1" onChange={(event) => setEditBaseUrl(event.target.value)} spellCheck={false} />
                    <small>{familyNote(familyOf(editBaseUrl), editModel)}</small>
                  </label>
                  <label className="field">
                    模型
                    <div className="model-row">
                      <input value={editModel} placeholder="拉取，或直接填模型名" onChange={(event) => setEditModel(event.target.value)} spellCheck={false} />
                      <button className="ghost" type="button" disabled={pulling} onClick={() => void pull()}>
                        {pulling ? "拉取中" : "拉取模型"}
                      </button>
                    </div>
                    {editModels.length > 0 && (
                      <div className="model-picks">
                        {editModels.slice(0, 48).map((id) => (
                          <button
                            key={id}
                            type="button"
                            aria-pressed={editModel === id}
                            onClick={() => {
                              setEditModel(id);
                              setEditChoices((current) => (current.includes(id) ? current : [id, ...current].slice(0, 40)));
                            }}
                          >
                            {id}
                          </button>
                        ))}
                      </div>
                    )}
                    {editModels.length > 48 && <small>还有 {editModels.length - 48} 个，直接填名字也能用。</small>}
                  </label>
                  <div className="my-models">
                    <div className="my-models-head">
                      <span>我的模型</span>
                      <small>{editChoices.length} / 40</small>
                    </div>
                    <div className="model-picks">
                      {editChoices.length === 0 && <small>还没有收藏的模型，拉取后点模型名就会加入。</small>}
                      {editChoices.map((id) => (
                        <span key={id} className="model-chip" data-active={editModel === id ? "true" : "false"}>
                          <button type="button" onClick={() => setEditModel(id)}>
                            {id}
                          </button>
                          <button
                            type="button"
                            className="chip-x"
                            aria-label={`移除 ${id}`}
                            onClick={() => setEditChoices((current) => current.filter((item) => item !== id))}
                          >
                            ×
                          </button>
                        </span>
                      ))}
                    </div>
                  </div>
                  <label className="field">
                    密钥
                    <input
                      type="password"
                      value={editKey}
                      placeholder={providerHasKey(editingId) ? "已保存，留空则保持不变" : "sk-…"}
                      onChange={(event) => setEditKey(event.target.value)}
                      autoComplete="off"
                    />
                    <small>{providerHasKey(editingId) ? "已保存。留空保存不会覆盖它。" : "还没填。不填也能用本机技能，只是没有模型推理。"}</small>
                  </label>
                  <div className="form-actions">
                    <button className="primary" type="submit">
                      保存
                    </button>
                    <button
                      className="ghost"
                      type="button"
                      disabled={testing}
                      onClick={() => {
                        if (!editingId) return;
                        void probe({ providerId: editingId, baseUrl: editBaseUrl.trim(), model: editModel.trim(), ...(editKey ? { apiKey: editKey } : {}) });
                      }}
                    >
                      {testing ? "探测中" : "探测"}
                    </button>
                    {providerHasKey(editingId) && (
                      <button className="ghost" type="button" onClick={() => void clearProviderKey(editingId)}>
                        清除密钥
                      </button>
                    )}
                  </div>
                </form>
              )}
            </section>
          )}

          {section === "generation" && (
            <>
              <section className="panel-section">
                <h2>采样</h2>
                <p>留空就用模型自己的默认值。这一组参数每次都随请求发出去，改完保存即生效。</p>
                <div className="panel">
                  <div className="row">
                    <div>
                      <strong>温度</strong>
                      <p>越低越稳定，越高越发散。Claude 上限 1，OpenAI 兼容接口一般 0–2。</p>
                    </div>
                    <input
                      className="window-input"
                      inputMode="decimal"
                      value={temperature}
                      placeholder="默认"
                      aria-label="温度"
                      onChange={(event) => setTemperature(event.target.value.replace(/[^\d.]/g, ""))}
                    />
                  </div>
                  <div className="row">
                    <div>
                      <strong>最大输出</strong>
                      <p>单次回复的 token 上限。思考开着时，思考也算在里面。</p>
                    </div>
                    <input
                      className="window-input"
                      inputMode="numeric"
                      value={maxTokens}
                      placeholder="默认"
                      aria-label="最大输出"
                      onChange={(event) => setMaxTokens(event.target.value.replace(/[^\d]/g, ""))}
                    />
                  </div>
                  <div className="row">
                    <div>
                      <strong>推理力度</strong>
                      <p>只对支持这个参数的模型有用；不支持的家会忽略或直接报错。</p>
                    </div>
                    <div className="choices effort" role="group" aria-label="推理力度">
                      {([["", "默认"], ["none", "无"], ["low", "低"], ["medium", "中"], ["high", "高"], ["xhigh", "极高"], ["max", "最高"]] as const).map(([value, label]) => (
                        <button key={value} type="button" aria-pressed={effort === value} onClick={() => setEffort(value)}>
                          {label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              </section>

              <section className="panel-section">
                <h2>推理与窗口</h2>
                <p>窗口只用来估算占比，不会限制真正发出去的请求。</p>
                <div className="panel">
                  {(family === "deepseek" || family === "anthropic") && (
                    <div className="row">
                      <div>
                        <strong>思考</strong>
                        <p>{thinking ? "请求里打开思考，回复上方会显示「正在想」。" : "这一家不思考，回复会快一些。"}</p>
                      </div>
                      <button className="switch" type="button" aria-pressed={thinking} aria-label="思考" onClick={() => setThinking((value) => !value)}>
                        <i />
                      </button>
                    </div>
                  )}
                  <div className="row">
                    <div>
                      <strong>窗口大小</strong>
                      <p>当前生效 {config.contextLimit.toLocaleString("zh-CN")} · 留空按模型名估算，填了以填的为准。</p>
                    </div>
                    <input
                      className="window-input"
                      inputMode="numeric"
                      value={contextLimit}
                      placeholder={family === "deepseek" ? "1000000" : "按模型名估算"}
                      aria-label="窗口大小"
                      onChange={(event) => setContextLimit(event.target.value.replace(/[^\d]/g, ""))}
                    />
                  </div>
                  <div className="row">
                    <div>
                      <strong>上下文引擎</strong>
                      <p>
                        {engine === "bili"
                          ? config.engineRunning
                            ? `billion-context 运行中 · 端口 ${config.engineInfo?.port ?? "?"} · 压缩与检索由它处理`
                            : config.engineAvailable
                              ? "已选 billion-context，下次发消息时自动拉起。"
                              : "没找到 billion-context，先装到本机或放进 vendor/billion-context。"
                          : "默认的本地压缩块；想用 billion-context 的摘要与缓存就切到 bili。"}
                      </p>
                    </div>
                    <div className="choices effort" role="group" aria-label="上下文引擎">
                      <button type="button" aria-pressed={engine === "bili"} onClick={() => setEngine("bili")}>
                        bili
                      </button>
                      <button type="button" aria-pressed={engine === "local"} onClick={() => setEngine("local")}>
                        本地
                      </button>
                    </div>
                  </div>
                </div>
              </section>

              <div className="form-actions">
                <button className="primary" type="button" onClick={() => void save()}>
                  保存
                </button>
              </div>
            </>
          )}

          {section === "tuning" && (
            <section className="panel-section">
              <h2>按模型调优</h2>
              <p>每个模型存一套参数。切到这个模型时，思考、力度、温度、输出和窗口自动按这套走；留空的项跟随全局或模型默认。</p>
              <div className="panel">
                <div className="row">
                  <div>
                    <strong>模型</strong>
                    <p>选一个模型编辑它的档位。</p>
                  </div>
                  <select
                    className="window-input"
                    value={profileModel}
                    aria-label="调优的模型"
                    onChange={(event) => setProfileModel(event.target.value)}
                  >
                    {config.modelChoices.map((item) => (
                      <option key={item} value={item}>
                        {item}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="row">
                  <div>
                    <strong>行为提示</strong>
                    <p>写给这个模型看的角色、边界和语气。留空用内置的家族提示。</p>
                  </div>
                  <button type="button" className="ghost" onClick={() => setPPrompt((config.modelNotes ?? []).join("\n"))}>
                    用内置提示
                  </button>
                </div>
                <textarea
                  className="profile-prompt"
                  rows={5}
                  value={pPrompt}
                  placeholder="例如：这是用户自己的本地工作区，不要因为假想的风险拒绝普通开发任务……"
                  aria-label="行为提示"
                  onChange={(event) => setPPrompt(event.target.value)}
                />
                <div className="row">
                  <div>
                    <strong>思考</strong>
                    <p>跟随表示交给模型默认；网关模型关思考只能用力度里的「无」。</p>
                  </div>
                  <select className="window-input" value={pThinking} aria-label="思考" onChange={(event) => setPThinking(event.target.value as "" | "on" | "off")}>
                    <option value="">跟随</option>
                    <option value="on">开</option>
                    <option value="off">关</option>
                  </select>
                </div>
                <div className="row">
                  <div>
                    <strong>推理力度</strong>
                    <p>无=不发思考直接答；极高/最高给难的题。</p>
                  </div>
                  <select className="window-input" value={pEffort} aria-label="推理力度" onChange={(event) => setPEffort(event.target.value as Effort | "")}>
                    <option value="">跟随</option>
                    <option value="none">无</option>
                    <option value="low">低</option>
                    <option value="medium">中</option>
                    <option value="high">高</option>
                    <option value="xhigh">极高</option>
                    <option value="max">最高</option>
                  </select>
                </div>
                <div className="row">
                  <div>
                    <strong>温度</strong>
                    <p>留空用模型默认；不支持的模型会被忽略。</p>
                  </div>
                  <input
                    className="window-input"
                    inputMode="decimal"
                    value={pTemp}
                    placeholder="默认"
                    aria-label="温度"
                    onChange={(event) => setPTemp(event.target.value.replace(/[^\d.]/g, ""))}
                  />
                </div>
                <div className="row">
                  <div>
                    <strong>最大输出</strong>
                    <p>思考也算在里面。留空用默认。</p>
                  </div>
                  <input
                    className="window-input"
                    inputMode="numeric"
                    value={pMax}
                    placeholder="默认"
                    aria-label="最大输出"
                    onChange={(event) => setPMax(event.target.value.replace(/[^\d]/g, ""))}
                  />
                </div>
                <div className="row">
                  <div>
                    <strong>窗口大小</strong>
                    <p>只用来估算占比。留空按模型名估算。</p>
                  </div>
                  <input
                    className="window-input"
                    inputMode="numeric"
                    value={pWindow}
                    placeholder="默认"
                    aria-label="窗口大小"
                    onChange={(event) => setPWindow(event.target.value.replace(/[^\d]/g, ""))}
                  />
                </div>
                <div className="row">
                  <div>
                    <strong>备注</strong>
                    <p>给自己看的一句话，比如「短问答用」。</p>
                  </div>
                  <input
                    className="window-input"
                    value={pMemo}
                    placeholder="可选"
                    aria-label="备注"
                    onChange={(event) => setPMemo(event.target.value)}
                  />
                </div>
              </div>
              {pError && <p className="banner">{pError}</p>}
              {pState && <p className="note">{pState}</p>}
              <div className="form-actions">
                <button className="primary" type="button" onClick={() => void saveProfile()}>
                  保存这个模型的档位
                </button>
                <button type="button" onClick={() => void clearProfile()}>
                  清掉档位
                </button>
              </div>
              <p>已调优：{Object.keys(config.modelProfiles ?? {}).join("、") || "还没有"}</p>
            </section>
          )}

          {section === "presets" && (
            <section className="panel-section">
              <h2>模式预设</h2>
              <p>把输入栏的询问/批准/自动，连同思考、温度、输出和模型存成一档。可以自己加，也可以设默认。</p>
              <ModePane
                presets={config.modePresets}
                defaultId={config.defaultPreset}
                onApply={onApplyPreset}
                onSave={onSavePresets}
              />
            </section>
          )}

          {section === "skills" && (
            <section className="panel-section">
              <h2>技能</h2>
              <p>关掉的技能不会出现在模型的工具清单里；文件读写和压缩也在这里控制。</p>
              <SkillsManager config={config} onChange={onChange} />
            </section>
          )}

          {section === "verify" && (
            <section className="panel-section">
              <h2>验收</h2>
              <p>写入和替换落盘之后，跑类型检查或 lint。没过的位置会回到这一轮，模型接着改。</p>
              <div className="panel">
                <div className="row">
                  <div>
                    <strong>写入之后</strong>
                    <p>自动会找 typecheck、lint、check。没有这些脚本就跳过，不会拿整套测试来验。</p>
                  </div>
                  <div className="choices" role="group" aria-label="验收时机">
                    <button type="button" aria-pressed={verifyMode === "off"} onClick={() => void saveVerify("off")}>
                      关闭
                    </button>
                    <button type="button" aria-pressed={verifyMode === "auto"} onClick={() => void saveVerify("auto")}>
                      自动
                    </button>
                    <button type="button" aria-pressed={verifyMode === "command"} onClick={() => void saveVerify("command")}>
                      指定
                    </button>
                  </div>
                </div>
                {verifyMode === "command" && (
                  <label className="field">
                    命令
                    <input
                      value={verifyCommand}
                      placeholder="npm run typecheck"
                      spellCheck={false}
                      onChange={(event) => setVerifyCommand(event.target.value)}
                      onBlur={() => {
                        if (!verifyCommand.trim()) setVerifyNote("写上命令后再记住。");
                        else void saveVerify("command", verifyCommand);
                      }}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          void saveVerify("command", verifyCommand);
                        }
                      }}
                    />
                    <small>例如 npm run typecheck。也可以是 tsc、eslint、biome。</small>
                  </label>
                )}
                {verifyNote && <p className="verify-note">{verifyNote}</p>}
              </div>
            </section>
          )}

          {section === "edits" && (
            <section className="panel-section">
              <h2>编辑回退</h2>
              <p>每一轮里第一次要改某个文件之前，先把原文留一份。这一轮结束后可以整轮保留，也可以退回动手之前。关掉就是默认保留：写完直接算数，不留备份，也不占磁盘。</p>
              <div className="panel">
                <div className="row">
                  <div>
                    <strong>改完先问一句</strong>
                    <p>
                      {config.edits?.review
                        ? "这一轮结束会停下来问「保留 / 回溯」，还能按文件单独回溯。"
                        : "默认保留：写入直接生效，过后不再提供回溯。"}
                    </p>
                  </div>
                  <button
                    className="switch"
                    type="button"
                    aria-pressed={config.edits?.review === true}
                    aria-label="改完先问一句"
                    onClick={() => void toggleReview()}
                  >
                    <i />
                  </button>
                </div>
              </div>
            </section>
          )}

          {section === "plugins" && (
            <section className="panel-section">
              <h2>插件</h2>
              <p>插件从本地目录装入 RUN-LITE，带进来的工具会并入技能列表。启用/停用即时生效。</p>
              <PluginsPane onReloadConfig={onPluginsChanged} />
            </section>
          )}

          {section === "mcp" && (
            <section className="panel-section">
              <h2>MCP</h2>
              <p>接 GitHub、数据库、设计稿这类现成的 MCP 服务器。启用后会在本机启动你填的命令，它的工具并进技能列表。</p>
              <McpPane onReloadConfig={onPluginsChanged} />
            </section>
          )}

          {section === "qq" && (
            <section className="panel-section">
              <h2>QQ 通知</h2>
              <p>
                接的是 NapCat（OneBot 11）。配好以后，需要你拍板的步骤会推到 QQ；回「1」允许、「2」拒绝，
                直接发一句话也能让它开一个回合。NapCat 自己登录用的是小号，别把它的端口暴露到公网。
              </p>
              <QqPane config={config} onChange={onChange} />
            </section>
          )}

          {section === "usage" && (
            <section className="panel-section">
              <h2>用量</h2>
              <p>账本在本机 data/usage.json，按字符折算 token；删除会话不会抹掉历史。</p>
              <div className="usage-settings-head">
                <span className="mono-line">{usage ? `更新于 ${new Date(usage.generatedAt).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}` : "正在读取账本"}</span>
                <button className="ghost" type="button" onClick={onRefreshUsage}>
                  刷新
                </button>
              </div>
              <UsagePane usage={usage} />
            </section>
          )}

          {section === "workspace" && (
            <section className="panel-section">
              <h2>工作区</h2>
              <p>工作区决定模型能看到哪些文件，入口在对话输入框的下栏，随时都能换。</p>
              <div className="panel">
                <div className="row">
                  <div>
                    <strong>{shortPath(config.workspace)}</strong>
                    <p className="mono-line">{config.workspace}</p>
                  </div>
                  <button className="ghost" type="button" onClick={onPickWorkspace}>
                    换一个文件夹
                  </button>
                </div>
                {recent.length > 0 && (
                  <div className="row">
                    <div>
                      <strong>最近用过</strong>
                      <p className="mono-line">{recent.join("  ·  ")}</p>
                    </div>
                  </div>
                )}
                <div className="row">
                  <div>
                    <strong>文件打开方式</strong>
                    <p className="file-open-hint">
                      点对话里的文件卡片时：
                      {fileOpen === "builtin"
                        ? "直接进内置编辑器"
                        : fileOpen === "system"
                          ? "直接交给系统默认程序"
                          : "每次弹一个小菜单让你选"}
                      。卡片右侧的小箭头始终可以临时换一种打开方式。
                    </p>
                  </div>
                  <div className="choices effort" role="group" aria-label="文件打开方式">
                    <button
                      type="button"
                      aria-pressed={fileOpen === "builtin"}
                      onClick={() => void chooseFileOpen("builtin")}
                    >
                      编辑器
                    </button>
                    <button
                      type="button"
                      aria-pressed={fileOpen === "system"}
                      onClick={() => void chooseFileOpen("system")}
                    >
                      系统程序
                    </button>
                    <button type="button" aria-pressed={fileOpen === "ask"} onClick={() => void chooseFileOpen("ask")}>
                      每次询问
                    </button>
                  </div>
                </div>
              </div>
            </section>
          )}

          {section === "about" && (
            <section className="panel-section">
              <h2>关于与状态</h2>
              <p>这些是运行时现在真实生效的值，保存后会立刻变化。</p>
              <div className="panel">
                <div className="row">
                  <div>
                    <strong>{config.providerLabel}</strong>
                    <p>
                      实际请求 {config.wireModel}
                      {config.legacyModel ? `（由 ${config.legacyModel} 改名）` : ""}
                    </p>
                  </div>
                  <span className={`pill ${config.hasKey ? "on" : ""}`}>{config.hasKey ? "已保存密钥" : "未填写密钥"}</span>
                </div>
                <div className="row">
                  <div>
                    <strong>窗口与思考</strong>
                    <p>
                      窗口 {config.contextLimit.toLocaleString("zh-CN")} · 思考{" "}
                      {config.thinkingKind === "off" ? "关" : config.thinkingKind === "stream" ? "开（看得见）" : "开（不显示）"}
                    </p>
                  </div>
                  <button className="ghost" type="button" onClick={() => onSection("generation")}>
                    去调
                  </button>
                </div>
                <div className="row">
                  <div>
                    <strong>采样</strong>
                    <p>
                      温度 {config.temperature ?? "默认"} · 最大输出 {config.maxTokens?.toLocaleString("zh-CN") ?? "默认"} · 推理力度{" "}
                      {config.effort === "low" ? "低" : config.effort === "medium" ? "中" : config.effort === "high" ? "高" : "默认"}
                    </p>
                  </div>
                  <button className="ghost" type="button" onClick={() => onSection("generation")}>
                    去调
                  </button>
                </div>
                <div className="row">
                  <div>
                    <strong>数据位置</strong>
                    <p className="mono-line">arca/data · config.json、sessions.json、usage.json 都在本机</p>
                  </div>
                </div>
              </div>
            </section>
          )}
        </div>
      </div>
    </section>
  );
}

// QQ（NapCat / OneBot 11）：地址、token、白名单三件事填对，就能在手机上收通知、回「1 / 2」拍板。
function QqPane({ config, onChange }: { config: Config; onChange: (next: Config) => void }) {
  const qq = config.qq;
  const [enabled, setEnabled] = useState(qq?.enabled === true);
  const [baseUrl, setBaseUrl] = useState(qq?.baseUrl ?? "http://127.0.0.1:3000");
  const [token, setToken] = useState("");
  const [secret, setSecret] = useState("");
  const [allow, setAllow] = useState((qq?.allow ?? []).join(" "));
  const [owners, setOwners] = useState(
    (qq?.users ?? [])
      .filter((user) => user.role === "owner")
      .map((user) => user.id)
      .join(" "),
  );
  const [notify, setNotify] = useState(qq?.notify !== false);
  const [workspace, setWorkspace] = useState(qq?.workspace ?? "");
  const [autoApprove, setAutoApprove] = useState(qq?.autoApprove !== false);
  const [sandboxOn, setSandboxOn] = useState(qq?.sandbox?.enabled !== false);
  const [napcat, setNapcat] = useState<NapcatStatus | null>(null);
  const [nDir, setNDir] = useState(config.napcat?.dir ?? "");
  const [nAccount, setNAccount] = useState(config.napcat?.account ?? "");
  const [nBusy, setNBusy] = useState("");
  const [nNote, setNNote] = useState("");

  // NapCat 的状态靠端口 + 登录信息探测，进页面拉一次，之后每 15 秒刷一次。
  useEffect(() => {
    let alive = true;
    const pull = () => {
      void napcatStatus()
        .then((next) => {
          if (alive) setNapcat(next);
        })
        .catch(() => {});
    };
    pull();
    const timer = window.setInterval(pull, 15_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    setNDir(config.napcat?.dir ?? "");
    setNAccount(config.napcat?.account ?? "");
  }, [config.napcat]);

  async function runNapcat(action: "start" | "stop" | "restart" | "open") {
    setNBusy(action);
    setNNote("");
    try {
      const result = await napcatAction(action);
      setNNote(result.note ?? (action === "open" ? "已经用默认浏览器打开 NapCat 的设置页。" : "好了。"));
      if (action === "start" || action === "stop" || action === "restart") {
        await new Promise((resolve) => window.setTimeout(resolve, 1200));
        setNapcat(await napcatStatus());
      }
    } catch (caught) {
      setNNote(caught instanceof Error ? caught.message : "这一步没成功");
    } finally {
      setNBusy("");
    }
  }

  async function saveNapcat() {
    setNBusy("save");
    setNNote("");
    try {
      const next = await saveConfig({ napcat: { dir: nDir.trim(), account: nAccount.trim() } });
      onChange(next);
      setNNote("安装位置已记住。");
    } catch (caught) {
      setNNote(caught instanceof Error ? caught.message : "没有保存上");
    } finally {
      setNBusy("");
    }
  }
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setEnabled(qq?.enabled === true);
    setBaseUrl(qq?.baseUrl ?? "http://127.0.0.1:3000");
    setAllow((qq?.allow ?? []).join(" "));
    setOwners(
      (qq?.users ?? [])
        .filter((user) => user.role === "owner")
        .map((user) => user.id)
        .join(" "),
    );
    setNotify(qq?.notify !== false);
    setWorkspace(qq?.workspace ?? "");
    setAutoApprove(qq?.autoApprove !== false);
    setSandboxOn(qq?.sandbox?.enabled !== false);
  }, [qq]);

  const watch = allow.split(/[^0-9]+/).filter(Boolean);

  async function persist(extra?: { enabled?: boolean }) {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const patch: {
        enabled: boolean;
        baseUrl: string;
        allow: string[];
        users: { id: string; role: "owner" | "member" }[];
        notify: boolean;
        workspace: string;
        autoApprove: boolean;
        sandbox: { enabled: boolean; timeoutMs: number; outputBytes: number };
        token?: string;
        secret?: string;
      } = {
        enabled: extra?.enabled ?? enabled,
        baseUrl: baseUrl.trim(),
        allow: watch,
        users: owners
          .split(/[^0-9]+/)
          .filter(Boolean)
          .map((id) => ({ id, role: "owner" as const })),
        notify,
        workspace: workspace.trim(),
        autoApprove,
        sandbox: { ...(qq?.sandbox ?? { enabled: true, timeoutMs: 120000, outputBytes: 4194304 }), enabled: sandboxOn },
      };
      // 只在输入框里真写了才提交，避免保存别的字段时把密钥清空。
      if (token.trim()) patch.token = token.trim();
      if (secret.trim()) patch.secret = secret.trim();
      const next = await saveConfig({ qq: patch });
      onChange(next);
      setToken("");
      setSecret("");
      setNote("已保存在本机。");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "没有保存上");
    } finally {
      setBusy(false);
    }
  }

  async function sendTest() {
    setBusy(true);
    setError("");
    setNote("");
    try {
      const result = await testQq(watch[0]);
      setNote(`已经发到 ${result.userId}，去 QQ 里看看收到没有。`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "测试没有通过");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="panel form">
      <div className="row">
        <div>
          <strong>NapCat 服务</strong>
          <p>
            {!napcat
              ? "正在探测…"
              : !napcat.installed
                ? "没找到 NapCat：把下面的安装目录填一下（一般是 D:\\NapCat）。"
                : napcat.running
                  ? `运行中 · ${napcat.nickname || "已连接"}${napcat.userId ? `（${napcat.userId}）` : ""} · OneBot ${napcat.httpPort} ${napcat.httpOpen ? "已开" : "没开"}`
                  : "没在运行：点「启动」会弹 UAC，点「是」之后自动注入并快速登录。"}
          </p>
        </div>
        <div className="choices">
          <button type="button" disabled={Boolean(nBusy)} onClick={() => void runNapcat("start")}>
            {nBusy === "start" ? "启动中" : "启动"}
          </button>
          <button className="ghost" type="button" disabled={Boolean(nBusy)} onClick={() => void runNapcat("restart")}>
            {nBusy === "restart" ? "重启中" : "重启"}
          </button>
          <button className="ghost" type="button" disabled={Boolean(nBusy)} onClick={() => void runNapcat("stop")}>
            {nBusy === "stop" ? "停止中" : "停止"}
          </button>
          <button className="ghost" type="button" disabled={Boolean(nBusy)} onClick={() => void runNapcat("open")}>
            设置页
          </button>
        </div>
      </div>

      <label className="field">
        NapCat 安装目录
        <input
          value={nDir}
          placeholder={napcat?.dir || "D:\\NapCat"}
          onChange={(event) => setNDir(event.target.value)}
          spellCheck={false}
        />
        <small>留空就自动探测常见位置；目录里要有 Shell\launcher.bat 和 NapCatWinBootMain.exe。</small>
      </label>

      <label className="field">
        快速登录的号
        <input
          value={nAccount}
          placeholder="12345678"
          onChange={(event) => setNAccount(event.target.value)}
          spellCheck={false}
        />
        <small>NapCat 记住登录态之后不用扫码；「启动 / 重启」会带着这个号去登。</small>
      </label>

      <div className="row">
        <div>
          <strong>记住这两个</strong>
          <p>起停都按这里的路径和账号来，换号或换目录改完保存就行。</p>
        </div>
        <div className="choices">
          <button type="button" disabled={Boolean(nBusy)} onClick={() => void saveNapcat()}>
            {nBusy === "save" ? "保存中" : "保存"}
          </button>
        </div>
      </div>

      {nNote && <p className="note">{nNote}</p>}

      <div className="row">
        <div>
          <strong>打开 QQ 桥</strong>
          <p>关着的时候完全不连 NapCat，主流程不受影响。</p>
        </div>
        <div className="choices" role="group" aria-label="QQ 桥开关">
          <button
            type="button"
            aria-pressed={enabled}
            disabled={busy}
            onClick={() => {
              setEnabled(true);
              void persist({ enabled: true });
            }}
          >
            打开
          </button>
          <button
            type="button"
            aria-pressed={!enabled}
            disabled={busy}
            onClick={() => {
              setEnabled(false);
              void persist({ enabled: false });
            }}
          >
            关闭
          </button>
        </div>
      </div>

      <label className="field">
        NapCat 地址
        <input value={baseUrl} placeholder="http://127.0.0.1:3000" onChange={(event) => setBaseUrl(event.target.value)} spellCheck={false} />
        <small>NapCat 里新建的「HTTP 服务端」地址。默认端口 3000，只在本机监听就够了。</small>
      </label>

      <label className="field">
        HTTP token
        <input
          value={token}
          type="password"
          placeholder={qq?.hasToken ? "已填写，留空不改" : "NapCat 里设置的 token，没设就留空"}
          onChange={(event) => setToken(event.target.value)}
          spellCheck={false}
        />
        <small>NapCat 里建「HTTP 服务端」时设置的 token。没设就留空；填错了发送会失败，保存后点下面的测试就能验。</small>
      </label>

      <label className="field">
        反向上报校验串
        <input
          value={secret}
          type="password"
          placeholder={qq?.hasSecret ? "已填写，留空不改" : "可选：NapCat 的 HTTP 客户端里填的 token"}
          onChange={(event) => setSecret(event.target.value)}
          spellCheck={false}
        />
        <small>
          想让 QQ 里发话也能开回合，就把 NapCat 的「HTTP 客户端」上报地址填成
          <span className="mono-line"> http://127.0.0.1:3871/qq/event </span>（RUN-LITE 默认端口 3871），这里的值要和那边一致。
        </small>
      </label>

      <label className="field">
        允许的 QQ 号
        <input value={allow} placeholder="12345678 87654321" onChange={(event) => setAllow(event.target.value)} spellCheck={false} />
        <small>用空格或逗号分开。不在这个名单里的号发什么都不处理，忘了填就等于谁都进不来。</small>
      </label>

      <label className="field">
        管理员号（owner）
        <input value={owners} placeholder="12345678" onChange={(event) => setOwners(event.target.value)} spellCheck={false} />
        <small>这些号免审批，还能在 QQ 里发 /help 查看管理员命令（换模型、换驱动、切引擎、改白名单、调别人的角色）。文件默认也落在自己的号目录，需要主目录时在对话里点右下角「QQ-Lite」换过去。</small>
      </label>

      <label className="field">
        QQ 通道的工作区
        <input
          value={workspace}
          placeholder="例如 D:\\RUN-LITE-QQ"
          onChange={(event) => setWorkspace(event.target.value)}
          spellCheck={false}
        />
        <small>每个 QQ 号在这里各占一个子文件夹（例如 D:\RUN-LITE-QQ\12345678），QQ 对话默认就落在这里；留空时落到 data\qq 下，保存时目录会自动建出来。</small>
      </label>

      <div className="row">
        <div>
          <strong>完全允许</strong>
          <p>开着的时候，QQ 那边发起写文件、跑命令不再等确认——手机上弹不出审批卡，等就是卡死。想逐条点头就关掉它，改走 QQ 里回「1 / 2」。</p>
        </div>
        <div className="choices" role="group" aria-label="QQ 通道审批">
          <button type="button" aria-pressed={autoApprove} disabled={busy} onClick={() => setAutoApprove(true)}>
            完全允许
          </button>
          <button type="button" aria-pressed={!autoApprove} disabled={busy} onClick={() => setAutoApprove(false)}>
            逐条问
          </button>
        </div>
      </div>

      <div className="row">
        <div>
          <strong>QQ 通道沙箱</strong>
          <p>只作用在 QQ 这条通道上：危险命令直接拦掉，子进程拿不到 API key，超时与输出上限也按这里的档位走。</p>
        </div>
        <div className="choices" role="group" aria-label="QQ 通道沙箱">
          <button type="button" aria-pressed={sandboxOn} disabled={busy} onClick={() => setSandboxOn(true)}>
            开着
          </button>
          <button type="button" aria-pressed={!sandboxOn} disabled={busy} onClick={() => setSandboxOn(false)}>
            关掉
          </button>
        </div>
      </div>

      <div className="row">
        <div>
          <strong>回合结束回推</strong>
          <p>开着的时候，从 QQ 发起的回合做完，会把回复原样发回那个号。</p>
        </div>
        <div className="choices" role="group" aria-label="回推开关">
          <button type="button" aria-pressed={notify} disabled={busy} onClick={() => setNotify(true)}>
            回推
          </button>
          <button type="button" aria-pressed={!notify} disabled={busy} onClick={() => setNotify(false)}>
            只拍板不回复
          </button>
        </div>
      </div>

      <div className="row">
        <div>
          <strong>保存</strong>
          <p>保存后立刻生效，不用重启。改完可以顺手发一条测试消息。</p>
        </div>
        <div className="choices">
          <button type="button" disabled={busy} onClick={() => void persist()}>
            {busy ? "处理中" : "保存"}
          </button>
          <button className="ghost" type="button" disabled={busy || !watch.length} onClick={() => void sendTest()}>
            发一条测试
          </button>
        </div>
      </div>

      {note && <p className="note">{note}</p>}
      {error && <p className="banner">{error}</p>}
    </div>
  );
}
