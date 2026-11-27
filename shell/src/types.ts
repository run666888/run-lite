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
  | "plugins"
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

export type ToolCard = {
  id: string;
  name: string;
  state: "need_approval" | "running" | "done" | "denied" | "error";
  summary: string;
  risk?: "read" | "write";
  detail?: string;
  file?: string;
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
  workspace: string;
  updatedAt: number;
  messages: ChatMessage[];
  plan: PlanStep[];
  context?: ContextView | null;
  warnings?: SessionWarning[];
  lastWarning?: SessionWarning | null;
  goal?: Goal | null;
  subagents?: SubagentRun[];
  todos?: Todo[];
  lastUsage?: TurnUsage | null;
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
};

export type SkillInfo = {
  id: string;
  name: string;
  description: string;
  risk: "read" | "write";
  plugin?: string | null;
};

export type Effort = "none" | "low" | "medium" | "high" | "xhigh" | "max";

export type ModePreset = {
  id: string;
  name: string;
  mode: Mode;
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

export type TurnUsage = {
  prompt: number;
  completion: number;
  total: number;
  cacheHit: number;
  cacheMiss: number;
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

export type Config = {
  workspace: string;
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
  quickIcons: QuickIcon[];
  modePresets: ModePreset[];
  defaultPreset: string;
  catalog: SkillInfo[];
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
