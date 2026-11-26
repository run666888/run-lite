import { Fragment, useEffect, useRef, useState, type FormEvent } from "react";
import { listModels, saveConfig, testModel } from "./api";
import { ModePane, PluginsPane, SkillsManager, UsagePane } from "./panels";
import { recentWorkspaces, shortPath } from "./workspace";
import type { Config, Effort, ModePreset, ModelProfile, SettingsSection, UsageSummary } from "./types";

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
  { id: "plugins", title: "插件", hint: "本地插件与工具", group: "能力", glyph: "⧉" },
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

function familyNote(family: ReturnType<typeof familyOf>, model: string) {
  if (family === "deepseek") {
    const legacy = model === "deepseek-chat" || model === "deepseek-reasoner" ? "这个旧名字会改成 deepseek-flash 再发出。" : "";
    return `思考开着时，带工具的请求必须把思考全文带回，否则接口会直接拒绝。窗口按 100 万估算。占比是本地字数，不是接口返回的 usage。${legacy}`;
  }
  if (family === "openai") {
    return "GPT 不把思考过程回传到对话接口，所以不会出现「正在想」。推理占用的词仍然算进窗口。工具调用用仍支持对话补全的模型，例如 gpt-4.1。";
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
  const [baseUrl, setBaseUrl] = useState(config.baseUrl);
  const [model, setModel] = useState(config.model);
  const [choices, setChoices] = useState<string[]>(config.modelChoices ?? []);
  const [byProvider, setByProvider] = useState<Record<string, { model: string; choices: string[] }>>(config.providerModels ?? {});
  const [apiKey, setApiKey] = useState("");
  const [thinking, setThinking] = useState(config.thinking);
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
  const [models, setModels] = useState<string[]>([]);
  const [pulling, setPulling] = useState(false);
  const [query, setQuery] = useState("");
  const body = useRef<HTMLDivElement>(null);
  const family = familyOf(baseUrl);
  const recent = recentWorkspaces();

  useEffect(() => {
    setBaseUrl(config.baseUrl);
    setModel(config.model);
    setChoices(config.modelChoices ?? []);
    setByProvider(config.providerModels ?? {});
    setThinking(config.thinking);
    setContextLimit(config.contextCustom ? String(config.contextLimit) : "");
    setTemperature(config.temperature == null ? "" : String(config.temperature));
    setMaxTokens(config.maxTokens == null ? "" : String(config.maxTokens));
    setEffort(config.effort ?? "");
  }, [config]);

  useEffect(() => {
    loadProfile(profileModel);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profileModel, config.modelProfiles]);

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
      baseUrl,
      model,
      modelChoices: choices,
      providerModels: { ...byProvider, [family]: { model, choices } },
      thinking,
      contextLimit: contextLimit.trim() ? Number(contextLimit) : null,
      temperature: temperature.trim() ? Number(temperature) : null,
      maxTokens: maxTokens.trim() ? Number(maxTokens) : null,
      effort: effort || null,
      ...(apiKey ? { apiKey } : {}),
    };
  }

  async function save(event?: FormEvent) {
    event?.preventDefault();
    setError("");
    setNote("");
    try {
      const next = await saveConfig(payload());
      onChange(next);
      setBaseUrl(next.baseUrl);
      setModel(next.model);
      setChoices(next.modelChoices);
      setByProvider(next.providerModels ?? {});
      setThinking(next.thinking);
      setContextLimit(next.contextCustom ? String(next.contextLimit) : "");
      setApiKey("");
      setNote("已写到本机。");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "保存失败");
    }
  }

  async function pull() {
    setError("");
    setNote("");
    setPulling(true);
    try {
      const result = await listModels({ baseUrl, ...(apiKey ? { apiKey } : {}) });
      setModels(result.models);
      if (!result.models.length) setNote("这个接口没有返回模型清单。");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "拉取失败");
    } finally {
      setPulling(false);
    }
  }

  async function probe() {
    setError("");
    setNote("");
    setTesting(true);
    try {
      const result = await testModel(payload());
      const via = result.legacy ? `，由 ${result.legacy} 改送到 ${result.wireModel}` : "";
      setNote(`通了，${result.latencyMs} ms${via}。窗口按 ${result.contextLimit} 估算。${result.sample ? `对方回了「${result.sample}」。` : ""}`);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "探测失败");
    } finally {
      setTesting(false);
    }
  }

  async function clearKey() {
    setError("");
    try {
      onChange(await saveConfig({ apiKey: "" }));
      setNote("密钥已清除。");
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "清除失败");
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
        <nav className="subnav" aria-label="设置分区">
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
              {config.hasKey && (
                <button className="ghost" type="button" onClick={() => void clearKey()}>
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
                    <p>整体放大或缩小界面，改完立即生效，只记在这台电脑上。窗口最大化和缩放会跟着重新排。</p>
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
              </div>
            </section>
          )}

          {section === "model" && (
            <section className="panel-section">
              <h2>模型接入</h2>
              <p>换成任何 OpenAI 兼容的地址也能用；不同的家会用不同的发送方式。</p>
              <form className="panel form" onSubmit={(event) => void save(event)}>
                <div className="field">
                  模型家族
                  <div className="choices" role="group" aria-label="模型家族">
                    {presets.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        aria-pressed={family === preset.id}
                        onClick={() => {
                          const nextProviders = { ...byProvider, [family]: { model, choices } };
                          const saved = nextProviders[preset.id];
                          const nextModel = saved?.model || preset.model;
                          const nextChoices = saved?.choices?.length ? saved.choices : nextModel ? [nextModel] : [];
                          setByProvider(nextProviders);
                          setBaseUrl(preset.baseUrl);
                          setModel(nextModel);
                          setChoices(nextChoices);
                          setThinking(preset.thinking);
                        }}
                      >
                        {preset.label}
                      </button>
                    ))}
                  </div>
                  <small>{familyNote(family, model)}</small>
                </div>
                <label className="field">
                  接口地址
                  <input value={baseUrl} placeholder="https://…/v1" onChange={(event) => setBaseUrl(event.target.value)} spellCheck={false} />
                </label>
                <label className="field">
                  模型
                  <div className="model-row">
                    <input value={model} placeholder="拉取，或直接填模型名" onChange={(event) => setModel(event.target.value)} spellCheck={false} />
                    <button className="ghost" type="button" disabled={pulling} onClick={() => void pull()}>
                      {pulling ? "拉取中" : "拉取模型"}
                    </button>
                  </div>
                  {models.length > 0 && (
                    <div className="model-picks">
                      {models.slice(0, 48).map((id) => (
                        <button
                          key={id}
                          type="button"
                          aria-pressed={model === id}
                          onClick={() => {
                            setModel(id);
                            setChoices((current) => (current.includes(id) ? current : [id, ...current].slice(0, 40)));
                          }}
                        >
                          {id}
                        </button>
                      ))}
                    </div>
                  )}
                  {models.length > 48 && <small>还有 {models.length - 48} 个，直接填名字也能用。</small>}
                </label>
                <div className="my-models">
                  <div className="my-models-head">
                    <span>我的模型 · {presets.find((item) => item.id === family)?.label ?? "兼容"}</span>
                    <small>{choices.length} / 40</small>
                  </div>
                  <div className="model-picks">
                    {choices.length === 0 && <small>还没有收藏的模型，拉取后点模型名就会加入。</small>}
                    {choices.map((id) => (
                      <span key={id} className="model-chip" data-active={model === id ? "true" : "false"}>
                        <button type="button" onClick={() => setModel(id)}>
                          {id}
                        </button>
                        <button
                          type="button"
                          className="chip-x"
                          aria-label={`移除 ${id}`}
                          onClick={() => setChoices((current) => current.filter((item) => item !== id))}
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
                    value={apiKey}
                    placeholder={config.hasKey ? "已保存，留空则保持不变" : "sk-…"}
                    onChange={(event) => setApiKey(event.target.value)}
                    autoComplete="off"
                  />
                  <small>{config.hasKey ? `已保存，实际请求 ${config.wireModel}。` : "还没填。不填也能用本机技能，只是没有模型推理。"}</small>
                </label>
                <div className="form-actions">
                  <button className="primary" type="submit">
                    保存
                  </button>
                  <button className="ghost" type="button" disabled={testing} onClick={() => void probe()}>
                    {testing ? "探测中" : "探测"}
                  </button>
                </div>
              </form>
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

          {section === "plugins" && (
            <section className="panel-section">
              <h2>插件</h2>
              <p>插件从本地目录装入 RUN-LITE，带进来的工具会并入技能列表。启用/停用即时生效。</p>
              <PluginsPane onReloadConfig={onPluginsChanged} />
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
