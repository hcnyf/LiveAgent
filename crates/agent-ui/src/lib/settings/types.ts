import type { Locale } from "@liveagent/app/i18n/config";
import type { ThinkingLevel } from "@liveagent/ui/lib/models/modelThinking";
import type { WorkspaceProjectGroup } from "@liveagent/ui/lib/workspaceProjectTypes";
import type { ThemeColors } from "../theme/themeColors";

import type { SidebarShortcuts } from "./sidebarShortcuts";

export type ProviderId = "codex" | "claude_code" | "gemini" | "xai" | "deepseek";

/**
 * 供应商用途分类。
 *
 * - `chat`：对话模型供应商，进入模型选择器、失败转移、用量查询等一切对话路径。
 * - `image`：生图模型供应商，**必须排除**在这些路径之外（过滤点见
 *   `buildModelOptions`、失败转移归一化、`CronPromptRunner`、记忆整理等）。
 *
 * 缺省视为 `chat`（旧存档零迁移）。
 */
export type ProviderKind = "chat" | "image";

export type ExecutionMode = "text" | "tools" | "agent-dev";

export type CodexRequestFormat = "openai-completions" | "openai-responses";

export type ReasoningLevel = "off" | ThinkingLevel;

export type McpTransport = "stdio" | "http" | "sse";

/**
 * MCP OAuth 鉴权配置（docs/design/mcp-oauth.md）。缺省 = "none"（现状，静态
 * headers 继续生效）。token 永不落 settings——只存 keychain（Rust 侧），
 * 因此该结构可安全进 Gateway 同步与 WebDAV 备份。
 */
export type McpAuthType = "none" | "oauth";

export type McpAuthConfig = {
  type: McpAuthType;
  /** 覆盖 PRM scopes_supported 的空格分隔 scope 列表。 */
  scope?: string;
  /** 静态 client_id（企业 AS）；缺省走 RFC 7591 动态注册。 */
  clientId?: string;
};

export type McpServerConfig = {
  id: string;
  description?: string;
  docsUrl?: string;
  enabled: boolean;
  transport: McpTransport;
  command: string;
  args: string[];
  url: string;
  env?: Record<string, string>;
  cwd?: string;
  headers?: Record<string, string>;
  timeoutMs: number;
  messageUrl?: string;
  auth?: McpAuthConfig;
};

export type McpSettings = {
  servers: McpServerConfig[];
  selected: string[];
};

export type SkillsSettings = {
  enabled: boolean;
  selected: string[];
};

export type MemoryOrganizerScope = "all" | "global" | "projects" | "current-project";

export type MemoryOrganizerMode = "conservative" | "standard" | "aggressive";

export type MemoryOrganizerFrequency = "none" | "daily" | "weekly";

export type MemoryOrganizerSchedule = {
  frequency: MemoryOrganizerFrequency;
  timeLocal: string;
  weekday?: number;
  timezone: string;
};

export type MemorySettings = {
  organizerModel?: SelectedModel;
  summaryModel?: SelectedModel;
  organizerEnabled: boolean;
  organizerSchedule: MemoryOrganizerSchedule;
  organizerScope: MemoryOrganizerScope;
  organizerMode: MemoryOrganizerMode;
  organizerLastRunAt?: number;
  organizerNextRunAt?: number;
};

export type ChatSidebarSettings = {
  projectsCollapsed: boolean;
  recentCollapsed: boolean;
};

export const RIGHT_DOCK_TOOL_KINDS = ["fileTree", "gitReview", "tunnel", "sshTunnel"] as const;

export type RightDockToolKind = (typeof RIGHT_DOCK_TOOL_KINDS)[number];

export type RightDockTabKind = RightDockToolKind | "terminal" | "backgroundTasks";

export type RightDockToolTab = {
  openedAt: number;
  uiState?: Record<string, unknown>;
};

// Stable id of the derived background-tasks tab (not a RightDockToolKind:
// its existence also derives from the managed-process store at render time).
export const RIGHT_DOCK_BACKGROUND_TASKS_TAB_ID = "background-tasks";

// Cross-client visibility intent for the background-tasks tab. `opened`
// keeps the tab visible with no processes; `dismissedIds` snapshots the
// process ids visible at close time — a process id outside the snapshot
// re-derives the tab on every client.
export type RightDockBackgroundTasksState = {
  opened: boolean;
  dismissedIds: string[];
};

// Persisted dock state is user intent only: terminal tab existence is derived
// from live sessions at render time, so tabOrder may contain session ids that
// are dead or not yet loaded — they are preserved here and lazily collected on
// user gestures once the session list is known.
export type RightDockProjectState = {
  activeTabId?: string;
  tabOrder: string[];
  tools: Partial<Record<RightDockToolKind, RightDockToolTab>>;
  backgroundTasks: RightDockBackgroundTasksState;
  openVersion: number;
  stateVersion: number;
  writerId: string;
  lastUsedAt: number;
};

export type RightDockSettings = {
  width: number;
  projects: Record<string, RightDockProjectState>;
};

export type RightDockFileTreeState = {
  query: string;
  selectedPath: string;
  expandedPaths: string[];
  showHidden: boolean;
  // Reveal nonce: bumped (via bumpRevision) when another surface asks the
  // file tree to reveal selectedPath (expand ancestors + scroll into view).
  // Content refreshes are driven by workspace-activity invalidation, and
  // merge ordering is covered by the project-level stateVersion.
  revision: number;
};

export type RightDockFileTreeStatePatch = Partial<RightDockFileTreeState> & {
  bumpRevision?: boolean;
};

export type FontScaleSettings = {
  sidebar: number;
  chat: number;
  rightDock: number;
};

export type ChatTranscriptSettings = {
  width: number;
};

/**
 * Composer 上下文占用的三档展示样式（docs/design/composer-context-stats-bar.md §4.7）：
 * "statsBar" 只显示卡片下方的会话统计状态栏（含占用读数），用量环不渲染；
 * "both" 状态栏与常显用量环同时显示；
 * "ring" 只显示常显用量环（0% 起），状态栏不渲染。三档都保留 ≥50% 的手动压缩入口。
 */
export type ComposerContextDisplayMode = "statsBar" | "both" | "ring";

export type CustomSettings = {
  sidebarShortcuts: SidebarShortcuts;
  conversationTitleModel?: SelectedModel;
  // AI commit-message generation in the Git review dock. Unset means "follow
  // the current conversation model"; a stored selection whose provider/model
  // is no longer active normalizes back to unset, restoring that fallback.
  commitMessageModel?: SelectedModel;
  // Composer prompt-clarify (澄清提示词). The master switch hides the composer
  // wand button on both surfaces when off. The model override follows the
  // commitMessageModel contract: unset means "follow the current conversation
  // model", and a stored selection whose provider/model is no longer active
  // normalizes back to unset.
  promptClarifyEnabled: boolean;
  promptClarifyModel?: SelectedModel;
  chatSidebar: ChatSidebarSettings;
  chatTranscript: ChatTranscriptSettings;
  rightDock: RightDockSettings;
  composerContextDisplay: ComposerContextDisplayMode;
  // Empty strings select the built-in stacks for each typography role.
  interfaceFontFamily: string;
  chatFontFamily: string;
  codeFontFamily: string;
  fontScale: FontScaleSettings;
};

export type UpdateSettings = {
  includePrereleases: boolean;
  /**
   * 更新方式，缺省 `check`（与既有行为一致：后台定期检查，但下载与安装都要用户点）。
   * - `auto`：后台检查到新版本即自动下载并安装（仍需重启才生效）。
   * - `check`：后台定期检查，不自动下载也不自动安装。
   * - `manual`：不后台检查，只能手动点「检查更新」。
   */
  mode: UpdateMode;
};

/** 软件更新方式：自动更新 / 只检查 / 手动检查。 */
export type UpdateMode = "auto" | "check" | "manual";

export const UPDATE_MODES: readonly UpdateMode[] = ["auto", "check", "manual"];

export const DEFAULT_UPDATE_MODE: UpdateMode = "check";

/**
 * cc-switch style automatic provider failover: an ordered fallback queue of
 * same-vendor *providers* tried when the active model's request fails with a
 * provider-fault-class error, plus circuit breaker knobs mirroring cc-switch's
 * 失败阈值/冷却时间 settings.
 *
 * Failover switches providers, never models (matching cc-switch): the failed
 * request is re-sent to the next provider in the queue with the *same model
 * id* the conversation was using. Providers that don't have that model active
 * are skipped at plan time.
 *
 * Failover is scoped per vendor type (mirroring cc-switch's Claude/Codex/
 * Gemini app tabs): a Claude request only fails over to Claude providers, a
 * Codex request only to Codex providers, never across vendors.
 */
export type ProviderFailoverSettings = {
  enabled: boolean;
  /** Ordered fallback provider ids (P1 → P2 → …), same vendor type only. */
  queue: string[];
  /** Max provider switches per request (attempts = switches + 1). */
  maxSwitches: number;
  /** Consecutive failures before a target's circuit breaker opens. */
  failureThreshold: number;
  /** Seconds an open breaker skips its target before a half-open probe. */
  cooldownSeconds: number;
};

/** Per-vendor failover settings, keyed by the provider tab type. */
export type ModelFailoverSettings = Record<ProviderId, ProviderFailoverSettings>;

export const MODEL_FAILOVER_QUEUE_LIMIT = 8;

export const PROVIDER_FAILOVER_TYPES: readonly ProviderId[] = [
  "claude_code",
  "codex",
  "gemini",
  "xai",
  "deepseek",
];

export const DEFAULT_PROVIDER_FAILOVER_SETTINGS: ProviderFailoverSettings = {
  enabled: false,
  queue: [],
  maxSwitches: 3,
  failureThreshold: 4,
  cooldownSeconds: 60,
};

export function getDefaultModelFailoverSettings(): ModelFailoverSettings {
  return {
    claude_code: { ...DEFAULT_PROVIDER_FAILOVER_SETTINGS },
    codex: { ...DEFAULT_PROVIDER_FAILOVER_SETTINGS },
    gemini: { ...DEFAULT_PROVIDER_FAILOVER_SETTINGS },
    xai: { ...DEFAULT_PROVIDER_FAILOVER_SETTINGS },
    deepseek: { ...DEFAULT_PROVIDER_FAILOVER_SETTINGS },
  };
}

/**
 * Cloudflare 5xx status codes that relays surface when their origin
 * errors. pi-ai's `isRetryableAssistantError` already retries 524; these are
 * the rest of Cloudflare's transient 5xx family (#608). Offered as toggleable
 * presets in the settings UI; the runtime retries any error message that
 * contains the code as a standalone number.
 */
export const RETRYABLE_PRESET_HTTP_STATUS_CODES = [520, 521, 522, 523, 525, 526, 527] as const;

/**
 * User-defined retry-error classification, layered on top of pi-ai's
 * `isRetryableAssistantError`. Lets users decide which errors the stream-retry
 * loop should treat as transient (#608) — preset Cloudflare 5xx toggles plus
 * free-text substrings for relay/gateway wording pi-ai doesn't recognize.
 */
export type RetryErrorSettings = {
  /**
   * HTTP status codes (from `RETRYABLE_PRESET_HTTP_STATUS_CODES`) the user has
   * enabled. Defaults to all presets on so relays self-heal out of the box.
   */
  presetStatusCodes: number[];
  /**
   * Free-text substrings matched case-insensitively against the error message.
   * An error containing any of these is retried. e.g. "SSL handshake failed".
   */
  customPatterns: string[];
};

export const DEFAULT_RETRY_ERROR_SETTINGS: RetryErrorSettings = {
  presetStatusCodes: [...RETRYABLE_PRESET_HTTP_STATUS_CODES],
  customPatterns: [],
};

export type SystemProxyType = "socks5" | "http";

/** 应用代理来源：manual = 手填 host/port（默认，旧存档缺字段即此值）；system = 跟随 OS 代理设置。 */
export type SystemProxyMode = "manual" | "system";

// 系统级出站代理：注入本地 shell 命令 env，并供勾选了 useSystemProxy 的
// 供应商模型请求走代理（代理连接由桌面 Rust 侧完成，凭据不进前端请求）。
export type SystemProxyConfig = {
  enabled: boolean;
  /** 手填地址还是跟随系统（system 模式下 host/port 等字段不参与校验与请求）。 */
  mode: SystemProxyMode;
  type: SystemProxyType;
  host: string;
  port: number;
  username: string;
  password: string;
  passwordConfigured?: boolean;
};

/** 工具审批策略:allow 直接执行、ask 执行前请求用户批准、deny 直接拒绝。 */
export type ToolPolicy = "allow" | "ask" | "deny";

// 命令执行方式(对话框内切换,单一互斥维度):
// - ask:每次带副作用的工具调用都请求用户批准(只读工具不拦)。
// - auto:按工具审批策略直接执行(既有默认行为)。
// - sandbox / sandboxOffline:Bash 与常驻进程在 OS 级沙箱内执行(macOS
//   Seatbelt / Linux bubblewrap / Windows 受限令牌 WRITE_RESTRICTED),写入限
//   工作区+临时目录;offline 变体额外断网。Windows 免管理员双后端:sandbox=受限
//   令牌(只围栏写,读放行);sandboxOffline=AppContainer(WFP 内核级全断网含
//   loopback,默认拒读 ⇒ 系统目录/工作区可读、用户主目录等敏感目录读掩蔽)。
export type CommandSafetyMode = "ask" | "auto" | "sandbox" | "sandboxOffline";

export const COMMAND_SAFETY_MODES: readonly CommandSafetyMode[] = [
  "ask",
  "auto",
  "sandbox",
  "sandboxOffline",
];

// Browser 工具的浏览器接入模式:
// - auto:扩展已连接则用用户日常浏览器(带登录态),否则回退独立 profile。
// - userProfile:只用用户日常浏览器;扩展未连接时报错并引导安装,绝不回退
//   (用户显式要登录态时,静默降级到无登录态的隔离浏览器会造成"看似在操作
//   我的账号实际不是"的误判)。
// - isolated:只用独立 profile 的专用浏览器,即使扩展在线也不碰用户浏览器。
export type BrowserAutomationMode = "auto" | "userProfile" | "isolated";

export const BROWSER_AUTOMATION_MODES: readonly BrowserAutomationMode[] = [
  "auto",
  "userProfile",
  "isolated",
];

export type SystemSettings = {
  executionMode: ExecutionMode;
  workdir: string;
  /**
   * 按规范工具名(内置名 / `mcp_*`)覆盖审批策略;缺省由
   * resolveToolPolicy 按来源推断(内置/mcp=allow、只读工具恒 allow)。
   * 可选:旧快照缺失该字段时视为空表(全部走默认),保证零回归。
   */
  toolPolicies?: Record<string, ToolPolicy>;
  /**
   * 允许 CUA 工具把 LiveAgent 自己当作操作目标。缺省 false。
   *
   * 关闭时（默认）宿主的窗口既不会出现在 cua-driver 的枚举结果里，也不
   * 能被直接寻址——模型操作宿主界面等于能点掉自己的审批弹窗、改写这份
   * 权限设置、或者直接关掉应用。打开它的正当场景只有一个：用 LiveAgent
   * 自动化测试 LiveAgent。实现见 `lib/tools/cuaSelfGuard.ts`。
   */
  cuaAllowSelfTargeting?: boolean;
  commandSafetyMode: CommandSafetyMode;
  /** Browser 工具的浏览器接入模式;缺省 auto(旧快照缺失该字段时同 auto)。 */
  browserAutomationMode: BrowserAutomationMode;
  /**
   * 全局默认时区(IANA 名);"" = 自动跟随桌面端 OS 时区。日程、定时任务与后台日期
   * 计算统一使用。有效值用 `resolveDefaultTimeZone` 求得。
   */
  defaultTimeZone: string;
  /**
   * 只读派生值:桌面后端加载设置时注入的「自动」档时区(桌面 OS 时区)。保存时被
   * 后端忽略;WebUI 借此显示桌面时区而不是浏览器时区。
   */
  resolvedTimeZone?: string;
  workspaceProjects: WorkspaceProject[];
  workspaceProjectGroups: WorkspaceProjectGroup[];
  workspaceProjectOrder?: string[];
  sidebarPinnedOrder?: string[];
  activeWorkspaceProjectId?: string;
  hiddenWorkspaceProjectPaths: string[];
  missingWorkspaceProjectPaths: string[];
  // Archived workspaces (path-keyed, like hidden/missing). Archived rows stay
  // in the merged list but render disabled and can never be active.
  archivedWorkspaceProjectPaths: string[];
  workspaceResourceSettings: Record<string, WorkspaceResourceSettings>;
  /** 子代理角色表（可多个启用）。见 [`SubagentRole`]。 */
  subagentRoles: SubagentRole[];
  /**
   * 后台子代理全部结束后，自动开新一轮让主会话接着处理（默认开）。
   * 关闭后结果仍会写入消息总线，等用户下次发言时由主会话读到。
   */
  autoContinueAfterSubagents?: boolean;
  /**
   * 仅派发模式（默认关）：开启后主会话不注册 Write / Edit / Delete，只能读、派发、
   * 复核，代码改动交给子代理完成。
   */
  delegateOnlyMode?: boolean;
  /**
   * 右侧栏关闭最后一个标签后自动收起（默认开）。
   *
   * 关掉后关标签只留空 dock，侧栏保持展开——空 dock 还能直接点「新建」开新面板。
   */
  autoCollapseRightDock?: boolean;
  systemProxy: SystemProxyConfig;
  /** 会话类系统通知的四项偏好（默认全开）。见 lib/system/notifications.ts。 */
  notifications: NotificationSettings;
  /**
   * 上下文自动压缩触发线：占模型 contextWindow 的百分比（10–99，默认 80）。
   *
   * 它只把触发线**提前**——算法自身的安全线（hard − 余量）仍是上限，见
   * `crates/agent-gui/src/lib/chat/compaction/policy.ts` 的 resolveCompactionLimits。
   */
  autoCompactThresholdPercent?: number;
  /**
   * 运行中的「过程概括条」（`WorkProcessRow`）展开策略。
   *
   * - `active`（默认）：当前进行中的那一段展开，落定后自动收起
   * - `expanded`：默认展开，不自动收起
   * - `collapsed`：默认收起
   *
   * 三档都保留手动点击切换；手动点过之后以手动为准，不再被策略收回。
   */
  workTraceDisclosure?: WorkTraceDisclosure;
};

/** 过程概括条展开策略；见 `system.workTraceDisclosure`。 */
export type WorkTraceDisclosure = "active" | "expanded" | "collapsed";

export const WORK_TRACE_DISCLOSURE_DEFAULT: WorkTraceDisclosure = "active";

/** 上下文自动压缩触发线占比（%）：与 `system.autoCompactThresholdPercent` 同口径。 */
export const AUTO_COMPACT_THRESHOLD_PERCENT_MIN = 10;

export const AUTO_COMPACT_THRESHOLD_PERCENT_MAX = 99;

export const AUTO_COMPACT_THRESHOLD_PERCENT_DEFAULT = 80;

/**
 * 会话类系统通知偏好：
 * - `sessionComplete` / `sessionError` / `permissionRequest` 是三个触发点的单项开关；
 * - `notifyWhenFocused` 是总闸：为 false 时窗口有焦点就一条都不发（含权限请求）。
 */
export type NotificationSettings = {
  sessionComplete: boolean;
  sessionError: boolean;
  permissionRequest: boolean;
  notifyWhenFocused: boolean;
};

export const DEFAULT_NOTIFICATION_SETTINGS: NotificationSettings = {
  sessionComplete: true,
  sessionError: true,
  permissionRequest: true,
  notifyWhenFocused: true,
};

export type WorkspaceResourceSettingsMode = "inherit" | "custom" | "off";

export type ProjectPromptStrategy = "append" | "replace";

export type WorkspaceResourceSettings = {
  mode: WorkspaceResourceSettingsMode;
  skillNames: string[];
  mcpServerIds: string[];
  projectPrompt: string;
  projectPromptStrategy: ProjectPromptStrategy;
  /**
   * 该工作空间是否记录并使用记忆（缺省 true，旧存档零迁移）。
   *
   * 关掉后：不跑记忆抽取、system prompt 也不带记忆索引；MemoryManager 工具仍然
   * 暴露（用户显式说"记住这个"时模型还能写）。会话可以在输入框里临时覆盖，
   * 见 `ConversationRuntimeEntry.memoryEnabled`。
   */
  memoryEnabled: boolean;
  stateVersion: number;
  writerId: string;
  updatedAt: number;
};

export type EffectiveWorkspaceResources = {
  mode: WorkspaceResourceSettingsMode;
  skillsEnabled: boolean;
  skillNames: string[];
  mcpServerIds: string[];
  mcpServers: McpServerConfig[];
};

export type EffectivePromptSettings = {
  globalTemplates: AgentPromptTemplate[];
  globalPrompt: string;
  projectPrompt: string;
  projectPromptStrategy: ProjectPromptStrategy;
  prompt: string;
};

export type WorkspaceProjectKind = "managed" | "folder" | "history";

export type WorkspaceProject = {
  id: string;
  name: string;
  path: string;
  kind: WorkspaceProjectKind;
  worktree?: {
    repositoryPath: string;
    branch?: string;
  };
  createdAt: number;
  updatedAt: number;
  lastConversationAt?: number;
  isPinned?: boolean;
  pinnedAt?: number | null;
};

export type SelectedModel = {
  customProviderId: string;
  model: string;
  /** 会话选择附带的思考设置，随 selectedModelJson 保存在会话历史中。 */
  thinkingEnabled?: boolean;
  reasoning?: ReasoningLevel;
};

export type PromptCacheHintMode = "auto" | "openai-key" | "openrouter-session" | "none";

/**
 * 限额来源：catalog（目录命中）> provider（供应商接口自带声明值）
 * > fallback（兜底猜测）；user 是用户手改，任何时候都不被自动覆盖。
 * 缺失时（旧存档）按 normalizeProviderModelConfig 的迁移推断规则一次性补齐。
 */
export type ModelLimitsSource = "catalog" | "provider" | "fallback" | "user";

/** 两个限额字段；来源按字段独立记录（见 ProviderModelConfig.contextWindowSource）。 */
export type ModelLimitField = "contextWindow" | "maxOutputToken";

/** 忽略用户覆盖后，解析链对某个字段给出的值与命中层。 */
export type ModelAutoLimit = {
  value: number;
  source: Exclude<ModelLimitsSource, "user">;
};

/**
 * 「恢复自动」读取的缓存：归一化/编辑阶段就算好，点击时只读不算，
 * 既不重跑目录匹配，也不发网络请求。仅存在于内存（供应商弹窗状态），
 * 保存前由 stripModelAutoLimits 剥掉，永不落库。
 */
export type ModelAutoLimits = Partial<Record<ModelLimitField, ModelAutoLimit>>;

/** 模型输入模态的合法值全集（运行时校验与类型的单一来源）。 */
export const MODEL_INPUT_MODALITIES = ["text", "image", "pdf"] as const;

/** 模型输入模态；缺省时按 provider 内置规则推断。 */
export type ModelInputModality = (typeof MODEL_INPUT_MODALITIES)[number];

/**
 * 归一化后的输入模态覆盖的规范形态：聊天协议始终发送文本，
 * 因此 "text" 恒在首位，其余按 text → image → pdf 的规范顺序排列；
 * normalizer 只会产出这四种形状。
 */
export type ModelInputModalitiesOverride =
  | ["text"]
  | ["text", "image"]
  | ["text", "pdf"]
  | ["text", "image", "pdf"];

export type ProviderModelConfig = {
  id: string;
  displayName?: string;
  /** /models 元数据；缺失时保持旧设置格式兼容。 */
  ownedBy?: string;
  contextWindow: number;
  maxOutputToken: number;
  /**
   * 两字段来源的聚合值，供 mergeFetchedModels / modelOptions 等既有消费点使用：
   * 任一字段 user → user；两字段同源 → 该来源；混合时取可信度最低者
   * （catalog > provider > fallback）。
   */
  limitsSource?: ModelLimitsSource;
  /**
   * 逐字段来源。只在两字段来源不同时落库；缺失时从 limitsSource 推导
   * （旧记录 user 即两字段都 user）。读取统一走 getModelLimitFieldSource。
   */
  contextWindowSource?: ModelLimitsSource;
  maxOutputTokenSource?: ModelLimitsSource;
  /** 仅内存的「恢复自动」缓存，见 ModelAutoLimits；不得持久化。 */
  autoLimits?: ModelAutoLimits;
  /**
   * 「自定义」模型（持久化，只写 true）：用户手动添加，或某次「获取模型列表」
   * 的返回里没有它（保存后按手动添加对待）。之后某次返回里出现同一 id 时由
   * mergeFetchedModels 清掉，这是唯一自动清除的情形。
   */
  custom?: boolean;
  /**
   * 仅内存：本次「获取模型列表」的返回里没有这个模型。由 mergeFetchedModels
   * 标记，保存前由 stripModelTransientFields 剥掉；归一化不从落库数据读取。
   */
  absentFromList?: boolean;
  /** OpenAI 兼容端点的缓存提示协议；缺失时继承供应商设置。 */
  promptCacheHintMode?: PromptCacheHintMode;
  /**
   * 用户手动的输入模态覆盖（声明）：勾选集合即声明的输入能力，规范顺序
   * text → image → pdf。缺失 = 自动，按 provider 内置启发式推断
   * （白名单/官方已知模型目录）与附件层的官方端点主机名规则决定。
   *
   * 语义边界（不得与"目录完整模态集合"混同）：本字段只表达发送门控，
   * 目录里的 audio/video 等模态不在此列。生效范围是附件发送路径本身——
   * codex/xai/gemini/deepseek 走 `model.input` 门控；`claude_code` 的
   * anthropic 附件路径直接读本声明（图片/PDF 是否原生内联），不再依赖
   * 自定义模型上那个保守的 `input: ["text"]` 占位值。工具结果图片的剥离
   * 口径不由本字段决定（见 piAiAdapter 的 anthropic 分支）。
   *
   * 读取前须经 normalizeInputModalities 归一化。
   */
  inputModalities?: ModelInputModalitiesOverride;
  /**
   * 用户勾选的思考档位（含 "off"）：勾选集合即该模型在会话里可选的档位，
   * 规范顺序同 REASONING_LEVEL_CHOICES（off → minimal → … → max）。
   * 缺失 = 按目录能力推断（读档位时"有勾选用勾选，无勾选回落目录"）。
   * 只影响会话可选项与 UI；请求期仍由目录能力钳制（见 ④-4）。
   */
  thinkingLevels?: ReasoningLevel[];
  /**
   * 默认档：必须属于 thinkingLevels（normalizer 会丢弃不属于者）。
   * 参与 ChatRuntimeControls 的档位解析链（模型桶 → 默认档 → 供应商桶 → 全局）。
   */
  defaultThinkingLevel?: ReasoningLevel;
  /**
   * 允许被「自动调用」选中（子代理 / 代码审查等后台任务从这个列表里挑模型）。
   * 缺失 = 不允许；只有显式勾选并且模型处于启用状态才进候选列表。
   * 一个都没勾时这类任务回落到「当前会话模型」。
   */
  /**
   * 生图模型的默认生成参数（仅 `CustomProvider.kind === "image"` 有意义）。
   * 取值按协议白名单校验，见 `lib/settings/imageGeneration.ts`：
   * codex 的 imageSize 是 `WxH`，gemini 的是宽高比——**刻意不做跨协议统一枚举**。
   * 调用期可临时覆盖（工具参数优先），缺省时按协议默认值回落。
   */
  imageSize?: string;
  /** 生图质量档（codex: low/medium/high/auto；gemini: 1K/2K）。 */
  imageQuality?: string;
  /** 生图默认张数（1..IMAGE_COUNT_MAX）；越界值在归一化时丢弃。 */
  imageCount?: number;
};

export type ChatRuntimeControls = {
  thinkingEnabled: boolean;
  nativeWebSearchEnabled: boolean;
  /** Plan mode:本轮只注入只读工具,经 ExitPlanMode 批准后才进入执行。 */
  planModeEnabled: boolean;
  reasoning: ReasoningLevel;
  reasoningByProvider: Partial<Record<ChatRuntimeReasoningProviderKey, ReasoningLevel>>;
  /**
   * 按模型记忆的思考档位覆盖:供应商桶 → 模型 id → 档位。读取顺序
   * 模型桶 → reasoningByProvider → reasoning(见 resolveChatRuntimeReasoning)。
   * 只被会话里显式的档位选择写入(写时按该模型档位表钳制),因此一个模型
   * 的档位永远不会串到另一个模型——单靠 reasoningByProvider 时, narrow 表
   * 模型会把 wide 表模型选的表外档钳掉并回写,造成「切会话/另一栏被重置」。
   */
  reasoningByModel: Partial<
    Record<ChatRuntimeReasoningProviderKey, Partial<Record<string, ReasoningLevel>>>
  >;
};

export type ChatRuntimeReasoningProviderKey =
  | "claude_code"
  | "codex_openai_responses"
  | "codex_openai_completions"
  | "gemini"
  | "xai"
  | "deepseek";

export type AgentPromptTemplate = {
  id: string;
  name: string;
  description: string;
  prompt: string;
  enabled: boolean;
};

export type SubagentRoleMode = "readonly" | "worktree";

/**
 * 子代理「角色」：一个有名字、有强项、绑定模型的长期身份。
 *
 * 与 [`AgentPromptTemplate`] 的分工：模板只是一段可复用的提示词；角色是"编制内的同事"，
 * 主会话可以按名字点名（`Agent(role: "大肥鱼")`），也可以由强项自动路由。
 */
export type SubagentRole = {
  id: string;
  /** 点名用的显示名，例如「大肥鱼」；Agent 工具的 role 参数接受 id 或这个名字。 */
  name: string;
  /** 一句话职责，进 Agent 工具的 roster 供主模型选择。 */
  description: string;
  /** 强项标签（如 前端/后端/图像），自动路由按它匹配任务。 */
  strengths: string[];
  /** 角色提示词：作为子代理的长期身份（与模板提示词叠加）。 */
  prompt: string;
  /** true = 跟随主会话模型（默认）；false = 用下面的 providerId/model。 */
  followSessionModel: boolean;
  /** `CustomProvider.id`；followSessionModel 时为空。 */
  providerId: string;
  /** 模型名；followSessionModel 时为空。 */
  model: string;
  /** 该角色派发子代理时的默认模式；显式 mode 参数优先。 */
  mode: SubagentRoleMode;
  enabled: boolean;
};

export type SshAuthType = "password" | "privateKey" | "keyboardInteractive";

export type SshProxyType = "socks5" | "http";

export type SshProxyConfig = {
  type: SshProxyType;
  url: string;
  port: number;
  username: string;
  password: string;
  passwordConfigured?: boolean;
  /** 直接复用「系统设置 → 应用代理」（systemProxy）；开启时忽略手动代理字段。 */
  useSystemProxy: boolean;
};

export type SshHostConfig = {
  id: string;
  name: string;
  description: string;
  host: string;
  port: number;
  username: string;
  authType: SshAuthType;
  password: string;
  passwordConfigured?: boolean;
  privateKey: string;
  privateKeyPath: string;
  privateKeyConfigured?: boolean;
  privateKeyPassphrase: string;
  privateKeyPassphraseConfigured?: boolean;
  proxy: SshProxyConfig;
};

export type SshSettings = {
  hosts: SshHostConfig[];
  projectHostAssociations: Record<string, string[]>;
};

export type UsageQueryMode = "coding-plan" | "balance" | "general" | "newapi" | "custom";

export type UsageQueryScripts = Partial<Record<"custom" | "general" | "newapi", string>>;

export type UsageQueryCodingPlanProvider =
  | ""
  | "kimi"
  | "zhipu"
  | "zhipu_team"
  | "minimax"
  | "zenmux"
  | "volcengine";

export type UsageQueryConfig = {
  enabled: boolean;
  mode: UsageQueryMode;
  /** 当前模式的生效脚本(Rust 执行层只读这一个字段)。 */
  script: string;
  /** 每种脚本模式各自的脚本:切换查询方式互不串扰,未填写过的显示模板预设。 */
  scripts: UsageQueryScripts;
  baseUrl: string;
  /** 查询专用 API Key 覆盖(空则回退供应商自身的 apiKey)。 */
  apiKey: string;
  apiKeyConfigured?: boolean;
  accessToken: string;
  accessTokenConfigured?: boolean;
  userId: string;
  accessKeyId: string;
  secretAccessKey: string;
  secretAccessKeyConfigured?: boolean;
  /** Token Plan 供应商(空=按 Base URL 自动检测;智谱团队必须显式选择)。 */
  codingPlanProvider: UsageQueryCodingPlanProvider;
  /** 智谱团队套餐:组织/项目 ID(作为 bigmodel-organization / bigmodel-project 请求头)。 */
  teamOrganizationId: string;
  teamProjectId: string;
  /** 请求超时(秒,2-30)。 */
  timeoutSecs: number;
};

export const USAGE_QUERY_TIMEOUT_MIN_SECS = 2;

export const USAGE_QUERY_TIMEOUT_MAX_SECS = 30;

export const USAGE_QUERY_TIMEOUT_DEFAULT_SECS = 10;

export function getDefaultUsageQueryConfig(): UsageQueryConfig {
  return {
    enabled: false,
    mode: "newapi",
    script: "",
    scripts: {},
    baseUrl: "",
    apiKey: "",
    apiKeyConfigured: false,
    accessToken: "",
    accessTokenConfigured: false,
    userId: "",
    accessKeyId: "",
    secretAccessKey: "",
    secretAccessKeyConfigured: false,
    codingPlanProvider: "",
    teamOrganizationId: "",
    teamProjectId: "",
    timeoutSecs: USAGE_QUERY_TIMEOUT_DEFAULT_SECS,
  };
}

export type CustomProvider = {
  id: string;
  name: string;
  type: ProviderId;
  /**
   * 用途分类；缺省视为 `chat`。**可选而非必填**是有意的：设为必填会连锁触发
   * 多处字面量构造（内置供应商、CCS/Cherry 导入、ProviderModal 保存 payload）
   * 的 TS 报错；而 `normalizeCustomProvider` 恒会补齐该字段，运行时有值。
   */
  kind?: ProviderKind;
  baseUrl: string;
  /** 将 baseUrl 作为最终请求地址，本地反代不再追加协议端点路径。 */
  isFullUrl: boolean;
  /** 可选的模型列表完整地址；留空时从 baseUrl 自动推导。 */
  modelsUrl?: string;
  apiKey: string;
  apiKeyConfigured?: boolean;
  customHeaders?: { key: string; value: string }[];
  models: ProviderModelConfig[];
  modelOrder?: string[];
  activeModels: string[];
  requestFormat?: CodexRequestFormat;
  reasoning: ReasoningLevel;
  promptCachingEnabled: boolean;
  /** OpenAI 兼容端点的缓存提示协议；旧配置由 promptCachingEnabled 迁移。 */
  promptCacheHintMode?: PromptCacheHintMode;
  /** 仅 Anthropic：ephemeral 缓存保留档位；long 在官方 API 上映射为 1h TTL。 */
  promptCacheRetention?: "short" | "long";
  nativeWebSearchEnabled: boolean;
  useSystemProxy: boolean;
  /** 流内重试策略；缺省 = 全局默认行为（等价于 mode:"default"）。 */
  retryPolicy?: ProviderRetryPolicy;
  usageQuery: UsageQueryConfig;
};

/**
 * 供应商级流内重试策略。
 *
 * - default：沿用全局默认（5 次重试，即 DEFAULT_STREAM_RETRY_MAX_ATTEMPTS-1）
 *   ——与未配置等价，归一化时直接省略字段，保证旧配置零迁移；
 * - off：禁用流内重试（不影响跨供应商 failover）；
 * - custom：使用 maxRetries——首次失败后的重试次数，不含首次请求（钳位
 *   1..10；0 次重试请直接选 off）。与重试状态提示"正在重试 (n/m)"的 m
 *   同一口径。
 */
export type ProviderRetryPolicy = { mode: "off" } | { mode: "custom"; maxRetries: number };

export const PROVIDER_RETRY_MAX_RETRIES_LIMITS = {
  min: 1,
  max: 10,
} as const;

/**
 * 全局默认流内重试次数（不含首次请求）的 UI 展示镜像。运行时真源是
 * agent-gui streamRetry.ts 的 DEFAULT_STREAM_RETRY_MAX_ATTEMPTS（总尝试
 * 数 = 重试数 + 1；UI 边界禁止反向依赖）；两者一致性由
 * provider-retry-policy 单测锁定。
 */
export const PROVIDER_RETRY_DEFAULT_MAX_RETRIES = 5;

export type EffectiveTheme = "light" | "dark";

/** 主题背景图：`opacity` 是背景层不透明度（0~1），文字不受影响。 */
export type ThemeBackground = { path: string; opacity: number };

export type Theme = EffectiveTheme | "system";

export type CloseWindowBehavior = "minimize" | "exit";

export const THEME_OPTIONS = ["light", "dark", "system"] as const satisfies readonly Theme[];

export const CLOSE_WINDOW_BEHAVIOR_OPTIONS = [
  "minimize",
  "exit",
] as const satisfies readonly CloseWindowBehavior[];

export type RemoteSettings = {
  enabled: boolean;
  gatewayUrl: string;
  gatewayPort: number;
  token: string;
  agentId: string;
  autoReconnect: boolean;
  heartbeatInterval: number;
  enableWebTerminal: boolean;
  enableWebSshTerminal: boolean;
  enableWebGit: boolean;
  enableWebTunnels: boolean;
};

export type SttProviderId =
  | "tencent_cloud"
  | "volcengine_seed_v3"
  | "aliyun_dashscope"
  | "baidu_cloud";

export type SttProviderSettings = {
  id: SttProviderId;
  configured: boolean;
  websocketUrl: string;
  model: string;
  apiKey: string;
  appId: string;
  secretId: string;
  secretKey: string;
  accessToken: string;
  cluster: string;
  resourceId: string;
  engineModelType: string;
  baiduAppId: string;
  baiduApiKey: string;
  devPid: string;
  /** 一次性清密钥指令；保存端消费后必须移除，不得进入公开快照。 */
  clearSecrets?: boolean;
};

export type SttSettings = {
  enabled: boolean;
  provider: SttProviderId | null;
  providers: Record<SttProviderId, SttProviderSettings>;
  /** 一次性允许仅切换语音输入开关，不因当前供应商未配置而拒绝保存。 */
  allowIncomplete?: boolean;
};

export type AppSettings = {
  system: SystemSettings;
  customProviders: CustomProvider[];
  mcp: McpSettings;
  agents: AgentPromptTemplate[];
  ssh: SshSettings;
  remote: RemoteSettings;
  stt: SttSettings;
  memory: MemorySettings;
  customSettings: CustomSettings;
  modelFailover: ModelFailoverSettings;
  retryErrorSettings: RetryErrorSettings;
  updates: UpdateSettings;
  skills: SkillsSettings;
  chatRuntimeControls: ChatRuntimeControls;
  selectedModel?: SelectedModel;
  theme: Theme;
  /** 自定义前景/背景色与护眼预设（浅/深各一套）；缺失 = 使用内置配色。 */
  themeColors?: ThemeColors;
  /** 全局玻璃拟态的窗口背景图（path 指向 ~/.liveagent/background/ 下的副本）。 */
  themeBackground?: ThemeBackground;
  locale: Locale;
  /** Desktop-only: close title-bar X to hide to tray or exit the application. */
  closeWindowBehavior: CloseWindowBehavior;
};

export const CODEX_REQUEST_FORMAT_LABELS: Record<CodexRequestFormat, string> = {
  "openai-completions": "OpenAI-Completions",
  "openai-responses": "Responses API",
};

export const PROMPT_CACHE_HINT_MODES = [
  "auto",
  "openai-key",
  "openrouter-session",
  "none",
] as const satisfies readonly PromptCacheHintMode[];

export const DEFAULT_CHAT_RUNTIME_CONTROLS: ChatRuntimeControls = {
  thinkingEnabled: true,
  nativeWebSearchEnabled: true,
  planModeEnabled: false,
  reasoning: "high",
  reasoningByProvider: {
    claude_code: "high",
    codex_openai_responses: "high",
    codex_openai_completions: "high",
    gemini: "high",
    xai: "high",
    deepseek: "high",
  },
  reasoningByModel: {},
};

export const DEFAULT_WORKSPACE_PROJECT_ID = "default-project";

export const DEFAULT_WORKSPACE_PROJECT_NAME = "Default Project";
