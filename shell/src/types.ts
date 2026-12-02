export type Mode = "ask" | "approve" | "auto";
export type Page = "chat" | "settings";
export type Dock = "goal" | "plan" | "files" | "code" | "context" | "agents" | "skills" | "model";
export type SettingsSection =
  | "general"
  | "model"
  | "generation"
  | "tuning"
  | "presets"
  | "skills"
  | "verify"
  | "edits"
  | "plugins"
  | "mcp"
  | "qq"
  | "usage"
  | "workspace"
  | "about";
export type SessionStatus = "idle" | "running" | "attention" | "error" | "interrupted";

export type SessionWarning = {
  id: string;
  kind: "auth" | "rate" | "network" | "timeout" | "aborted" | "model" | "runtime" | "tool" | "unknown";
  message: string;
  at: number;
  detail?: string;
  recoverable?: boolean;
};

export type VerifyItem = {
  file: string;
  line: number;
  column?: number;
  message: string;
};

export type VerifyCard = {
  state: "running" | "pass" | "fail" | "error";
  label?: string;
  summary: string;
  items?: VerifyItem[];
};

export type TurnReview = {
  turnId: string;
  files: { path: string; kind: "created" | "changed"; beforeBytes: number; afterBytes: number; restorable: boolean }[];
};

export type ToolCard = {
  id: string;
  name: string;
  state: "need_approval" | "running" | "done" | "denied" | "error";
  summary: string;
  risk?: "read" | "write";
  detail?: string;
  file?: string;
  verify?: VerifyCard;
};

export type Attachment = {
  id: string;
  name: string;
  mime: string;
  size: number;
  kind: "image" | "text" | "other";
  url: string;
};

export type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  content: string;
  tools: ToolCard[];
  attachments?: Attachment[];
  thinking?: string;
  seq?: number;
  shadowed?: boolean;
  blockId?: string;
  /** 回合进行中用户插的话：不进历史摘要，但界面要标出来。 */
  steer?: boolean;
};

/** 排队的消息：这一轮跑完后按顺序接着发。 */
export type QueuedMessage = {
  id: string;
  text: string;
  at: number;
  mode?: Mode;
  drive?: Drive;
};

export type PlanStep = {
  id: string;
  label: string;
  state: "wait" | "run" | "done";
};

export type ContextItem = {
  seq: number;
  role: string;
  tokens: number;
  state: "visible" | "shadowed" | "summary";
  preview: string;
  compressible?: boolean;
};

export type ContextBlock = {
  id: string;
  startSeq: number;
  endSeq: number;
  tier: number;
  summary: string;
  verified?: string[];
  shadowedTokens: number;
};

export type RestoredBlock = {
  id: string;
  startSeq: number;
  endSeq: number;
  tier: number;
  summary: string;
  restoredAt: number | null;
};

export type ContextView = {
  limit: number;
  visibleTokens: number;
  shadowedTokens: number;
  textTokens: number;
  toolTokens: number;
  summaryTokens: number;
  pressure: number;
  nudge: string;
  // 引擎托管时：visibleTokens 是 bili 压缩后的真实长度，rawTokens 是压缩前本地估算。
  source?: "engine" | "estimate";
  rawTokens?: number;
  engineBlocks?: number;
  engineStale?: boolean;
  blocks: ContextBlock[];
  restored: RestoredBlock[];
  items: ContextItem[];
};

export type GoalTask = {
  id: string;
  label: string;
  state: "wait" | "run" | "done";
};

export type GoalHistory = {
  at: number;
  kind: "created" | "update" | "manual" | "note" | "done" | "active";
  text: string;
};

export type Goal = {
  objective: string;
  status: "active" | "done";
  tasks: GoalTask[];
  revision: number;
  manual: boolean;
  createdAt: number;
  updatedAt: number;
  history: GoalHistory[];
};

export type SubagentRun = {
  id: string;
  task: string;
  state: "running" | "done" | "error";
  startedAt: number;
  endedAt?: number;
  model: string;
  tokens: number;
  summary: string;
  detail: string;
  diagnostic?: string;
};

export type Todo = {
  id: string;
  content: string;
  status: "pending" | "in_progress" | "completed";
};

export type PendingQuestion = {
  id: string;
  question: string;
  options: string[];
  answer?: string;
  done?: boolean;
};

export type QuickIcon = {
  id: string;
  label: string;
  icon: string;
  kind: "new" | "settings" | "dock" | "url" | "file" | "folder" | "prompt";
  value: string;
};

export type Session = {
  id: string;
  title: string;
  surface: "agent" | "editor";
  status: SessionStatus;
  drive?: Drive;
  /** 入口：桌面 local，QQ 桥 qq。分开统计、分开落点都靠它。 */
  channel?: "local" | "qq";
  qqUser?: string | null;
  workspace: string;
  /** 磁盘上的当前文件夹名。目录改名后由服务端跟上，不再冻在创建时。 */
  workspaceLabel?: string;
  /** 记录的文件夹已经不在了（被删/被移走）——界面要提示，免得工具报错让人摸不着头脑。 */
  workspaceMissing?: boolean;
  updatedAt: number;
  messages: ChatMessage[];
  plan: PlanStep[];
  context?: ContextView | null;
  warnings?: SessionWarning[];
  lastWarning?: SessionWarning | null;
  goal?: Goal | null;
  subagents?: SubagentRun[];
  todos?: Todo[];
  question?: PendingQuestion | null;
  lastUsage?: TurnUsage | null;
  review?: TurnReview | null;
  /** 这一轮结束后接着发的消息，按先后顺序。 */
  queue?: QueuedMessage[];
};

export type UsageDay = {
  date: string;
  input: number;
  output: number;
  thinking: number;
  total: number;
  turns: number;
};

export type UsageSummary = {
  generatedAt: number;
  days: UsageDay[];
  today: string;
  todayTokens: number;
  yesterdayTokens: number;
  totals: { tokens: number; input: number; output: number; thinking: number; turns: number };
  activeDays: number;
  currentStreak: number;
  longestStreak: number;
  peak: { date: string; tokens: number };
  longestSession: { id: string; title: string; total: number };
  last7: { tokens: number; turns: number };
  last30: { tokens: number; turns: number };
  prev30: { tokens: number; turns: number };
  avgPerActiveDay: number;
  sessions: number;
  agents: number;
  agentSessions: number;
  agentTokens: number;
  weekday: { name: string; tokens: number }[];
  busiestWeekday: { name: string; tokens: number };
  /** 按入口分开的用量：桌面与 QQ 各一份。 */
  channels?: {
    local: { sessions: number; tokens: number; turns: number };
    qq: { sessions: number; tokens: number; turns: number };
  };
};

export type SkillInfo = {
  id: string;
  name: string;
  description: string;
  risk: "read" | "write";
  plugin?: string | null;
};

export type Effort = "none" | "low" | "medium" | "high" | "xhigh" | "max";

/** 工作模式：一轮说完之后要不要自己接着往下做。和权限模式是两条轴。 */
export type Drive = "once" | "task" | "create" | "plan" | "research";

export type ModePreset = {
  id: string;
  name: string;
  mode: Mode;
  drive: Drive;
  thinking: boolean | null;
  temperature: number | null;
  maxTokens: number | null;
  effort: Effort | null;
  model: string;
  note: string;
  custom: boolean;
};

export type ModelProfile = {
  thinking?: boolean | null;
  effort?: Effort | null;
  temperature?: number | null;
  maxTokens?: number | null;
  contextLimit?: number | null;
  note?: string;
  prompt?: string;
};

export type PluginSummary = {
  id: string;
  name: string;
  version: string;
  description: string;
  enabled: boolean;
  error: string;
  dir: string;
  tools: { id: string; name: string; risk: "read" | "write" }[];
};

export type PluginList = {
  root: string;
  plugins: PluginSummary[];
};

export type McpTool = { id: string; name: string; risk: "read" | "write" };

export type McpServer = {
  id: string;
  name: string;
  command: string;
  args: string[];
  enabled: boolean;
  status: "off" | "connecting" | "ready" | "error";
  error: string;
  envKeys: string[];
  tools: McpTool[];
};

export type McpList = {
  path: string;
  servers: McpServer[];
};

export type TurnUsage = {
  prompt: number;
  completion: number;
  total: number;
  cacheHit: number;
  cacheMiss: number;
  cacheWrite?: number;
  /** 真正在出字的毫秒数（首帧到末帧），服务端测量，用来算生成速度。 */
  ms?: number;
  at: number;
};

export type FileEntry = {
  name: string;
  kind: "dir" | "file";
  size: number;
};

export type FileListing = {
  path: string;
  parent: string | null;
  entries: FileEntry[];
  truncated?: boolean;
};

export type DirListing = {
  path: string;
  parent: string | null;
  entries: string[];
  roots: string[];
  home: string;
};

export type TokenSummary = {
  input: number;
  output: number;
  thinking: number;
  total: number;
};

export type ProviderConfig = {
  id: string;
  name: string;
  baseUrl: string;
  hasKey: boolean;
  model: string;
  choices: string[];
};

export type EngineStats = {
  contextTokens?: number;
  contextWindow?: number;
  blocks?: number;
  requests?: number;
  cacheHitPct?: number;
  input?: number;
  output?: number;
};

export type EngineInfo = {
  state: "off" | "starting" | "running" | "error" | string;
  version: string;
  port: number;
  running: boolean;
  enabled: boolean;
  available: boolean;
  error: string;
  entry: string;
  log?: string[];
};

export type EngineStatus = EngineInfo & { stats?: EngineStats | null; bili?: EngineStats | null };

export type Config = {
  workspace: string;
  workspaces?: string[];
  baseUrl: string;
  model: string;
  modelChoices: string[];
  providerModels: Record<string, { model: string; choices: string[] }>;
  providers: Record<string, ProviderConfig>;
  activeProvider: string;
  hasKey: boolean;
  provider: "deepseek" | "openai" | "anthropic" | "compatible";
  providerLabel: string;
  wireModel: string;
  legacyModel: string;
  contextLimit: number;
  contextCustom: boolean;
  thinking: boolean;
  thinkingAuto: boolean;
  thinkingKind: "stream" | "hidden" | "off";
  temperature: number | null;
  maxTokens: number | null;
  effort: Effort | null;
  modelProfiles: Record<string, ModelProfile>;
  efforts: Effort[];
  modelNotes?: string[];
  skills: Record<string, boolean>;
  engine?: "bili" | "local";
  fileOpen?: "builtin" | "system" | "ask";
  theme?: "light" | "runlite";
  engineAvailable?: boolean;
  engineRunning?: boolean;
  engineInfo?: EngineInfo;
  quickIcons: QuickIcon[];
  modePresets: ModePreset[];
  defaultPreset: string;
  drive: Drive;
  verify?: { mode: "off" | "auto" | "command"; command: string };
  /** 每轮改完先问「保留还是回溯」；关掉就是默认保留，不留快照。 */
  edits?: { review: boolean };
  qq?: QqConfig;
  napcat?: NapcatConfig;
  catalog: SkillInfo[];
};

// NapCat（OneBot 11）桥的配置。token / secret 只回「有没有填」，原件不出服务器。
export type QqConfig = {
  enabled: boolean;
  baseUrl: string;
  allow: string[];
  notify: boolean;
  /** QQ 通道专用的落点目录；空着就跟随当前工作区。 */
  workspace: string;
  /** 完全允许：QQ 来的操作不再等审批卡。 */
  autoApprove: boolean;
  /** QQ 通道单独的沙箱档位。 */
  sandbox: { enabled: boolean; timeoutMs: number; outputBytes: number };
  /** 按号分权：owner 拿主工作区、免审批与管理命令，其余白名单号是 member。 */
  users: { id: string; role: "owner" | "member" }[];
  hasToken: boolean;
  hasSecret: boolean;
};

// NapCat 本体的安装与运行状态（服务端探测后回给界面）。
export type NapcatConfig = {
  dir: string;
  account: string;
  qqPath: string;
  autoStart: boolean;
  installed: boolean;
  detectedDir: string;
};

export type NapcatStatus = {
  installed: boolean;
  dir: string;
  qqPath: string;
  launcher: string;
  account: string;
  httpHost: string;
  httpPort: number;
  httpOpen: boolean;
  webuiOpen: boolean;
  webuiPort: number;
  online: boolean | null;
  nickname: string;
  userId: string;
  running: boolean;
};

export type ProbeResult = {
  ok: boolean;
  providerLabel: string;
  wireModel: string;
  legacy: string;
  contextLimit: number;
  thinkingKind: Config["thinkingKind"];
  latencyMs: number;
  sample: string;
};
