import { detectSystemLocale, normalizeLocale } from "@liveagent/app/i18n/config";
import {
  ANTHROPIC_LONG_CONTEXT_WINDOW,
  ANTHROPIC_STANDARD_CONTEXT_WINDOW,
  hasAnthropicLongContextSuffix,
  isAnthropicAdaptiveModelId,
  resolveAnthropicContextWindow,
  resolveAnthropicKnownModelLimits,
  shouldSendAnthropicLongContextHeader,
} from "@liveagent/ui/lib/models/anthropicContext";
import {
  extractProviderDeclaredLimits,
  getProviderFallbackLimits,
  type ModelLimits,
  normalizeModelLimits,
  resolveModelLimits,
  resolveModelLimitsAcrossProviders,
} from "@liveagent/ui/lib/models/modelCatalog";
import {
  clampThinkingLevelToList,
  resolveModelThinking,
  type ThinkingLevel,
} from "@liveagent/ui/lib/models/modelThinking";
import {
  normalizeApiKey,
  normalizeBaseUrl,
  normalizeModels,
} from "@liveagent/ui/lib/settings/normalize";
import { normalizeFontFamily } from "@liveagent/ui/lib/shared/fontFamily";
import { createUuid } from "@liveagent/ui/lib/shared/id";
import { mergeAlwaysEnabledSkillNames } from "@liveagent/ui/lib/skills/builtin";
import {
  DEFAULT_CHAT_TRANSCRIPT_WIDTH,
  MAX_CHAT_TRANSCRIPT_WIDTH,
  MIN_CHAT_TRANSCRIPT_WIDTH,
} from "@liveagent/ui/lib/transcript-width/transcriptWidthModel";
import { normalizeThemeColors } from "../theme/themeColors";
import {
  isImageGenerationProviderId,
  normalizeImageCount,
  normalizeImageQuality,
  normalizeImageSize,
} from "./imageGeneration";
import { normalizeModelFailoverSettings } from "./modelFailover";
import {
  normalizeChatTranscriptSettings,
  normalizeFontScaleSettings,
  normalizeIntegerInRange,
  normalizePositiveInteger,
  normalizeStringArray,
} from "./normalizers";
import { normalizeRetryErrorSettings } from "./retryError";
import {
  DEFAULT_RIGHT_DOCK_FILE_TREE_STATE,
  normalizeRightDockFileTreeExpandedPaths,
  normalizeRightDockFileTreeSearchQuery,
  normalizeRightDockFileTreeState,
  normalizeRightDockProjectState,
  normalizeRightDockSettings,
  RIGHT_DOCK_SINGLETON_TAB_IDS,
} from "./rightDockNormalization";
import { normalizeSidebarShortcuts } from "./sidebarShortcuts";
import {
  computeNextMemoryOrganizerRunAt,
  normalizeMemoryOrganizerMode,
  normalizeMemoryOrganizerSchedule,
  normalizeMemoryOrganizerScope,
  normalizeOptionalTimestamp,
  normalizeTheme,
} from "./themeAndMemory";
import type {
  AgentPromptTemplate,
  AppSettings,
  BrowserAutomationMode,
  ChatRuntimeControls,
  ChatRuntimeReasoningProviderKey,
  CloseWindowBehavior,
  CodexRequestFormat,
  CommandSafetyMode,
  CustomProvider,
  CustomSettings,
  EffectivePromptSettings,
  EffectiveWorkspaceResources,
  ExecutionMode,
  McpAuthConfig,
  McpServerConfig,
  McpSettings,
  McpTransport,
  MemorySettings,
  ModelAutoLimit,
  ModelAutoLimits,
  ModelInputModalitiesOverride,
  ModelInputModality,
  ModelLimitField,
  ModelLimitsSource,
  NotificationSettings,
  ProjectPromptStrategy,
  PromptCacheHintMode,
  ProviderFailoverSettings,
  ProviderId,
  ProviderKind,
  ProviderModelConfig,
  ProviderRetryPolicy,
  ReasoningLevel,
  RemoteSettings,
  RightDockFileTreeState,
  RightDockFileTreeStatePatch,
  RightDockProjectState,
  RightDockToolKind,
  RightDockToolTab,
  SelectedModel,
  SkillsSettings,
  SshAuthType,
  SshHostConfig,
  SshProxyConfig,
  SshProxyType,
  SshSettings,
  SttProviderId,
  SttProviderSettings,
  SttSettings,
  SubagentRole,
  SystemProxyConfig,
  SystemSettings,
  ToolPolicy,
  UpdateMode,
  UpdateSettings,
  UsageQueryCodingPlanProvider,
  UsageQueryConfig,
  UsageQueryMode,
  UsageQueryScripts,
  WorkspaceResourceSettings,
} from "./types";
import {
  AUTO_COMPACT_THRESHOLD_PERCENT_DEFAULT,
  AUTO_COMPACT_THRESHOLD_PERCENT_MAX,
  AUTO_COMPACT_THRESHOLD_PERCENT_MIN,
  BROWSER_AUTOMATION_MODES,
  COMMAND_SAFETY_MODES,
  DEFAULT_CHAT_RUNTIME_CONTROLS,
  DEFAULT_NOTIFICATION_SETTINGS,
  DEFAULT_UPDATE_MODE,
  getDefaultUsageQueryConfig,
  MODEL_INPUT_MODALITIES,
  PROMPT_CACHE_HINT_MODES,
  PROVIDER_RETRY_MAX_RETRIES_LIMITS,
  RIGHT_DOCK_BACKGROUND_TASKS_TAB_ID,
  RIGHT_DOCK_TOOL_KINDS,
  UPDATE_MODES,
  USAGE_QUERY_TIMEOUT_DEFAULT_SECS,
  USAGE_QUERY_TIMEOUT_MAX_SECS,
  USAGE_QUERY_TIMEOUT_MIN_SECS,
} from "./types";
import {
  assignNormalizedProjectKeyValue,
  normalizeArchivedWorkspaceProjectPaths,
  normalizeHiddenWorkspaceProjectPaths,
  normalizeMissingWorkspaceProjectPaths,
  normalizeRightDockFileTreePath,
  normalizeWorkdir,
  normalizeWorkspaceProjectGroups,
  normalizeWorkspaceProjects,
  normalizeWorkspaceResourceSettings,
  normalizeWorkspaceResourceSettingsEntry,
  workspaceProjectPathKey,
} from "./workspaceProjects";

export { normalizeFontFamily } from "@liveagent/ui/lib/shared/fontFamily";
export type { WorkspaceProjectGroup } from "@liveagent/ui/lib/workspaceProjectTypes";
export type {
  ImageGenerationProviderId,
  ResolvedImageGenerationParams,
} from "./imageGeneration";
export {
  AGNES_IMAGE_RATIOS,
  AGNES_IMAGE_TIERS,
  CODEX_IMAGE_QUALITIES,
  CODEX_IMAGE_SIZES,
  DEFAULT_IMAGE_COUNT,
  defaultImageQuality,
  defaultImageSize,
  GEMINI_IMAGE_ASPECT_RATIOS,
  GEMINI_IMAGE_RESOLUTIONS,
  IMAGE_COUNT_MAX,
  IMAGE_COUNT_MIN,
  IMAGE_GENERATION_PROVIDER_IDS,
  imageQualityOptions,
  imageRatioToCodexSize,
  imageSizeOptions,
  imageTierToCodexQuality,
  imageTierToGeminiSize,
  isAgnesImageEndpoint,
  isImageGenerationProviderId,
  normalizeImageCount,
  normalizeImageQuality,
  normalizeImageRatio,
  normalizeImageSize,
  normalizeImageTier,
  resolveImageGenerationParams,
} from "./imageGeneration";
export {
  hasProviderFailoverConfiguration,
  normalizeModelFailoverSettings,
  normalizeProviderFailoverSettings,
} from "./modelFailover";
export {
  normalizeChatTranscriptSettings,
  normalizeFontScale,
  normalizeFontScaleSettings,
} from "./normalizers";
export { normalizeRetryErrorSettings } from "./retryError";
export {
  DEFAULT_RIGHT_DOCK_FILE_TREE_STATE,
  normalizeRightDockBackgroundTasksState,
  normalizeRightDockFileTreeState,
  normalizeRightDockProjectState,
  normalizeRightDockSettings,
  normalizeRightDockTabOrder,
  RIGHT_DOCK_SINGLETON_TAB_IDS,
  rightDockToolKindForTabId,
} from "./rightDockNormalization";
export {
  computeNextMemoryOrganizerRunAt,
  getDefaultMemoryOrganizerSchedule,
  getNextTheme,
  normalizeTheme,
  rescheduleOrganizerForTimeZone,
  resolveEffectiveTheme,
  subscribeToSystemThemePreference,
} from "./themeAndMemory";
export * from "./types";

import { WORK_TRACE_DISCLOSURE_DEFAULT, type WorkTraceDisclosure } from "./types";

export {
  normalizeArchivedWorkspaceProjectPaths,
  normalizeHiddenWorkspaceProjectPaths,
  normalizeMissingWorkspaceProjectPaths,
  normalizeRightDockFileTreePath,
  normalizeWorkspaceProjectPath,
  normalizeWorkspaceResourceSettings,
  resolveWorkspaceProjects,
  workspaceProjectPathKey,
} from "./workspaceProjects";

export function isThinkingAlwaysOnForModel(
  providerId: ProviderId,
  modelId: string | undefined,
): boolean {
  return resolveModelThinking(providerId, modelId).alwaysOn;
}

// Bounds live with the geometry that enforces them; re-exported here so
// settings consumers keep a single import site.
export { DEFAULT_CHAT_TRANSCRIPT_WIDTH, MAX_CHAT_TRANSCRIPT_WIDTH, MIN_CHAT_TRANSCRIPT_WIDTH };

const CODEX_RESPONSES_SUFFIX = "/responses";
const CODEX_RESPONSE_SUFFIX = "/response";
const CODEX_CHAT_COMPLETIONS_SUFFIX = "/chat/completions";
const DEFAULT_MCP_TIMEOUT_MS = 60_000;

function normalizeThemeBackground(input: unknown): { path: string; opacity: number } | undefined {
  if (!input || typeof input !== "object") return undefined;
  const record = input as { path?: unknown; opacity?: unknown };
  const path = typeof record.path === "string" ? record.path.trim() : "";
  if (!path) return undefined;
  const opacity =
    typeof record.opacity === "number" && Number.isFinite(record.opacity)
      ? Math.min(1, Math.max(0, record.opacity))
      : 0.5;
  return { path, opacity };
}

function normalizeCodexRequestFormat(input: unknown): CodexRequestFormat | undefined {
  switch (input) {
    case "openai-completions":
    case "openai-responses":
      return input;
    default:
      return undefined;
  }
}

function normalizePromptCacheHintMode(input: unknown): PromptCacheHintMode | undefined {
  return PROMPT_CACHE_HINT_MODES.find((mode) => mode === input);
}

function normalizeCodexRouting(
  baseUrlInput: unknown,
  requestFormatInput: unknown,
  isFullUrl = false,
): {
  baseUrl: string;
  requestFormat: CodexRequestFormat;
} {
  let baseUrl = normalizeBaseUrl(typeof baseUrlInput === "string" ? baseUrlInput : "");
  let requestFormat = normalizeCodexRequestFormat(requestFormatInput);
  const lower = baseUrl.toLowerCase();
  let routePath = lower;
  if (isFullUrl) {
    try {
      routePath = new URL(baseUrl).pathname.replace(/\/+$/, "").toLowerCase();
    } catch {
      // URL validation is handled by the request proxy; keep legacy suffix inference here.
    }
  }

  if (routePath.endsWith(CODEX_CHAT_COMPLETIONS_SUFFIX)) {
    if (!isFullUrl) baseUrl = baseUrl.slice(0, -CODEX_CHAT_COMPLETIONS_SUFFIX.length);
    requestFormat ??= "openai-completions";
  } else if (routePath.endsWith(CODEX_RESPONSES_SUFFIX)) {
    if (!isFullUrl) baseUrl = baseUrl.slice(0, -CODEX_RESPONSES_SUFFIX.length);
    requestFormat ??= "openai-responses";
  } else if (routePath.endsWith(CODEX_RESPONSE_SUFFIX)) {
    if (!isFullUrl) baseUrl = baseUrl.slice(0, -CODEX_RESPONSE_SUFFIX.length);
    requestFormat ??= "openai-responses";
  }

  return {
    baseUrl: normalizeBaseUrl(baseUrl),
    requestFormat: requestFormat ?? "openai-responses",
  };
}

export function getBuiltinCustomProviders(): CustomProvider[] {
  return [
    {
      id: "builtin-claude_code",
      name: "Anthropic",
      type: "claude_code",
      baseUrl: "https://api.anthropic.com/v1",
      isFullUrl: false,
      apiKey: "",
      customHeaders: [],
      models: [],
      activeModels: [],
      reasoning: "off",
      promptCachingEnabled: true,
      nativeWebSearchEnabled: true,
      useSystemProxy: false,
      usageQuery: getDefaultUsageQueryConfig(),
    },
    {
      id: "builtin-codex",
      name: "OpenAI",
      type: "codex",
      baseUrl: "https://api.openai.com/v1",
      isFullUrl: false,
      apiKey: "",
      customHeaders: [],
      models: [],
      activeModels: [],
      requestFormat: "openai-responses",
      reasoning: "off",
      promptCachingEnabled: true,
      promptCacheHintMode: "auto",
      nativeWebSearchEnabled: true,
      useSystemProxy: false,
      usageQuery: getDefaultUsageQueryConfig(),
    },
    {
      id: "builtin-gemini",
      name: "Gemini",
      type: "gemini",
      baseUrl: "https://generativelanguage.googleapis.com/v1beta",
      isFullUrl: false,
      apiKey: "",
      customHeaders: [],
      models: [],
      activeModels: [],
      reasoning: "off",
      promptCachingEnabled: false,
      nativeWebSearchEnabled: true,
      useSystemProxy: false,
      usageQuery: getDefaultUsageQueryConfig(),
    },
    {
      id: "builtin-xai",
      name: "Grok",
      type: "xai",
      baseUrl: "https://api.x.ai/v1",
      isFullUrl: false,
      apiKey: "",
      customHeaders: [],
      models: [],
      activeModels: [],
      requestFormat: "openai-responses",
      reasoning: "high",
      promptCachingEnabled: false,
      nativeWebSearchEnabled: true,
      useSystemProxy: false,
      usageQuery: getDefaultUsageQueryConfig(),
    },
    {
      id: "builtin-deepseek",
      name: "DeepSeek",
      type: "deepseek",
      baseUrl: "https://api.deepseek.com",
      isFullUrl: false,
      apiKey: "",
      customHeaders: [],
      models: [],
      activeModels: [],
      reasoning: "high",
      promptCachingEnabled: false,
      nativeWebSearchEnabled: true,
      useSystemProxy: false,
      usageQuery: getDefaultUsageQueryConfig(),
    },
  ];
}

function normalizeExecutionMode(input: unknown): ExecutionMode {
  switch (input) {
    case "text":
    case "tools":
    case "agent-dev":
      return input;
    default:
      return "tools";
  }
}

export function isAgentExecutionMode(mode: ExecutionMode): boolean {
  return mode !== "text";
}

export function isAgentDevMode(mode: ExecutionMode): boolean {
  return mode === "agent-dev";
}

const REASONING_LEVELS: ReasoningLevel[] = ["minimal", "low", "medium", "high", "xhigh", "max"];

/**
 * 档位的规范顺序全集（含 "off"）。表单勾选、默认档下拉与归一化共用同一顺序，
 * 避免同义配置产生持久化差异。
 */
export const REASONING_LEVEL_CHOICES: ReasoningLevel[] = ["off", ...REASONING_LEVELS];

export function normalizeReasoningLevel(input: unknown): ReasoningLevel {
  return typeof input === "string" && (REASONING_LEVELS as string[]).includes(input)
    ? (input as ReasoningLevel)
    : "off";
}

export function normalizeChatRuntimeReasoning(input: unknown): ReasoningLevel {
  return typeof input === "string" && (REASONING_LEVELS as string[]).includes(input)
    ? (input as ReasoningLevel)
    : DEFAULT_CHAT_RUNTIME_CONTROLS.reasoning;
}

const CHAT_RUNTIME_REASONING_PROVIDER_KEYS: ChatRuntimeReasoningProviderKey[] = [
  "claude_code",
  "codex_openai_responses",
  "codex_openai_completions",
  "gemini",
  "xai",
  "deepseek",
];

export function getChatRuntimeReasoningProviderKey(params: {
  providerId?: ProviderId;
  requestFormat?: CodexRequestFormat;
}): ChatRuntimeReasoningProviderKey {
  if (!params.providerId || params.providerId === "claude_code") {
    return "claude_code";
  }
  if (params.providerId === "gemini") {
    return "gemini";
  }
  if (params.providerId === "xai") {
    return "xai";
  }
  if (params.providerId === "deepseek") {
    return "deepseek";
  }
  if (params.providerId === "codex" && params.requestFormat === "openai-completions") {
    return "codex_openai_completions";
  }
  return "codex_openai_responses";
}

function normalizeChatRuntimeReasoningForLevels(
  input: unknown,
  levels: ReasoningLevel[],
): ReasoningLevel {
  if (levels.length === 0) {
    return DEFAULT_CHAT_RUNTIME_CONTROLS.reasoning;
  }
  const reasoning = normalizeChatRuntimeReasoning(input);
  if (levels.includes(reasoning)) return reasoning;
  // 存量档位不在该模型档位表内：先回默认档，默认档也不可用（如单档 toggle
  // 模型、gpt-5.2-chat-latest 只有 medium）时钳到最近档，绝不返回表外档位。
  const fallback = DEFAULT_CHAT_RUNTIME_CONTROLS.reasoning;
  if (levels.includes(fallback)) return fallback;
  const clampSource = (reasoning === "off" ? fallback : reasoning) as ThinkingLevel;
  return clampThinkingLevelToList(clampSource, levels as ThinkingLevel[]) ?? fallback;
}

function normalizeChatRuntimeReasoningByProvider(
  input: unknown,
  fallbackReasoning: ReasoningLevel,
): Partial<Record<ChatRuntimeReasoningProviderKey, ReasoningLevel>> {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const normalized: Partial<Record<ChatRuntimeReasoningProviderKey, ReasoningLevel>> = {
    ...DEFAULT_CHAT_RUNTIME_CONTROLS.reasoningByProvider,
  };
  CHAT_RUNTIME_REASONING_PROVIDER_KEYS.forEach((key) => {
    normalized[key] = normalizeChatRuntimeReasoning(
      Object.hasOwn(obj, key) ? obj[key] : fallbackReasoning,
    );
  });
  return normalized;
}

/**
 * 模型级档位桶的结构化归一:只保留已知供应商 key、非空 model id、合法档位值
 * (含 "off" 的原始串一律视为非法丢弃,与会话写入只落非 off 档位的约定一致)。
 * 空桶不落键,保证存量设置升级后对象保持最小形态。
 */
function normalizeChatRuntimeReasoningByModel(
  input: unknown,
): ChatRuntimeControls["reasoningByModel"] {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const normalized: ChatRuntimeControls["reasoningByModel"] = {};
  for (const key of CHAT_RUNTIME_REASONING_PROVIDER_KEYS) {
    const rawBucket = obj[key];
    if (!rawBucket || typeof rawBucket !== "object") continue;
    const entries: Record<string, ReasoningLevel> = {};
    for (const [rawModelId, rawLevel] of Object.entries(rawBucket as Record<string, unknown>)) {
      const modelId = rawModelId.trim();
      if (
        !modelId ||
        Object.hasOwn(entries, modelId) ||
        typeof rawLevel !== "string" ||
        !(REASONING_LEVELS as string[]).includes(rawLevel)
      ) {
        continue;
      }
      entries[modelId] = rawLevel as ReasoningLevel;
    }
    if (Object.keys(entries).length > 0) {
      normalized[key] = entries;
    }
  }
  return normalized;
}

/**
 * 档位的存储解析顺序:模型桶 → 模型的默认档 → 供应商桶 → 全局默认。供应商桶保留为
 * 「迁移前存量值/供应商级默认」,会话内写入只落模型桶,因此在某模型上改档位永远不会
 * 影响其他模型(旧单桶方案的全部串档路径都从这里切断)。
 *
 * `defaultThinkingLevel` 插在模型桶之后（spec ④-2，行为变更 R3）：未单独给这个模型
 * 选过档位的会话会落到该模型的默认档，而不是供应商桶里那个历史选择。
 */
function resolveChatRuntimeReasoning(
  controls: ChatRuntimeControls,
  key: ChatRuntimeReasoningProviderKey,
  modelId: string | undefined,
  defaultThinkingLevel?: ReasoningLevel,
): ReasoningLevel {
  const trimmedModelId = modelId?.trim();
  if (trimmedModelId) {
    const level = controls.reasoningByModel[key]?.[trimmedModelId];
    if (level) return level;
  }
  if (defaultThinkingLevel) return defaultThinkingLevel;
  return controls.reasoningByProvider[key] ?? controls.reasoning;
}

export function normalizeChatRuntimeControls(input: unknown): ChatRuntimeControls {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const reasoning = normalizeChatRuntimeReasoning(obj.reasoning);
  return {
    thinkingEnabled: obj.thinkingEnabled !== false,
    nativeWebSearchEnabled: obj.nativeWebSearchEnabled !== false,
    // Plan mode 是限制性开关,归一化取向与联网/思考相反:仅显式 true 生效,
    // 旧配置/远端缺失字段一律回落 false,绝不把历史会话意外锁进只读。
    planModeEnabled: obj.planModeEnabled === true,
    reasoning,
    reasoningByProvider: normalizeChatRuntimeReasoningByProvider(
      obj.reasoningByProvider,
      reasoning,
    ),
    reasoningByModel: normalizeChatRuntimeReasoningByModel(obj.reasoningByModel),
  };
}

/**
 * 档位解析的入参：`providerId` 是**协议类型**，可选的 `provider` 是**具体供应商实例**
 * （勾选按实例+模型挂载在 ProviderModelConfig 上，只有实例能查到）。
 */
export type ChatRuntimeReasoningParams = {
  providerId?: ProviderId;
  requestFormat?: CodexRequestFormat;
  modelId?: string;
  /** 给出时其档位勾选优先于目录；缺失则回落目录（覆盖式，见决策 A/J）。 */
  provider?: ReasoningLevelsProvider;
};

/**
 * 档位勾选来源的最小形状：只要求能按模型 id 找到该模型的档位声明。
 * `models` 可缺省——WebUI 的 `ModelProviderSource` 等窄视图类型不带模型列表，
 * 缺省时按"未自定义"处理（回落目录）。
 */
export type ReasoningLevelsProvider = Pick<CustomProvider, "type"> & {
  models?: Pick<ProviderModelConfig, "id" | "thinkingLevels" | "defaultThinkingLevel">[];
};

/**
 * 档位列表的唯一解析入口：**有用户勾选用勾选，无勾选回落目录**。
 * 入参是具体供应商实例而非协议类型，勾选才查得到（按实例 + 模型挂载）。
 */
export function resolveConfiguredThinkingLevels(
  provider: ReasoningLevelsProvider,
  modelId: string | undefined,
): ReasoningLevel[] {
  const trimmedModelId = modelId?.trim();
  return (
    readThinkingDeclaration(provider, trimmedModelId)?.levels ??
    getKnownModelThinkingLevels(provider.type, trimmedModelId)
  );
}

/**
 * 该模型的用户默认档（`defaultThinkingLevel`）；未自定义勾选或未设默认档 → undefined。
 * 只认"默认档 ∈ 勾选集合"的合法组合（normalizer 已保证，这里按同口径读）。
 */
export function resolveConfiguredDefaultThinkingLevel(
  provider: ReasoningLevelsProvider | undefined,
  modelId: string | undefined,
): ReasoningLevel | undefined {
  return readThinkingDeclaration(provider, modelId)?.defaultThinkingLevel;
}

/**
 * 该模型的「默认思考程度」：优先用户设的默认档，否则取 **已勾选集合里最高的一档**
 * （规范顺序是 off → minimal → … → max，所以取末位）。
 *
 * 未自定义档位（没有声明）时返回 undefined —— 表示"交给运行时链路（目录/桶）决定"，
 * 调用方不要在换模型时去改会话设置。这条与 `getModelThinkingLevelsSelection` 的
 * "未自定义就显示目录档位"配套：显示、默认值、运行时三者用同一份口径。
 */
export function resolveEffectiveDefaultThinkingLevel(
  provider: ReasoningLevelsProvider | undefined,
  modelId: string | undefined,
): ReasoningLevel | undefined {
  const declaration = readThinkingDeclaration(provider, modelId);
  if (!declaration) return undefined;
  if (declaration.defaultThinkingLevel) return declaration.defaultThinkingLevel;
  return declaration.levels[declaration.levels.length - 1];
}

/**
 * 切换模型后的会话选择：思考程度回到**新模型的默认档**。
 *
 * `off` 在 UI 上写作 `thinkingEnabled: false`（档位菜单的 off 选项只改开关），所以
 * 换模型时必须把 `thinkingEnabled` 一并清掉——否则旧模型关掉的思考会原样带过去，
 * 新模型若又不允许关闭，就会出现「显示 off + 档位表里没有 off」的非法组合。
 * 同一模型重复点选不清档位，避免把用户手选的档位抹掉。
 */
export function applyModelSwitchSelection(
  previous: SelectedModel | undefined,
  selection: SelectedModel,
  provider: ReasoningLevelsProvider | undefined,
): SelectedModel {
  const sameModel =
    previous?.customProviderId === selection.customProviderId &&
    previous?.model === selection.model;
  const next: SelectedModel = sameModel ? { ...previous, ...selection } : { ...selection };
  if (sameModel) return next;

  const defaultLevel = resolveEffectiveDefaultThinkingLevel(provider, selection.model);
  // 思考默认开着；只有该模型的默认档本身就是 off 时才关掉。这里显式写 true 而不是
  // 省略字段：全局默认可能已被「上一个模型选 off」写成 false，省略会继续沿用 off。
  next.thinkingEnabled = defaultLevel ? defaultLevel !== "off" : true;
  if (defaultLevel) next.reasoning = defaultLevel;
  return next;
}

/**
 * 思考是否不可关闭：**有勾选时由勾选里是否含 "off" 决定**（spec ④-3），
 * 未自定义时回落目录的 `alwaysOn`（含 xai 的 wire 限制）。
 * 注意：请求期仍由目录钳制（`map.off = null`），此处的偏差按决策 K 由设置页标注暴露。
 */
export function resolveConfiguredThinkingAlwaysOn(
  providerId: ProviderId | undefined,
  provider: ReasoningLevelsProvider | undefined,
  modelId: string | undefined,
): boolean {
  const declaredLevels = readThinkingDeclaration(provider, modelId)?.levels;
  if (declaredLevels) return !declaredLevels.includes("off");
  return isThinkingAlwaysOnForModel(providerId ?? "claude_code", modelId);
}

/**
 * 读一个模型的档位声明（已归一化）。非数组 `models`（WebUI 窄视图类型）或模型未
 * 声明勾选时返回 undefined = 按目录推断。
 */
function readThinkingDeclaration(
  provider: ReasoningLevelsProvider | undefined,
  modelId: string | undefined,
): { levels: ReasoningLevel[]; defaultThinkingLevel?: ReasoningLevel } | undefined {
  const trimmedModelId = modelId?.trim();
  if (!provider || !trimmedModelId || !Array.isArray(provider.models)) return undefined;
  const entry = provider.models.find((item) => item.id === trimmedModelId);
  const declaredLevels = normalizeThinkingLevels(entry?.thinkingLevels);
  const defaultThinkingLevel = entry?.defaultThinkingLevel;

  if (declaredLevels) {
    return {
      levels: declaredLevels,
      ...(defaultThinkingLevel && declaredLevels.includes(defaultThinkingLevel)
        ? { defaultThinkingLevel }
        : {}),
    };
  }

  // 只设了默认档、没勾选档位（新增模型时最常见）：视为「沿用目录档位 + 该默认档」。
  // 否则整条声明会被判无效、默认档被丢弃，选中模型后落回全局默认——表现为
  // 「配置里是 max，选中后是 high」。
  if (defaultThinkingLevel) {
    const catalogLevels = getKnownModelThinkingLevels(provider.type, trimmedModelId);
    if (catalogLevels.includes(defaultThinkingLevel)) {
      return { levels: catalogLevels, defaultThinkingLevel };
    }
  }

  return undefined;
}

export function getChatRuntimeReasoningLevelsForProvider(
  params: ChatRuntimeReasoningParams,
): ReasoningLevel[] {
  if (params.provider) return resolveConfiguredThinkingLevels(params.provider, params.modelId);
  return getKnownModelThinkingLevels(params.providerId ?? "claude_code", params.modelId);
}

export function getKnownModelThinkingLevels(
  providerId: ProviderId,
  modelId: string | undefined,
): ReasoningLevel[] {
  return resolveModelThinking(providerId, modelId).levels;
}

/**
 * 纯读路径:按 (供应商类型, 模型) 解析出当前应展示/下发的档位,只推导
 * `reasoning` 展示值,**绝不回写任何桶**。旧实现在这里把钳制结果写回
 * reasoningByProvider 再被 update 持久化——narrow 表模型一碰任何控件就把
 * wide 表模型选的表外档抹掉,是「切会话/另一栏档位被重置」的元凶之一。
 * 桶的迁移与写入只发生在 updateChatRuntimeControlsForProvider。
 */
export function normalizeChatRuntimeControlsForProvider(
  input: unknown,
  params: ChatRuntimeReasoningParams,
): ChatRuntimeControls {
  const controls = normalizeChatRuntimeControls(input);
  const key = getChatRuntimeReasoningProviderKey(params);
  const levels = getChatRuntimeReasoningLevelsForProvider(params);
  const reasoning = normalizeChatRuntimeReasoningForLevels(
    resolveChatRuntimeReasoning(
      controls,
      key,
      params.modelId,
      // 模型桶之后、供应商桶之前：该模型的用户默认档（spec ④-2）。
      resolveConfiguredDefaultThinkingLevel(params.provider, params.modelId),
    ),
    levels,
  );
  return { ...controls, reasoning };
}

/**
 * 会话选择附带的思考设置覆盖全局默认，仅用于派生显示/请求参数，不写回设置。
 * 档位写入该模型在各供应商键下的档位桶，后续按模型档位表钳制。
 */
export function applyConversationThinking(
  input: unknown,
  selection: SelectedModel | undefined,
): ChatRuntimeControls {
  const controls = normalizeChatRuntimeControls(input);
  if (!selection) return controls;
  const { model, thinkingEnabled, reasoning } = selection;
  return {
    ...controls,
    thinkingEnabled: thinkingEnabled ?? controls.thinkingEnabled,
    reasoningByModel: reasoning
      ? Object.fromEntries(
          CHAT_RUNTIME_REASONING_PROVIDER_KEYS.map((key) => [
            key,
            { ...controls.reasoningByModel[key], [model]: reasoning },
          ]),
        )
      : controls.reasoningByModel,
  };
}

/** 思考控件的调整同时保存到会话选择；非思考字段的调整返回 undefined。 */
export function applyThinkingPatchToSelection(
  selection: SelectedModel | undefined,
  current: Pick<ChatRuntimeControls, "thinkingEnabled" | "reasoning">,
  patch: Partial<ChatRuntimeControls>,
): SelectedModel | undefined {
  if (!selection || (patch.thinkingEnabled === undefined && patch.reasoning === undefined)) {
    return undefined;
  }
  return {
    ...selection,
    thinkingEnabled: patch.thinkingEnabled ?? current.thinkingEnabled,
    reasoning: patch.reasoning ?? current.reasoning,
  };
}

export function updateChatRuntimeControlsForProvider(
  input: unknown,
  patch: Partial<ChatRuntimeControls>,
  params: ChatRuntimeReasoningParams,
): ChatRuntimeControls {
  const key = getChatRuntimeReasoningProviderKey(params);
  const levels = getChatRuntimeReasoningLevelsForProvider(params);
  const controls = normalizeChatRuntimeControls({
    ...normalizeChatRuntimeControls(input),
    ...patch,
  });
  if (patch.reasoning === undefined) {
    // 非 reasoning 字段的更新不得触碰任何档位桶(含展示值钳制),否则存储值
    // 会被当前模型的窄表钳平——按模型记忆在「只改联网/Plan 开关」时丢档。
    return controls;
  }
  const reasoning = normalizeChatRuntimeReasoningForLevels(patch.reasoning, levels);
  const trimmedModelId = params.modelId?.trim();
  if (trimmedModelId) {
    // 正常路径:按模型落桶,写时按该模型档位表钳制(菜单只会提供表内档,
    // 这里兜住过期表单/竞态)。供应商桶保持不动,继续充当供应商级默认。
    return {
      ...controls,
      reasoning,
      reasoningByModel: {
        ...controls.reasoningByModel,
        [key]: { ...(controls.reasoningByModel[key] ?? {}), [trimmedModelId]: reasoning },
      },
    };
  }
  // 无 modelId 的极端兜底(会话尚未选定模型):退回旧语义写供应商桶,
  // 保证用户选择不静默丢失。
  return {
    ...controls,
    reasoning,
    reasoningByProvider: { ...controls.reasoningByProvider, [key]: reasoning },
  };
}

/**
 * 清掉某个模型在「按模型桶」里的历史档位。
 *
 * 切换模型时的约定是「档位回到该模型配置的默认档」：只要桶里还留着上次手选的
 * 值，解析就会优先命中桶，切换回来看到的仍是手选值。切换时清掉这一项，解析才会
 * 落到 defaultThinkingLevel（有配置时）。
 */
export function clearModelReasoningSelection(
  input: unknown,
  params: ChatRuntimeReasoningParams,
): ChatRuntimeControls {
  const controls = normalizeChatRuntimeControls(input);
  const key = getChatRuntimeReasoningProviderKey({
    providerId: params.providerId,
    requestFormat: params.requestFormat,
  });
  const trimmedModelId = params.modelId?.trim();
  if (!trimmedModelId) return controls;
  const bucket = controls.reasoningByModel[key];
  if (!bucket || !(trimmedModelId in bucket)) return controls;
  const nextBucket = { ...bucket };
  delete nextBucket[trimmedModelId];
  return {
    ...controls,
    reasoningByModel: { ...controls.reasoningByModel, [key]: nextBucket },
  };
}

function normalizeOptionalText(input: unknown): string {
  return typeof input === "string" ? input.trim() : "";
}

function normalizeRecordStringString(input: unknown): Record<string, string> | undefined {
  if (!input || typeof input !== "object") return undefined;

  const out: Record<string, string> = {};
  for (const [rawKey, rawValue] of Object.entries(input as Record<string, unknown>)) {
    const key = String(rawKey).trim();
    const value = typeof rawValue === "string" ? rawValue.trim() : String(rawValue ?? "").trim();
    if (!key || !value) continue;
    out[key] = value;
  }

  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeMcpTransport(input: unknown): McpTransport {
  if (input === "http" || input === "sse" || input === "stdio") return input;
  return "stdio";
}

/** 工具策略表:丢弃空键与非法值;空表返回 undefined(与"无覆盖"语义一致)。 */
export function normalizeToolPolicies(input: unknown): Record<string, ToolPolicy> | undefined {
  if (!input || typeof input !== "object") return undefined;
  const out: Record<string, ToolPolicy> = {};
  for (const [rawKey, rawValue] of Object.entries(input as Record<string, unknown>)) {
    const key = String(rawKey).trim();
    if (!key) continue;
    if (rawValue === "allow" || rawValue === "ask" || rawValue === "deny") {
      out[key] = rawValue;
    }
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function normalizeMcpSelection(input: unknown, servers: McpServerConfig[]): string[] {
  const valid = new Set(servers.map((server) => server.id).filter(Boolean));
  const out: string[] = [];

  for (const item of normalizeStringArray(input)) {
    if (!valid.has(item)) continue;
    if (out.includes(item)) continue;
    out.push(item);
  }

  return out;
}

function normalizeTimeoutMs(input: unknown): number {
  const numeric =
    typeof input === "number" ? input : typeof input === "string" ? Number(input) : NaN;
  const timeoutMs = Number.isFinite(numeric) ? Math.floor(numeric) : DEFAULT_MCP_TIMEOUT_MS;
  return timeoutMs > 0 ? timeoutMs : DEFAULT_MCP_TIMEOUT_MS;
}

export function normalizeRemoteSettings(input: unknown): RemoteSettings {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  return {
    enabled: obj.enabled === true,
    gatewayUrl: normalizeBaseUrl(typeof obj.gatewayUrl === "string" ? obj.gatewayUrl : ""),
    gatewayPort: normalizeIntegerInRange(obj.gatewayPort, 1, 65_535, 443),
    token: normalizeApiKey(typeof obj.token === "string" ? obj.token : ""),
    agentId: normalizeOptionalText(obj.agentId),
    autoReconnect: obj.autoReconnect !== false,
    heartbeatInterval: normalizePositiveInteger(obj.heartbeatInterval, 30),
    enableWebTerminal: obj.enableWebTerminal === true,
    enableWebSshTerminal: obj.enableWebSshTerminal === true,
    enableWebGit: obj.enableWebGit === true,
    enableWebTunnels: obj.enableWebTunnels === true,
  };
}

export const STT_PROVIDER_IDS: readonly SttProviderId[] = [
  "tencent_cloud",
  "volcengine_seed_v3",
  "aliyun_dashscope",
  "baidu_cloud",
];

function defaultSttProvider(id: SttProviderId): SttProviderSettings {
  const providerDefaults: Partial<SttProviderSettings> =
    id === "aliyun_dashscope"
      ? {
          websocketUrl: "wss://dashscope.aliyuncs.com/api-ws/v1/inference/",
          model: "paraformer-realtime-v2",
        }
      : id === "volcengine_seed_v3"
        ? {
            websocketUrl: "wss://openspeech.bytedance.com/api/v3/sauc/bigmodel_async",
          }
        : id === "baidu_cloud"
          ? { websocketUrl: "wss://vop.baidu.com/realtime_asr" }
          : {};
  return {
    id,
    configured: false,
    websocketUrl: "",
    model: "",
    apiKey: "",
    appId: "",
    secretId: "",
    secretKey: "",
    accessToken: "",
    cluster: "",
    resourceId: "",
    engineModelType: "16k_zh",
    baiduAppId: "",
    baiduApiKey: "",
    devPid: "",
    ...providerDefaults,
  };
}

export function getDefaultSttSettings(): SttSettings {
  return {
    enabled: false,
    provider: null,
    providers: Object.fromEntries(
      STT_PROVIDER_IDS.map((id) => [id, defaultSttProvider(id)]),
    ) as Record<SttProviderId, SttProviderSettings>,
  };
}

export function normalizeSttSettings(input: unknown): SttSettings {
  const defaults = getDefaultSttSettings();
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const provider = STT_PROVIDER_IDS.includes(obj.provider as SttProviderId)
    ? (obj.provider as SttProviderId)
    : null;
  const rawProviders =
    obj.providers && typeof obj.providers === "object"
      ? (obj.providers as Record<string, unknown>)
      : {};
  const providers = Object.fromEntries(
    STT_PROVIDER_IDS.map((id) => {
      const raw =
        rawProviders[id] && typeof rawProviders[id] === "object"
          ? (rawProviders[id] as Record<string, unknown>)
          : {};
      const base = defaults.providers[id];
      const text = (key: string) => (typeof raw[key] === "string" ? raw[key].trim() : "");
      return [
        id,
        {
          ...base,
          configured: raw.configured === true,
          websocketUrl: text("websocketUrl") || base.websocketUrl,
          model:
            text("model") === "paraformer-realtime-8k-v2"
              ? "paraformer-realtime-v2"
              : text("model") || base.model,
          apiKey: text("apiKey"),
          appId: text("appId"),
          secretId: text("secretId"),
          secretKey: text("secretKey"),
          accessToken: text("accessToken"),
          cluster: text("cluster"),
          resourceId: text("resourceId"),
          engineModelType: text("engineModelType") || base.engineModelType,
          baiduAppId: text("baiduAppId"),
          baiduApiKey: text("baiduApiKey"),
          devPid: text("devPid"),
          ...(raw.clearSecrets === true ? { clearSecrets: true } : {}),
        } satisfies SttProviderSettings,
      ];
    }),
  ) as Record<SttProviderId, SttProviderSettings>;
  return {
    enabled: obj.enabled === true,
    provider,
    providers,
    ...(obj.allowIncomplete === true ? { allowIncomplete: true } : {}),
  };
}

function getKnownModelLimits(
  providerId: ProviderId,
  modelId: string | undefined,
  baseUrl?: string,
): Pick<ProviderModelConfig, "contextWindow" | "maxOutputToken"> | undefined {
  const trimmedId = modelId?.trim();
  if (!trimmedId) return undefined;
  // Anthropic 的有效窗口叠加了 1M beta/adaptive 世代的请求侧策略
  // （contextWindow > 200K 即请求侧启用 1M beta 的开关），走策略层回查；
  // 其余供应商直接读目录（数据已在生成期过统一语义规则）。
  if (providerId === "claude_code") {
    return resolveAnthropicKnownModelLimits(trimmedId, baseUrl);
  }
  return resolveModelLimits(providerId, trimmedId);
}

export function getProviderModelDefaults(
  providerId: ProviderId,
  modelId?: string,
  baseUrl?: string,
): Pick<ProviderModelConfig, "contextWindow" | "maxOutputToken"> & {
  source: "catalog" | "fallback";
} {
  const known = getKnownModelLimits(providerId, modelId, baseUrl);
  if (known) return { ...known, source: "catalog" };

  if (
    providerId === "claude_code" &&
    modelId &&
    (hasAnthropicLongContextSuffix(modelId) || isAnthropicAdaptiveModelId(modelId))
  ) {
    return {
      contextWindow:
        hasAnthropicLongContextSuffix(modelId) &&
        baseUrl &&
        !shouldSendAnthropicLongContextHeader(baseUrl)
          ? ANTHROPIC_STANDARD_CONTEXT_WINDOW
          : ANTHROPIC_LONG_CONTEXT_WINDOW,
      maxOutputToken: getProviderFallbackLimits(providerId).maxOutputToken,
      source: "catalog",
    };
  }

  // 中转聚合把别家模型挂在本供应商下（如 Anthropic 兼容中转供 grok）：按 id
  // 跨供应商回查真实限额，避免吃错本供应商兜底值。Anthropic 的 1M/adaptive
  // 窗口策略只约束目录内的 Anthropic 模型，跨供应商命中直接透传目录值。
  const crossProvider = resolveModelLimitsAcrossProviders(modelId);
  if (crossProvider) return { ...crossProvider, source: "catalog" };

  return { ...getProviderFallbackLimits(providerId), source: "fallback" };
}

export function createProviderModelConfig(
  providerId: ProviderId,
  modelId: string,
): ProviderModelConfig {
  const id = modelId.trim();
  const defaults = getProviderModelDefaults(providerId, id);
  return {
    id,
    contextWindow: defaults.contextWindow,
    maxOutputToken: defaults.maxOutputToken,
    limitsSource: defaults.source,
  };
}

const VALID_LIMITS_SOURCES: readonly ModelLimitsSource[] = [
  "catalog",
  "provider",
  "fallback",
  "user",
];

function normalizeLimitsSource(value: unknown): ModelLimitsSource | undefined {
  return typeof value === "string" && (VALID_LIMITS_SOURCES as readonly string[]).includes(value)
    ? (value as ModelLimitsSource)
    : undefined;
}

export const MODEL_LIMIT_FIELDS: readonly ModelLimitField[] = ["contextWindow", "maxOutputToken"];

const MODEL_LIMIT_FIELD_SOURCE_KEYS = {
  contextWindow: "contextWindowSource",
  maxOutputToken: "maxOutputTokenSource",
} as const satisfies Record<ModelLimitField, keyof ProviderModelConfig>;

// 两字段来源不同、且都不是 user 时，聚合取可信度最低者：fallback 是估算，
// provider 是某次接口声明，catalog 是目录命中。
const LIMITS_SOURCE_CONSERVATISM: Record<Exclude<ModelLimitsSource, "user">, number> = {
  catalog: 0,
  provider: 1,
  fallback: 2,
};

/** 逐字段来源 → 聚合 limitsSource：任一 user 即 user；同源取该值；混合取最保守。 */
export function aggregateModelLimitsSource(
  contextWindowSource: ModelLimitsSource | undefined,
  maxOutputTokenSource: ModelLimitsSource | undefined,
): ModelLimitsSource | undefined {
  if (contextWindowSource === "user" || maxOutputTokenSource === "user") return "user";
  if (!contextWindowSource || !maxOutputTokenSource) {
    return contextWindowSource ?? maxOutputTokenSource;
  }
  return LIMITS_SOURCE_CONSERVATISM[contextWindowSource] >=
    LIMITS_SOURCE_CONSERVATISM[maxOutputTokenSource]
    ? contextWindowSource
    : maxOutputTokenSource;
}

/**
 * 读取单个限额字段的来源。逐字段来源缺失（两字段同源或旧记录）时从聚合值
 * 推导：catalog/provider/fallback 两字段同值，user 两字段都 user。
 */
export function getModelLimitFieldSource(
  model: Pick<ProviderModelConfig, "limitsSource" | "contextWindowSource" | "maxOutputTokenSource">,
  field: ModelLimitField,
): ModelLimitsSource | undefined {
  return model[MODEL_LIMIT_FIELD_SOURCE_KEYS[field]] ?? model.limitsSource;
}

/**
 * 写回两字段来源：聚合值总是写；逐字段来源只在两者不同时写（同源时聚合值
 * 已能无损推导，省掉冗余字段，旧记录形状不变）。
 */
export function withModelLimitFieldSources(
  model: ProviderModelConfig,
  contextWindowSource: ModelLimitsSource | undefined,
  maxOutputTokenSource: ModelLimitsSource | undefined,
): ProviderModelConfig {
  const next: ProviderModelConfig = { ...model };
  const aggregate = aggregateModelLimitsSource(contextWindowSource, maxOutputTokenSource);
  if (aggregate) next.limitsSource = aggregate;
  else delete next.limitsSource;
  if (contextWindowSource && maxOutputTokenSource && contextWindowSource !== maxOutputTokenSource) {
    next.contextWindowSource = contextWindowSource;
    next.maxOutputTokenSource = maxOutputTokenSource;
  } else {
    delete next.contextWindowSource;
    delete next.maxOutputTokenSource;
  }
  return next;
}

/**
 * 为缺少「恢复自动」缓存的模型补齐 autoLimits（供应商弹窗里新增/刷新进来的
 * 模型）。非 user 字段的自动值就是它当前命中的那一层，直接取当前值；只有
 * user 字段才需要查一次解析链（目录 → 跨供应商 → 兜底）。补齐发生在模型进入
 * 弹窗状态时，「恢复自动」点击本身只读缓存。
 */
export function ensureModelAutoLimits(
  model: ProviderModelConfig,
  providerId: ProviderId,
): ProviderModelConfig {
  if (model.autoLimits?.contextWindow && model.autoLimits.maxOutputToken) return model;
  let defaults: ReturnType<typeof getProviderModelDefaults> | undefined;
  const autoLimits: ModelAutoLimits = { ...model.autoLimits };
  for (const field of MODEL_LIMIT_FIELDS) {
    if (autoLimits[field]) continue;
    const source = getModelLimitFieldSource(model, field);
    if (source && source !== "user") {
      autoLimits[field] = { value: model[field], source };
      continue;
    }
    defaults ??= getProviderModelDefaults(providerId, model.id);
    autoLimits[field] = { value: defaults[field], source: defaults.source };
  }
  return { ...model, autoLimits };
}

/** autoLimits 只活在内存里：离开供应商弹窗（保存）前剥掉，绝不落库。 */
export function stripModelAutoLimits(model: ProviderModelConfig): ProviderModelConfig {
  if (!("autoLimits" in model)) return model;
  const next = { ...model };
  delete next.autoLimits;
  return next;
}

/**
 * 保存前剥掉全部仅内存字段：autoLimits（「恢复自动」缓存）与 absentFromList
 * （「本次未返回」标记）。custom 等持久化字段原样保留。
 */
export function stripModelTransientFields(model: ProviderModelConfig): ProviderModelConfig {
  const withoutAutoLimits = stripModelAutoLimits(model);
  if (!("absentFromList" in withoutAutoLimits)) return withoutAutoLimits;
  const next = { ...withoutAutoLimits };
  delete next.absentFromList;
  return next;
}

export type NormalizeProviderModelConfigOptions = {
  /**
   * 同时算出仅内存的 autoLimits（「恢复自动」缓存）。只给供应商弹窗用；
   * 设置加载/同步路径不带，保证该字段不会进入持久化数据。
   */
  includeAutoLimits?: boolean;
};

export function normalizeProviderModelConfig(
  input: unknown,
  providerId: ProviderId,
  /**
   * 供应商类别。只有 `"image"` 才保留生图参数——chat 供应商即便用 codex/gemini
   * 协议也不该背着一份永不生效的尺寸/质量配置。缺省 `"chat"`，因此既有调用点
   * 与测试无需改动。
   */
  kind: ProviderKind = "chat",
  options: NormalizeProviderModelConfigOptions = {},
): ProviderModelConfig | null {
  if (typeof input === "string") {
    const id = input.trim();
    if (!id) return null;
    const created = createProviderModelConfig(providerId, id);
    return options.includeAutoLimits ? ensureModelAutoLimits(created, providerId) : created;
  }

  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const id =
    typeof obj.id === "string"
      ? obj.id.trim()
      : typeof obj.model === "string"
        ? obj.model.trim()
        : "";
  if (!id) return null;

  const ownedBy =
    (typeof obj.ownedBy === "string" ? obj.ownedBy.trim() : "") ||
    (typeof obj.owned_by === "string" ? obj.owned_by.trim() : "");

  // 供应商 /v1/models 接口本次响应自带的真实限额（如 OpenRouter 的
  // context_length）直接采信记 provider，不比对存量——这是唯一比落库
  // 目录/兜底值更新鲜的数据源。
  const providerDeclared = extractProviderDeclaredLimits(obj);
  const catalogDefaults = getProviderModelDefaults(providerId, id);

  let limits: ModelLimits;
  let fieldSources: Record<ModelLimitField, ModelLimitsSource>;

  if (providerDeclared) {
    limits = providerDeclared;
    fieldSources = { contextWindow: "provider", maxOutputToken: "provider" };
  } else {
    const storedSource = normalizeLimitsSource(obj.limitsSource);
    const storedContextWindowSource = normalizeLimitsSource(obj.contextWindowSource);
    const storedMaxOutputTokenSource = normalizeLimitsSource(obj.maxOutputTokenSource);
    const rawStoredLimits = {
      contextWindow: normalizePositiveInteger(obj.contextWindow, catalogDefaults.contextWindow),
      maxOutputToken: normalizePositiveInteger(
        obj.maxOutputToken ?? obj.maxTokens,
        catalogDefaults.maxOutputToken,
      ),
    };
    const storedLimits = normalizeModelLimits(rawStoredLimits);
    const hasStoredNumbers =
      obj.contextWindow != null || obj.maxOutputToken != null || obj.maxTokens != null;
    const fallbackPair = getProviderFallbackLimits(providerId);

    // 存量（无任何来源字段）一次性推断：落库值等于当前目录解析结果→
    // catalog；等于当前供应商兜底常量→fallback（多为跨供应商回查上线前落
    // 库的坏默认值，下方按字段重解析会立即修复）；其余→user（无法证明不是
    // 用户手改的，保守当作用户配置）。推断按整对比较，结果同时作用于两字段。
    const resolvedSource: ModelLimitsSource =
      storedSource ??
      (!hasStoredNumbers
        ? catalogDefaults.source
        : storedLimits.contextWindow === catalogDefaults.contextWindow &&
            storedLimits.maxOutputToken === catalogDefaults.maxOutputToken
          ? "catalog"
          : storedLimits.contextWindow === fallbackPair.contextWindow &&
              storedLimits.maxOutputToken === fallbackPair.maxOutputToken
            ? "fallback"
            : "user");

    // 按字段决定是否重解析：catalog/fallback 字段按当前目录/兜底重新解析，
    // 让目录更新自动传导；provider 字段（供应商实时数据只在“刷新模型列表”
    // 那次抓取时存在，加载阶段没有）与 user 字段（永不自动覆盖）保留落库值。
    const resolveField = (
      field: ModelLimitField,
      storedFieldSource: ModelLimitsSource | undefined,
    ): [number, ModelLimitsSource] => {
      const source = storedFieldSource ?? resolvedSource;
      if (source === "catalog" || source === "fallback") {
        return [catalogDefaults[field], catalogDefaults.source];
      }
      return [rawStoredLimits[field], source];
    };
    const [contextWindow, contextWindowSource] = resolveField(
      "contextWindow",
      storedContextWindowSource,
    );
    const [maxOutputToken, maxOutputTokenSource] = resolveField(
      "maxOutputToken",
      storedMaxOutputTokenSource,
    );
    // 退化限额（输出吃满窗口）可能来自坏目录数据落库期、手工配置或字段混源
    // 拼出的组合，读侧统一修复；规则与目录生成期同源（normalizeModelLimits），
    // 对所有来源一视同仁（目录值本身已满足该规则，重解析的整对不受影响）。
    limits = normalizeModelLimits({ contextWindow, maxOutputToken });
    fieldSources = { contextWindow: contextWindowSource, maxOutputToken: maxOutputTokenSource };
  }

  // 「恢复自动」缓存：复用本次已解析的 catalogDefaults，点击时只读不算。
  // provider 字段的自动值就是落库的供应商声明值；catalog/fallback/user 字段
  // 取本次加载的目录/兜底解析结果（user 即「忽略用户覆盖后的解析链结果」）。
  const autoLimitFor = (field: ModelLimitField): ModelAutoLimit =>
    fieldSources[field] === "provider"
      ? { value: limits[field], source: "provider" }
      : { value: catalogDefaults[field], source: catalogDefaults.source };
  const autoLimits: ModelAutoLimits | undefined = options.includeAutoLimits
    ? {
        contextWindow: autoLimitFor("contextWindow"),
        maxOutputToken: autoLimitFor("maxOutputToken"),
      }
    : undefined;

  const promptCacheHintMode =
    providerId === "codex" ? normalizePromptCacheHintMode(obj.promptCacheHintMode) : undefined;
  const inputModalities = normalizeInputModalities(obj.inputModalities);
  const thinkingLevels = normalizeThinkingLevels(obj.thinkingLevels);
  const imageParams = normalizeProviderModelImageParams(obj, providerId, kind);
  // 默认档必须属于勾选集合，否则丢弃（两字段是同一份用户意图的两种视图）。
  const defaultThinkingLevel =
    thinkingLevels &&
    typeof obj.defaultThinkingLevel === "string" &&
    (thinkingLevels as string[]).includes(obj.defaultThinkingLevel)
      ? (obj.defaultThinkingLevel as ReasoningLevel)
      : undefined;
  return {
    id,
    ...(typeof obj.displayName === "string"
      ? { displayName: obj.displayName.trim() }
      : typeof obj.display_name === "string"
        ? { displayName: obj.display_name.trim() }
        : typeof obj.name === "string" && obj.name !== id
          ? { displayName: obj.name.trim() }
          : {}),
    ...(ownedBy ? { ownedBy } : {}),
    contextWindow: limits.contextWindow,
    maxOutputToken: limits.maxOutputToken,
    limitsSource:
      aggregateModelLimitsSource(fieldSources.contextWindow, fieldSources.maxOutputToken) ??
      catalogDefaults.source,
    // 逐字段来源只在两字段不同源时写出（同源时由 limitsSource 无损推导）。
    ...(fieldSources.contextWindow !== fieldSources.maxOutputToken
      ? {
          contextWindowSource: fieldSources.contextWindow,
          maxOutputTokenSource: fieldSources.maxOutputToken,
        }
      : {}),
    ...(autoLimits ? { autoLimits } : {}),
    // 「自定义」标记：只认 true，其它值丢弃；仅内存的 absentFromList 刻意不从落库数据读取。
    ...(obj.custom === true ? { custom: true } : {}),
    ...(promptCacheHintMode ? { promptCacheHintMode } : {}),
    // 用户手动的输入模态声明（勾选集合：文本/图片/PDF）；经
    // normalizeInputModalities 归一化后透传（可能过滤非法值/补齐 text/
    // 重排为规范顺序），合法声明永不被自动删除。
    ...(inputModalities ? { inputModalities } : {}),
    // 用户勾选的思考档位与默认档；两者同进同出（默认档不属于勾选集合时丢弃）
    ...(thinkingLevels ? { thinkingLevels } : {}),
    ...(defaultThinkingLevel ? { defaultThinkingLevel } : {}),
    // 「允许被自动调用」：缺失即不允许，所以只在真值时才写出（旧存档零影响）。
    // 生图默认参数：仅生图供应商、且协议支持生图时才保留（取值按协议白名单校验，
    // 非法值直接丢弃 = 未配置，由调用期回落到协议默认值）。
    ...(imageParams ?? {}),
  };
}

/**
 * 生图默认参数的归一化。返回可直接展开进模型对象的字段片段，或 undefined
 * （无可保留字段）。刻意与 `normalizeProviderModelConfig` 的其它字段分开，
 * 让"仅 image kind + 仅生图协议"这条门控只有一处。
 */
function normalizeProviderModelImageParams(
  obj: Record<string, unknown>,
  providerId: ProviderId,
  kind: ProviderKind,
): Pick<ProviderModelConfig, "imageSize" | "imageQuality" | "imageCount"> | undefined {
  if (kind !== "image" || !isImageGenerationProviderId(providerId)) return undefined;
  const imageSize = normalizeImageSize(providerId, obj.imageSize);
  const imageQuality = normalizeImageQuality(providerId, obj.imageQuality);
  const imageCount = normalizeImageCount(obj.imageCount);
  if (imageSize === undefined && imageQuality === undefined && imageCount === undefined) {
    return undefined;
  }
  return {
    ...(imageSize === undefined ? {} : { imageSize }),
    ...(imageQuality === undefined ? {} : { imageQuality }),
    ...(imageCount === undefined ? {} : { imageCount }),
  };
}

/**
 * 输入模态覆盖的运行时归一化（设置加载与 modelFactory 共用的唯一校验）：
 * - 非数组、空数组、全部非法 -> undefined（等价于“无覆盖，用内置推断”）；
 * - 混合非法项采用“过滤合法项”的容错策略；
 * - 本应用的聊天协议始终发送文本，因此含 "image"/"pdf" 缺 "text" 时自动补齐；
 * - 输出固定为 ["text"] | ["text","image"] | ["text","pdf"] | ["text","image","pdf"]
 *   的规范顺序（text → image → pdf），避免同义配置产生持久化差异。
 */
export function normalizeInputModalities(input: unknown): ModelInputModalitiesOverride | undefined {
  if (!Array.isArray(input)) return undefined;
  const valid = new Set<string>(
    input.filter(
      (item): item is ModelInputModality =>
        typeof item === "string" && (MODEL_INPUT_MODALITIES as readonly string[]).includes(item),
    ),
  );
  if (valid.size === 0) return undefined;
  const hasImage = valid.has("image");
  const hasPdf = valid.has("pdf");
  if (hasImage && hasPdf) return ["text", "image", "pdf"];
  if (hasImage) return ["text", "image"];
  if (hasPdf) return ["text", "pdf"];
  return ["text"];
}
/**
 * 思考档位勾选集合的运行时归一化（设置加载与表单共用的唯一校验）：
 * - 非数组/空数组/全部非法 -> undefined（等价于"未自定义，按目录推断"）；
 * - 过滤非法项与重复项，并重排为 REASONING_LEVEL_CHOICES 的规范顺序（含 "off"）。
 */
export function normalizeThinkingLevels(input: unknown): ReasoningLevel[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const valid = new Set<string>(
    input.filter(
      (item): item is ReasoningLevel =>
        typeof item === "string" && (REASONING_LEVEL_CHOICES as string[]).includes(item),
    ),
  );
  if (valid.size === 0) return undefined;
  return REASONING_LEVEL_CHOICES.filter((level) => valid.has(level));
}

export function normalizeProviderModelConfigs(
  input: unknown,
  providerId: ProviderId,
  kind: ProviderKind = "chat",
  options: NormalizeProviderModelConfigOptions = {},
): ProviderModelConfig[] {
  if (!Array.isArray(input)) return [];

  const out: ProviderModelConfig[] = [];
  const seen = new Set<string>();

  for (const item of input) {
    const normalized = normalizeProviderModelConfig(item, providerId, kind, options);
    if (!normalized || seen.has(normalized.id)) continue;
    seen.add(normalized.id);
    out.push(normalized);
  }

  return out;
}

export function findProviderModelConfig(
  provider: Pick<CustomProvider, "models" | "type"> & { baseUrl?: string },
  modelId: string,
): ProviderModelConfig {
  const normalizedId = modelId.trim();
  const matched = provider.models.find((item) => item.id === normalizedId);
  if (!matched) {
    const defaults = getProviderModelDefaults(provider.type, normalizedId, provider.baseUrl);
    return {
      id: normalizedId,
      contextWindow: defaults.contextWindow,
      maxOutputToken: defaults.maxOutputToken,
      limitsSource: defaults.source,
    };
  }
  if (provider.type !== "claude_code") return matched;
  return {
    ...matched,
    contextWindow: resolveAnthropicContextWindow(
      normalizedId,
      matched.contextWindow,
      provider.baseUrl,
    ),
  };
}

function normalizeProviderId(input: unknown): ProviderId {
  switch (input) {
    case "codex":
    case "gemini":
    case "xai":
    case "deepseek":
      return input;
    default:
      return "claude_code";
  }
}

/**
 * 用途分类归一化：只认显式的 "image"，其余（含缺失、非法值）一律 "chat"。
 * 取向与 type 的默认值不同是刻意的——旧存档没有该字段，必须零迁移地落回对话供应商，
 * 绝不能因为值非法而把某个供应商误判成生图（那会让它从所有对话路径里消失）。
 */
function normalizeProviderKind(input: unknown): ProviderKind {
  return input === "image" ? "image" : "chat";
}

function normalizeProviderName(id: string, input: unknown): string {
  const name = typeof input === "string" && input.trim() ? input.trim() : "未命名供应商";
  if (id === "builtin-claude_code" && name === "Claude Code") return "Anthropic";
  if (id === "builtin-codex" && name === "Codex") return "OpenAI";
  if (id === "builtin-xai" && (name === "xAI" || name === "XAI")) return "Grok";
  return name;
}

function normalizeCustomHeaders(input: unknown): { key: string; value: string }[] {
  if (!Array.isArray(input)) return [];
  return input.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const header = item as Record<string, unknown>;
    const key = typeof header.key === "string" ? header.key.trim() : "";
    if (!key) return [];
    return [{ key, value: typeof header.value === "string" ? header.value : "" }];
  });
}

function normalizeProviderModelOrder(
  input: unknown,
  models: readonly ProviderModelConfig[],
): string[] | undefined {
  if (!Array.isArray(input)) return undefined;
  const validIds = new Set(models.map((model) => model.id));
  const seen = new Set<string>();
  const order: string[] = [];
  for (const id of normalizeStringArray(input)) {
    if (!validIds.has(id) || seen.has(id)) continue;
    seen.add(id);
    order.push(id);
  }
  for (const model of models) {
    if (seen.has(model.id)) continue;
    seen.add(model.id);
    order.push(model.id);
  }
  return order;
}

function normalizeUsageQueryMode(input: unknown): UsageQueryMode {
  switch (input) {
    case "coding-plan":
    case "balance":
    case "general":
    case "custom":
      return input;
    default:
      // 缺省与未知模式统一回退 NewAPI 模板(默认查询方式)。
      return "newapi";
  }
}

function normalizeUsageQueryCodingPlanProvider(input: unknown): UsageQueryCodingPlanProvider {
  switch (input) {
    case "kimi":
    case "zhipu":
    case "zhipu_team":
    case "minimax":
    case "zenmux":
    case "volcengine":
      return input;
    default:
      return "";
  }
}

function normalizeUsageQueryScripts(input: unknown): UsageQueryScripts {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const scripts: UsageQueryScripts = {};
  for (const mode of ["custom", "general", "newapi"] as const) {
    const value = obj[mode];
    if (typeof value === "string" && value.trim()) {
      scripts[mode] = value.trim();
    }
  }
  return scripts;
}

function clampInt(input: unknown, min: number, max: number, fallback: number): number {
  const value = typeof input === "number" && Number.isFinite(input) ? Math.round(input) : fallback;
  return Math.min(max, Math.max(min, value));
}

/** 上下文自动压缩触发线占比：收敛成 [MIN, MAX] 内的整数百分比，非数值回退默认。 */
export function normalizeAutoCompactThresholdPercent(input: unknown): number {
  return clampInt(
    input,
    AUTO_COMPACT_THRESHOLD_PERCENT_MIN,
    AUTO_COMPACT_THRESHOLD_PERCENT_MAX,
    AUTO_COMPACT_THRESHOLD_PERCENT_DEFAULT,
  );
}

/** 过程概括条展开策略：只认三个字面量，其余一律回退默认（`active`）。 */
export function normalizeWorkTraceDisclosure(input: unknown): WorkTraceDisclosure {
  return input === "active" || input === "expanded" || input === "collapsed"
    ? input
    : WORK_TRACE_DISCLOSURE_DEFAULT;
}

function normalizeUsageQueryConfig(input: unknown): UsageQueryConfig {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const apiKey = normalizeApiKey(typeof obj.apiKey === "string" ? obj.apiKey : "");
  const accessToken = normalizeApiKey(typeof obj.accessToken === "string" ? obj.accessToken : "");
  const secretAccessKey = normalizeApiKey(
    typeof obj.secretAccessKey === "string" ? obj.secretAccessKey : "",
  );

  return {
    enabled: obj.enabled === true,
    mode: normalizeUsageQueryMode(obj.mode),
    script: typeof obj.script === "string" ? obj.script.trim() : "",
    scripts: normalizeUsageQueryScripts(obj.scripts),
    baseUrl: normalizeBaseUrl(typeof obj.baseUrl === "string" ? obj.baseUrl : ""),
    apiKey,
    apiKeyConfigured: apiKey.length > 0 || obj.apiKeyConfigured === true,
    accessToken,
    accessTokenConfigured: accessToken.length > 0 || obj.accessTokenConfigured === true,
    userId: typeof obj.userId === "string" ? obj.userId.trim() : "",
    accessKeyId: typeof obj.accessKeyId === "string" ? obj.accessKeyId.trim() : "",
    secretAccessKey,
    secretAccessKeyConfigured: secretAccessKey.length > 0 || obj.secretAccessKeyConfigured === true,
    codingPlanProvider: normalizeUsageQueryCodingPlanProvider(obj.codingPlanProvider),
    teamOrganizationId:
      typeof obj.teamOrganizationId === "string" ? obj.teamOrganizationId.trim() : "",
    teamProjectId: typeof obj.teamProjectId === "string" ? obj.teamProjectId.trim() : "",
    timeoutSecs: clampInt(
      obj.timeoutSecs,
      USAGE_QUERY_TIMEOUT_MIN_SECS,
      USAGE_QUERY_TIMEOUT_MAX_SECS,
      USAGE_QUERY_TIMEOUT_DEFAULT_SECS,
    ),
  };
}

/**
 * 供应商级重试策略归一化。default 态在持久层不落字段（返回 undefined），
 * 保证旧配置零迁移；非法输入（未知 mode、custom 无有效次数）一律视为
 * default。custom 的 maxRetries（不含首次请求的重试次数）钳位 1..10。
 */
export function normalizeProviderRetryPolicy(input: unknown): ProviderRetryPolicy | undefined {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  if (obj.mode === "off") return { mode: "off" };
  if (obj.mode === "custom") {
    const raw = obj.maxRetries;
    if (typeof raw !== "number" || !Number.isFinite(raw)) return undefined;
    return {
      mode: "custom",
      maxRetries: clampInt(
        raw,
        PROVIDER_RETRY_MAX_RETRIES_LIMITS.min,
        PROVIDER_RETRY_MAX_RETRIES_LIMITS.max,
        PROVIDER_RETRY_MAX_RETRIES_LIMITS.min,
      ),
    };
  }
  return undefined;
}

export function normalizeCustomProvider(input: unknown): CustomProvider {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const type = normalizeProviderId(obj.type);
  const isFullUrl = obj.isFullUrl === true;
  const codexRouting =
    type === "codex" || type === "xai"
      ? normalizeCodexRouting(
          obj.baseUrl,
          // xAI / Grok 固定走 Responses；忽略历史配置中的 completions。
          type === "xai" ? "openai-responses" : obj.requestFormat,
          isFullUrl,
        )
      : undefined;
  const models = normalizeProviderModelConfigs(obj.models, type, normalizeProviderKind(obj.kind));
  const modelOrder = normalizeProviderModelOrder(obj.modelOrder, models);
  const validModelIds = new Set(models.map((model) => model.id));
  const apiKey = normalizeApiKey(typeof obj.apiKey === "string" ? obj.apiKey : "");
  const id = typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : createUuid();
  const promptCacheHintMode =
    type === "codex"
      ? (normalizePromptCacheHintMode(obj.promptCacheHintMode) ??
        (obj.promptCachingEnabled === false ? "none" : "auto"))
      : undefined;

  return {
    id,
    name: normalizeProviderName(id, obj.name),
    type,
    // 本函数是**字段白名单式重建**：不在返回值里显式写回，`kind` 会在第一次
    // load/save 往返后被静默丢弃（现象是"功能时好时坏"）。改动此字段时务必同步这里。
    kind: normalizeProviderKind(obj.kind),
    baseUrl: codexRouting
      ? codexRouting.baseUrl
      : normalizeBaseUrl(typeof obj.baseUrl === "string" ? obj.baseUrl : ""),
    isFullUrl,
    ...(type !== "gemini" && typeof obj.modelsUrl === "string" && obj.modelsUrl.trim()
      ? { modelsUrl: obj.modelsUrl.trim() }
      : {}),
    apiKey,
    apiKeyConfigured: apiKey.length > 0 || obj.apiKeyConfigured === true,
    customHeaders: normalizeCustomHeaders(obj.customHeaders),
    models,
    ...(modelOrder ? { modelOrder } : {}),
    activeModels: normalizeModels(normalizeStringArray(obj.activeModels)).filter((modelId) =>
      validModelIds.has(modelId),
    ),
    requestFormat: type === "xai" ? "openai-responses" : codexRouting?.requestFormat,
    reasoning: normalizeReasoningLevel(obj.reasoning),
    // Anthropic 默认开启显式缓存；Codex 的布尔值仅保留旧设置兼容，实际 wire
    // 行为由 promptCacheHintMode 决定。Gemini / xAI / DeepSeek 不使用这里的缓存控制。
    promptCachingEnabled:
      type === "codex"
        ? promptCacheHintMode !== "none"
        : type === "gemini" || type === "xai" || type === "deepseek"
          ? false
          : obj.promptCachingEnabled !== false,
    ...(promptCacheHintMode ? { promptCacheHintMode } : {}),
    ...(type === "claude_code" && obj.promptCacheRetention === "long"
      ? { promptCacheRetention: "long" as const }
      : {}),
    nativeWebSearchEnabled: obj.nativeWebSearchEnabled !== false,
    useSystemProxy: obj.useSystemProxy === true,
    ...((): { retryPolicy?: ProviderRetryPolicy } => {
      const retryPolicy = normalizeProviderRetryPolicy(obj.retryPolicy);
      return retryPolicy ? { retryPolicy } : {};
    })(),
    usageQuery: normalizeUsageQueryConfig(obj.usageQuery),
  };
}

const MAX_SUBAGENT_ROLES = 24;
const MAX_ROLE_STRENGTHS = 12;
const MAX_ROLE_STRENGTH_CHARS = 24;

function normalizeRoleStrengths(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    if (typeof item !== "string") continue;
    const tag = item.trim().slice(0, MAX_ROLE_STRENGTH_CHARS);
    if (!tag) continue;
    const key = tag.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= MAX_ROLE_STRENGTHS) break;
  }
  return out;
}

/**
 * 归一化一个子代理角色。缺字段一律走安全默认：
 * - 没写 `followSessionModel` 视为跟随主会话（不静默指定某个供应商）；
 * - 没写 `mode` 视为只读；
 * - 没写 `enabled` 视为启用（新建即可用）。
 */
export function normalizeSubagentRole(input: unknown): SubagentRole {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const followSessionModel = obj.followSessionModel !== false;
  const mode = obj.mode === "worktree" ? "worktree" : "readonly";
  return {
    id: typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : createUuid(),
    name:
      typeof obj.name === "string" && obj.name.trim() ? obj.name.trim().slice(0, 40) : "未命名角色",
    description: normalizeOptionalText(obj.description),
    strengths: normalizeRoleStrengths(obj.strengths),
    prompt: normalizeOptionalText(obj.prompt),
    followSessionModel,
    providerId: followSessionModel ? "" : normalizeOptionalText(obj.providerId),
    model: followSessionModel ? "" : normalizeOptionalText(obj.model),
    mode,
    enabled: obj.enabled !== false,
  };
}

export function normalizeSubagentRoles(input: unknown): SubagentRole[] {
  if (!Array.isArray(input)) return [];
  const roles: SubagentRole[] = [];
  const seen = new Set<string>();
  for (const item of input) {
    const role = normalizeSubagentRole(item);
    if (seen.has(role.id)) continue;
    seen.add(role.id);
    roles.push(role);
    if (roles.length >= MAX_SUBAGENT_ROLES) break;
  }
  return roles;
}

export function updateDelegateOnlyMode(prev: AppSettings, enabled: boolean): AppSettings {
  return normalizeSettings({
    ...prev,
    system: { ...prev.system, delegateOnlyMode: enabled },
  });
}

export function updateAutoContinueAfterSubagents(prev: AppSettings, enabled: boolean): AppSettings {
  return normalizeSettings({
    ...prev,
    system: { ...prev.system, autoContinueAfterSubagents: enabled },
  });
}

export function updateAutoCollapseRightDock(prev: AppSettings, enabled: boolean): AppSettings {
  return normalizeSettings({
    ...prev,
    system: { ...prev.system, autoCollapseRightDock: enabled },
  });
}

export function updateSubagentRoles(prev: AppSettings, roles: SubagentRole[]): AppSettings {
  return normalizeSettings({
    ...prev,
    system: { ...prev.system, subagentRoles: roles },
  });
}

export function normalizeAgentPromptTemplate(input: unknown): AgentPromptTemplate {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;

  return {
    id: typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : createUuid(),
    name: typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : "未命名模板",
    description: normalizeOptionalText(obj.description),
    prompt: normalizeOptionalText(obj.prompt),
    enabled: obj.enabled === true,
  };
}

function normalizeSshAuthType(input: unknown): SshAuthType {
  switch (input) {
    case "privateKey":
    case "keyboardInteractive":
      return input;
    default:
      return "password";
  }
}

function normalizeSshPort(input: unknown): number {
  const value = typeof input === "number" || typeof input === "string" ? Number(input) : 22;
  if (!Number.isFinite(value)) return 22;
  const port = Math.floor(value);
  return port >= 1 && port <= 65535 ? port : 22;
}

function normalizeSshProxyPort(input: unknown): number {
  const value = typeof input === "number" || typeof input === "string" ? Number(input) : 0;
  if (!Number.isFinite(value)) return 0;
  const port = Math.floor(value);
  return port >= 1 && port <= 65535 ? port : 0;
}

function normalizeSshProxyType(input: unknown): SshProxyType {
  return input === "http" ? "http" : "socks5";
}

export function normalizeSshProxyConfig(input: unknown): SshProxyConfig {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const password = normalizeOptionalText(obj.password);
  return {
    type: normalizeSshProxyType(obj.type),
    url: normalizeOptionalText(obj.url),
    port: normalizeSshProxyPort(obj.port),
    username: typeof obj.username === "string" ? obj.username.trim() : "",
    password,
    passwordConfigured: password.length > 0 || obj.passwordConfigured === true,
    useSystemProxy: obj.useSystemProxy === true,
  };
}

export function normalizeSshHostConfig(input: unknown): SshHostConfig {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const host = typeof obj.host === "string" ? obj.host.trim() : "";
  const name =
    typeof obj.name === "string" && obj.name.trim() ? obj.name.trim() : host || "未命名 SSH";
  const authType = normalizeSshAuthType(obj.authType);
  const password = authType === "keyboardInteractive" ? "" : normalizeOptionalText(obj.password);
  const privateKey =
    authType === "keyboardInteractive" ? "" : normalizeOptionalText(obj.privateKey);
  const privateKeyPath =
    authType === "keyboardInteractive" ? "" : normalizeOptionalText(obj.privateKeyPath);
  const privateKeyPassphrase =
    authType === "keyboardInteractive" ? "" : normalizeOptionalText(obj.privateKeyPassphrase);
  const passwordConfigured =
    authType !== "keyboardInteractive" && (password.length > 0 || obj.passwordConfigured === true);
  const privateKeyConfigured =
    authType !== "keyboardInteractive" &&
    (privateKey.length > 0 || privateKeyPath.length > 0 || obj.privateKeyConfigured === true);
  const privateKeyPassphraseConfigured =
    authType !== "keyboardInteractive" &&
    (privateKeyPassphrase.length > 0 || obj.privateKeyPassphraseConfigured === true);

  return {
    id: typeof obj.id === "string" && obj.id.trim() ? obj.id.trim() : createUuid(),
    name,
    description: normalizeOptionalText(obj.description),
    host,
    port: normalizeSshPort(obj.port),
    username: typeof obj.username === "string" ? obj.username.trim() : "",
    authType,
    password,
    passwordConfigured,
    privateKey,
    privateKeyPath,
    privateKeyConfigured,
    privateKeyPassphrase,
    privateKeyPassphraseConfigured,
    proxy: normalizeSshProxyConfig(obj.proxy),
  };
}

export function normalizeSshSettings(input: unknown): SshSettings {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const sourceHosts = Array.isArray(obj.hosts) ? obj.hosts : [];
  const seenIds = new Set<string>();
  const hosts = sourceHosts.map((host) => {
    const normalized = normalizeSshHostConfig(host);
    if (!seenIds.has(normalized.id)) {
      seenIds.add(normalized.id);
      return normalized;
    }
    const id = createUuid();
    seenIds.add(id);
    return { ...normalized, id };
  });
  const hostIds = new Set(hosts.map((host) => host.id));

  return {
    hosts,
    projectHostAssociations: normalizeSshProjectHostAssociations(
      obj.projectHostAssociations,
      hostIds,
    ),
  };
}

function normalizeSshProjectHostAssociations(
  input: unknown,
  hostIds: ReadonlySet<string>,
): Record<string, string[]> {
  const rawAssociations = (
    input && typeof input === "object" && !Array.isArray(input) ? input : {}
  ) as Record<string, unknown>;
  const associations: Record<string, string[]> = {};
  const canonicalKeys = new Set<string>();
  for (const [pathKey, rawHostIds] of Object.entries(rawAssociations)) {
    if (!Array.isArray(rawHostIds)) continue;
    const ids: string[] = [];
    const seen = new Set<string>();
    for (const rawHostId of rawHostIds) {
      if (typeof rawHostId !== "string") continue;
      const hostId = rawHostId.trim();
      if (!hostId || !hostIds.has(hostId) || seen.has(hostId)) continue;
      seen.add(hostId);
      ids.push(hostId);
      if (ids.length >= 64) break;
    }
    if (ids.length === 0) continue;
    assignNormalizedProjectKeyValue(associations, canonicalKeys, pathKey, ids);
    if (Object.keys(associations).length >= 100) break;
  }
  return associations;
}

export function getDefaultSystemProxyConfig(): SystemProxyConfig {
  return {
    enabled: false,
    mode: "manual",
    type: "http",
    host: "",
    port: 0,
    username: "",
    password: "",
  };
}

export function isValidSystemProxyHost(input: string): boolean {
  const host = input.trim();
  if (!host || /[\s/\\@#?%]/.test(host)) return false;
  const bracketed = host.startsWith("[") && host.endsWith("]");
  const hostForUrl = host.includes(":") && !bracketed ? `[${host}]` : host;
  try {
    const parsed = new URL(`http://${hostForUrl}`);
    return parsed.hostname.length > 0 && parsed.port === "";
  } catch {
    return false;
  }
}

/**
 * 通知偏好归一：四项布尔，缺省/非法一律 `true`（默认全开）。Rust 侧
 * `normalize_notification_settings_value` 同语义。
 */
export function normalizeNotificationSettings(input: unknown): NotificationSettings {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const flag = (key: keyof NotificationSettings) => obj[key] !== false;
  return {
    sessionComplete: flag("sessionComplete"),
    sessionError: flag("sessionError"),
    permissionRequest: flag("permissionRequest"),
    notifyWhenFocused: flag("notifyWhenFocused"),
  };
}

export function normalizeSystemProxyConfig(input: unknown): SystemProxyConfig {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const port = Number(obj.port);
  const password = typeof obj.password === "string" ? obj.password : "";
  return {
    enabled: obj.enabled === true,
    // 旧存档缺 mode → manual（零迁移）；只有显式 mode="system" 才跟随 OS 代理。
    mode: obj.mode === "system" ? "system" : "manual",
    type: obj.type === "socks5" ? "socks5" : "http",
    host: typeof obj.host === "string" ? obj.host.trim() : "",
    port: Number.isInteger(port) && port > 0 && port <= 65535 ? port : 0,
    username: typeof obj.username === "string" ? obj.username.trim() : "",
    password,
    passwordConfigured: password.trim().length > 0 || obj.passwordConfigured === true,
  };
}

/**
 * 命令安全模式归一。
 *
 * - 缺失 / null / 空串:沿用默认 `auto`(全新配置与旧快照的正常形态)。
 * - **存在但无法识别:收敛到最严格的 `ask`**(P2#6)。该设置全部意义在于约束,
 *   未来新增的模式值、回退到旧版本、手改配置的笔误若静默降级成最宽松的非 ask 值,
 *   等于悄悄放宽用户的约束选择;Rust 侧 normalize_command_safety_mode_value 同语义。
 */
export function normalizeCommandSafetyMode(input: unknown): CommandSafetyMode {
  if (input === undefined || input === null) return "auto";
  if (typeof input !== "string") {
    console.warn(`[settings] non-string commandSafetyMode; failing closed to "ask"`, input);
    return "ask";
  }
  const mode = input.trim();
  if (mode === "") return "auto";
  if ((COMMAND_SAFETY_MODES as readonly string[]).includes(mode)) {
    return mode as CommandSafetyMode;
  }
  console.warn(`[settings] unrecognized commandSafetyMode "${mode}"; failing closed to "ask"`);
  return "ask";
}

/**
 * 严格度序:`auto` < `sandbox` < `sandboxOffline` < `ask`(逐次人工放行最严)。
 * 供“取更严格者”的钳制使用,不参与持久化。
 */
const COMMAND_SAFETY_MODE_STRICTNESS: Record<CommandSafetyMode, number> = {
  auto: 0,
  sandbox: 1,
  sandboxOffline: 2,
  ask: 3,
};

/**
 * 取更严格的一方(P3#9)。远端(WebUI / 网关)与排队快照携带的模式只允许“收紧”本地
 * 设置,绝不允许用一份陈旧快照把桌面用户刻意选择的 `sandboxOffline` 放宽成 `auto`
 * —— 桌面端是工具唯一执行处,约束强度不能由远端取值决定。
 */
export function strictestCommandSafetyMode(
  a: CommandSafetyMode,
  b: CommandSafetyMode,
): CommandSafetyMode {
  return COMMAND_SAFETY_MODE_STRICTNESS[a] >= COMMAND_SAFETY_MODE_STRICTNESS[b] ? a : b;
}

/**
 * 浏览器接入模式归一。缺失/空串/未知值一律回 `auto`:该设置是行为选择而非
 * 安全约束(登录态使用与否由 group:browser 审批把关),未知值不需要 fail-closed。
 */
export function normalizeBrowserAutomationMode(input: unknown): BrowserAutomationMode {
  if (typeof input !== "string") return "auto";
  const mode = input.trim();
  return (BROWSER_AUTOMATION_MODES as readonly string[]).includes(mode)
    ? (mode as BrowserAutomationMode)
    : "auto";
}

/** 合法 IANA 时区名(按当前 JS 引擎的 Intl 校验)。 */
function isValidTimeZone(zone: string): boolean {
  try {
    new Intl.DateTimeFormat(undefined, { timeZone: zone });
    return true;
  } catch {
    return false;
  }
}

/** 默认时区归一:非字符串 / 空串 / 非法时区一律回 ""(自动)。 */
export function normalizeDefaultTimeZone(input: unknown): string {
  if (typeof input !== "string") return "";
  const zone = input.trim();
  return zone && isValidTimeZone(zone) ? zone : "";
}

/** 本机 JS 运行时的时区;取不到时回 UTC。 */
function runtimeTimeZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

/**
 * 全局有效时区:手选值 → 后端注入的桌面 OS 时区 → 当前 JS 运行时时区。
 * 与后端 `load_runtime_default_time_zone` 同一优先级。
 */
export function resolveDefaultTimeZone(
  system: Pick<SystemSettings, "defaultTimeZone" | "resolvedTimeZone">,
): string {
  return system.defaultTimeZone || system.resolvedTimeZone || runtimeTimeZone();
}

export function normalizeSystemSettings(input: unknown): SystemSettings {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  return {
    executionMode: normalizeExecutionMode(obj.executionMode),
    workdir: normalizeWorkdir(obj.workdir),
    toolPolicies: normalizeToolPolicies(obj.toolPolicies),
    // 安全侧开关：任何非 true 的值都收敛成 false。
    cuaAllowSelfTargeting: obj.cuaAllowSelfTargeting === true,
    commandSafetyMode: normalizeCommandSafetyMode(obj.commandSafetyMode),
    browserAutomationMode: normalizeBrowserAutomationMode(obj.browserAutomationMode),
    defaultTimeZone: normalizeDefaultTimeZone(obj.defaultTimeZone),
    ...(typeof obj.resolvedTimeZone === "string" && obj.resolvedTimeZone.trim()
      ? { resolvedTimeZone: obj.resolvedTimeZone.trim() }
      : {}),
    workspaceProjects: normalizeWorkspaceProjects(obj.workspaceProjects),
    workspaceProjectGroups: normalizeWorkspaceProjectGroups(obj.workspaceProjectGroups),
    workspaceProjectOrder: [
      ...new Set(normalizeStringArray(obj.workspaceProjectOrder).map(workspaceProjectPathKey)),
    ],
    sidebarPinnedOrder: [...new Set(normalizeStringArray(obj.sidebarPinnedOrder))],
    activeWorkspaceProjectId:
      typeof obj.activeWorkspaceProjectId === "string" && obj.activeWorkspaceProjectId.trim()
        ? obj.activeWorkspaceProjectId.trim()
        : undefined,
    hiddenWorkspaceProjectPaths: normalizeHiddenWorkspaceProjectPaths(
      obj.hiddenWorkspaceProjectPaths,
    ),
    missingWorkspaceProjectPaths: normalizeMissingWorkspaceProjectPaths(
      obj.missingWorkspaceProjectPaths,
    ),
    archivedWorkspaceProjectPaths: normalizeArchivedWorkspaceProjectPaths(
      obj.archivedWorkspaceProjectPaths,
    ),
    workspaceResourceSettings: normalizeWorkspaceResourceSettings(obj.workspaceResourceSettings),
    subagentRoles: normalizeSubagentRoles(obj.subagentRoles),
    autoContinueAfterSubagents: obj.autoContinueAfterSubagents !== false,
    delegateOnlyMode: obj.delegateOnlyMode === true,
    autoCollapseRightDock: obj.autoCollapseRightDock !== false,
    systemProxy: normalizeSystemProxyConfig(obj.systemProxy),
    notifications: normalizeNotificationSettings(obj.notifications),
    autoCompactThresholdPercent: normalizeAutoCompactThresholdPercent(
      obj.autoCompactThresholdPercent,
    ),
    workTraceDisclosure: normalizeWorkTraceDisclosure(obj.workTraceDisclosure),
  };
}

function normalizeMcpAuthConfig(input: unknown): McpAuthConfig | undefined {
  if (!input || typeof input !== "object") return undefined;
  const obj = input as Record<string, unknown>;
  if (obj.type !== "oauth") return undefined; // "none"/未知值 = 现状，不存壳对象
  const scope = typeof obj.scope === "string" ? obj.scope.trim() : "";
  const clientId = typeof obj.clientId === "string" ? obj.clientId.trim() : "";
  return {
    type: "oauth",
    ...(scope ? { scope } : {}),
    ...(clientId ? { clientId } : {}),
  };
}

export function normalizeMcpServerConfig(input: unknown): McpServerConfig {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const id = typeof obj.id === "string" ? obj.id.trim() : "";
  const description = typeof obj.description === "string" ? obj.description.trim() : "";
  const docsUrl = typeof obj.docsUrl === "string" ? obj.docsUrl.trim() : "";
  const cwd = typeof obj.cwd === "string" ? obj.cwd.trim() : "";
  const messageUrl = typeof obj.messageUrl === "string" ? obj.messageUrl.trim() : "";
  const auth = normalizeMcpAuthConfig(obj.auth);

  return {
    id,
    ...(description ? { description } : {}),
    ...(docsUrl ? { docsUrl } : {}),
    enabled: Boolean(obj.enabled),
    transport: normalizeMcpTransport(obj.transport),
    command: typeof obj.command === "string" ? obj.command.trim() : "",
    args: normalizeStringArray(obj.args),
    url: typeof obj.url === "string" ? obj.url.trim() : "",
    env: normalizeRecordStringString(obj.env),
    cwd: cwd || undefined,
    headers: normalizeRecordStringString(obj.headers),
    timeoutMs: normalizeTimeoutMs(obj.timeoutMs),
    messageUrl: messageUrl || undefined,
    ...(auth ? { auth } : {}),
  };
}

export function normalizeMcpSettings(input: unknown): McpSettings {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const servers = Array.isArray(obj.servers)
    ? obj.servers.map((server) => normalizeMcpServerConfig(server))
    : [];

  return {
    servers,
    selected: normalizeMcpSelection(obj.selected, servers),
  };
}

export function normalizeAgentPromptTemplates(input: unknown): AgentPromptTemplate[] {
  if (!Array.isArray(input)) return [];
  let hasEnabled = false;
  return input.map((template) => {
    const normalized = normalizeAgentPromptTemplate(template);
    if (!normalized.enabled) return normalized;
    if (hasEnabled) return { ...normalized, enabled: false };
    hasEnabled = true;
    return normalized;
  });
}

export function normalizeSkillsSettings(input: unknown): SkillsSettings {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  return {
    enabled: obj.enabled !== false,
    selected: mergeAlwaysEnabledSkillNames(normalizeStringArray(obj.selected)),
  };
}

export function normalizeSelectedModel(input: unknown): SelectedModel | undefined {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const customProviderId =
    typeof obj.customProviderId === "string" ? obj.customProviderId.trim() : "";
  const model = typeof obj.model === "string" ? obj.model.trim() : "";

  if (!customProviderId || !model) return undefined;
  return {
    customProviderId,
    model,
    ...(typeof obj.thinkingEnabled === "boolean" ? { thinkingEnabled: obj.thinkingEnabled } : {}),
    ...(typeof obj.reasoning === "string" && (REASONING_LEVELS as string[]).includes(obj.reasoning)
      ? { reasoning: obj.reasoning as ReasoningLevel }
      : {}),
  };
}

export function parseSelectedModelJson(json: string | null | undefined): SelectedModel | undefined {
  if (!json?.trim()) return undefined;
  try {
    return normalizeSelectedModel(JSON.parse(json));
  } catch {
    return undefined;
  }
}

export function serializeSelectedModelJson(
  selectedModel: SelectedModel | undefined,
): string | undefined {
  const normalized = normalizeSelectedModel(selectedModel);
  return normalized ? JSON.stringify(normalized) : undefined;
}

export function normalizeCloseWindowBehavior(input: unknown): CloseWindowBehavior {
  return input === "exit" ? "exit" : "minimize";
}

export function normalizeSelectedModelForProviders(
  selectedModel: SelectedModel | undefined,
  customProviders: CustomProvider[],
): SelectedModel | undefined {
  if (!selectedModel) {
    return undefined;
  }

  const provider = customProviders.find((item) => item.id === selectedModel.customProviderId);
  if (!provider) {
    return undefined;
  }

  return provider.activeModels.includes(selectedModel.model) ? selectedModel : undefined;
}

export function normalizeMemorySettings(
  input: unknown,
  customProviders: CustomProvider[],
): MemorySettings {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const organizerModel = normalizeSelectedModelForProviders(
    normalizeSelectedModel(obj.organizerModel),
    customProviders,
  );
  const organizerSchedule = normalizeMemoryOrganizerSchedule(obj.organizerSchedule);
  const organizerEnabled =
    obj.organizerEnabled === true &&
    Boolean(organizerModel) &&
    organizerSchedule.frequency !== "none";
  const organizerNextRunAt = organizerEnabled
    ? (normalizeOptionalTimestamp(obj.organizerNextRunAt) ??
      computeNextMemoryOrganizerRunAt(organizerSchedule) ??
      undefined)
    : undefined;
  return {
    organizerModel,
    summaryModel: normalizeSelectedModelForProviders(
      normalizeSelectedModel(obj.summaryModel),
      customProviders,
    ),
    organizerEnabled,
    organizerSchedule,
    organizerScope: normalizeMemoryOrganizerScope(obj.organizerScope),
    organizerMode: normalizeMemoryOrganizerMode(obj.organizerMode),
    organizerLastRunAt: normalizeOptionalTimestamp(obj.organizerLastRunAt),
    organizerNextRunAt,
  };
}

export function normalizeCustomSettings(
  input: unknown,
  customProviders: CustomProvider[],
): CustomSettings {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const chatSidebar = (
    obj.chatSidebar && typeof obj.chatSidebar === "object" ? obj.chatSidebar : {}
  ) as Record<string, unknown>;
  return {
    conversationTitleModel: normalizeSelectedModelForProviders(
      normalizeSelectedModel(obj.conversationTitleModel),
      customProviders,
    ),
    commitMessageModel: normalizeSelectedModelForProviders(
      normalizeSelectedModel(obj.commitMessageModel),
      customProviders,
    ),
    // 缺省开启：老配置无此字段时保持澄清按钮可见（与上线前行为一致）。
    promptClarifyEnabled: obj.promptClarifyEnabled !== false,
    promptClarifyModel: normalizeSelectedModelForProviders(
      normalizeSelectedModel(obj.promptClarifyModel),
      customProviders,
    ),
    chatSidebar: {
      projectsCollapsed: chatSidebar.projectsCollapsed === true,
      recentCollapsed: chatSidebar.recentCollapsed === true,
    },
    sidebarShortcuts: normalizeSidebarShortcuts(obj.sidebarShortcuts),
    chatTranscript: normalizeChatTranscriptSettings(obj.chatTranscript),
    rightDock: normalizeRightDockSettings(obj.rightDock),
    // 三档枚举：历史配置无此字段或值不合法（含曾设想过的 "auto"）一律落回默认的统计状态栏。
    composerContextDisplay:
      obj.composerContextDisplay === "ring" || obj.composerContextDisplay === "both"
        ? obj.composerContextDisplay
        : "statsBar",
    // fontFamily was the single pre-split preference. Read it only to migrate
    // saved local settings into the new interface-specific field.
    interfaceFontFamily: normalizeFontFamily(obj.interfaceFontFamily ?? obj.fontFamily),
    chatFontFamily: normalizeFontFamily(obj.chatFontFamily),
    codeFontFamily: normalizeFontFamily(obj.codeFontFamily),
    fontScale: normalizeFontScaleSettings(obj.fontScale),
  };
}

export function normalizeUpdateSettings(input: unknown): UpdateSettings {
  const obj = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  return {
    includePrereleases: obj.includePrereleases === true,
    mode: normalizeUpdateMode(obj.mode),
  };
}

/** 未知 / 缺失的更新方式一律收敛到默认 `check`（旧存档零迁移）。 */
export function normalizeUpdateMode(input: unknown): UpdateMode {
  return typeof input === "string" && (UPDATE_MODES as readonly string[]).includes(input)
    ? (input as UpdateMode)
    : DEFAULT_UPDATE_MODE;
}

export function getDefaultSettings(): AppSettings {
  const customProviders = getBuiltinCustomProviders();
  return {
    system: {
      executionMode: "tools",
      workdir: "",
      commandSafetyMode: "auto",
      browserAutomationMode: "auto",
      defaultTimeZone: "",
      workspaceProjects: [],
      workspaceProjectGroups: [],
      activeWorkspaceProjectId: undefined,
      hiddenWorkspaceProjectPaths: [],
      missingWorkspaceProjectPaths: [],
      archivedWorkspaceProjectPaths: [],
      workspaceProjectOrder: [],
      sidebarPinnedOrder: [],
      workspaceResourceSettings: {},
      subagentRoles: [],
      autoContinueAfterSubagents: true,
      delegateOnlyMode: false,
      autoCollapseRightDock: true,
      systemProxy: getDefaultSystemProxyConfig(),
      notifications: { ...DEFAULT_NOTIFICATION_SETTINGS },
      autoCompactThresholdPercent: AUTO_COMPACT_THRESHOLD_PERCENT_DEFAULT,
      workTraceDisclosure: WORK_TRACE_DISCLOSURE_DEFAULT,
    },
    customProviders,
    mcp: {
      servers: [],
      selected: [],
    },
    agents: [],
    ssh: {
      hosts: [],
      projectHostAssociations: {},
    },
    remote: {
      enabled: false,
      gatewayUrl: "",
      gatewayPort: 443,
      token: "",
      agentId: "",
      autoReconnect: true,
      heartbeatInterval: 30,
      enableWebTerminal: false,
      enableWebSshTerminal: false,
      enableWebGit: false,
      enableWebTunnels: false,
    },
    stt: getDefaultSttSettings(),
    memory: normalizeMemorySettings({}, customProviders),
    customSettings: normalizeCustomSettings({}, customProviders),
    modelFailover: normalizeModelFailoverSettings({}, customProviders),
    retryErrorSettings: normalizeRetryErrorSettings({}),
    updates: normalizeUpdateSettings({}),
    skills: {
      enabled: true,
      selected: mergeAlwaysEnabledSkillNames([]),
    },
    chatRuntimeControls: DEFAULT_CHAT_RUNTIME_CONTROLS,
    selectedModel: undefined,
    theme: "light",
    locale: detectSystemLocale(),
    closeWindowBehavior: "minimize",
  };
}

export function normalizeSettings(input?: Partial<AppSettings> | null): AppSettings {
  const defaults = getDefaultSettings();
  const obj = (input && typeof input === "object" ? input : {}) as Partial<AppSettings>;
  const customProviders = Array.isArray(obj.customProviders)
    ? obj.customProviders.map((provider) => normalizeCustomProvider(provider))
    : defaults.customProviders;
  const selectedModel = normalizeSelectedModelForProviders(
    normalizeSelectedModel(obj.selectedModel),
    customProviders,
  );
  const locale = Object.hasOwn(obj, "locale") ? obj.locale : defaults.locale;

  return {
    system: normalizeSystemSettings(obj.system ?? defaults.system),
    customProviders,
    mcp: normalizeMcpSettings(obj.mcp ?? defaults.mcp),
    agents: normalizeAgentPromptTemplates(obj.agents ?? defaults.agents),
    ssh: normalizeSshSettings(obj.ssh ?? defaults.ssh),
    remote: normalizeRemoteSettings(obj.remote ?? defaults.remote),
    stt: normalizeSttSettings(obj.stt ?? defaults.stt),
    memory: normalizeMemorySettings(obj.memory ?? defaults.memory, customProviders),
    customSettings: normalizeCustomSettings(
      obj.customSettings ?? defaults.customSettings,
      customProviders,
    ),
    modelFailover: normalizeModelFailoverSettings(
      obj.modelFailover ?? defaults.modelFailover,
      customProviders,
    ),
    retryErrorSettings: normalizeRetryErrorSettings(
      obj.retryErrorSettings ?? defaults.retryErrorSettings,
    ),
    updates: normalizeUpdateSettings(obj.updates ?? defaults.updates),
    skills: normalizeSkillsSettings(obj.skills ?? defaults.skills),
    chatRuntimeControls: normalizeChatRuntimeControls(
      obj.chatRuntimeControls ?? defaults.chatRuntimeControls,
    ),
    selectedModel,
    theme: normalizeTheme(obj.theme),
    ...(normalizeThemeBackground(obj.themeBackground)
      ? { themeBackground: normalizeThemeBackground(obj.themeBackground) }
      : {}),
    ...(normalizeThemeColors(obj.themeColors)
      ? { themeColors: normalizeThemeColors(obj.themeColors) }
      : {}),
    locale: normalizeLocale(locale),
    closeWindowBehavior: normalizeCloseWindowBehavior(obj.closeWindowBehavior),
  };
}

export function updateSystem(prev: AppSettings, patch: Partial<SystemSettings>): AppSettings {
  return normalizeSettings({
    ...prev,
    system: {
      ...prev.system,
      ...patch,
    },
  });
}

export function updateExecutionModeFromChatSelection(
  prev: AppSettings,
  mode: "text" | "tools",
): AppSettings {
  const current = prev.system.executionMode;
  if (mode === "text") {
    return current === "text" ? prev : updateSystem(prev, { executionMode: "text" });
  }
  return current === "text" ? updateSystem(prev, { executionMode: "tools" }) : prev;
}

export function updateMcp(prev: AppSettings, patch: Partial<McpSettings>): AppSettings {
  return normalizeSettings({
    ...prev,
    mcp: {
      ...prev.mcp,
      ...patch,
    },
  });
}

export function updateAgents(prev: AppSettings, agents: AgentPromptTemplate[]): AppSettings {
  return normalizeSettings({
    ...prev,
    agents,
  });
}

export function updateSsh(prev: AppSettings, patch: Partial<SshSettings>): AppSettings {
  return normalizeSettings({
    ...prev,
    ssh: {
      ...prev.ssh,
      ...patch,
    },
  });
}

function normalizeSshProjectHostIdList(ssh: SshSettings, hostIds: readonly string[]): string[] {
  const availableHostIds = new Set(ssh.hosts.map((host) => host.id));
  const seen = new Set<string>();
  const ids: string[] = [];
  for (const rawHostId of hostIds) {
    const hostId = rawHostId.trim();
    if (!hostId || !availableHostIds.has(hostId) || seen.has(hostId)) continue;
    seen.add(hostId);
    ids.push(hostId);
    if (ids.length >= 64) break;
  }
  return ids;
}

export function getSshProjectHostIds(ssh: SshSettings, projectPathKey: string): string[] {
  const normalizedPathKey = workspaceProjectPathKey(projectPathKey);
  if (!normalizedPathKey) return [];
  return normalizeSshProjectHostIdList(ssh, ssh.projectHostAssociations[normalizedPathKey] ?? []);
}

export function updateSshProjectHostIds(
  prev: AppSettings,
  projectPathKey: string,
  hostIds: readonly string[],
): AppSettings {
  const normalizedPathKey = workspaceProjectPathKey(projectPathKey);
  if (!normalizedPathKey) return prev;
  const nextHostIds = normalizeSshProjectHostIdList(prev.ssh, hostIds);
  const currentHostIds = getSshProjectHostIds(prev.ssh, normalizedPathKey);
  if (
    currentHostIds.length === nextHostIds.length &&
    currentHostIds.every((hostId, index) => hostId === nextHostIds[index])
  ) {
    return prev;
  }
  const projectHostAssociations = { ...prev.ssh.projectHostAssociations };
  if (nextHostIds.length > 0) {
    projectHostAssociations[normalizedPathKey] = nextHostIds;
  } else {
    delete projectHostAssociations[normalizedPathKey];
  }
  return updateSsh(prev, { projectHostAssociations });
}

export function removeSshHostFromProjectAssociations(
  prev: AppSettings,
  hostId: string,
): AppSettings {
  const normalizedHostId = hostId.trim();
  if (!normalizedHostId) return prev;
  let changed = false;
  const projectHostAssociations: Record<string, string[]> = {};
  for (const [pathKey, hostIds] of Object.entries(prev.ssh.projectHostAssociations)) {
    const nextHostIds = hostIds.filter((item) => item !== normalizedHostId);
    if (nextHostIds.length !== hostIds.length) {
      changed = true;
    }
    if (nextHostIds.length > 0) {
      projectHostAssociations[pathKey] = nextHostIds;
    }
  }
  return changed ? updateSsh(prev, { projectHostAssociations }) : prev;
}

export function updateSkills(prev: AppSettings, patch: Partial<SkillsSettings>): AppSettings {
  return normalizeSettings({
    ...prev,
    skills: {
      ...prev.skills,
      ...patch,
    },
  });
}

export function resolveWorkspaceResources(
  settings: AppSettings,
  workdir: string,
): EffectiveWorkspaceResources {
  const pathKey = workspaceProjectPathKey(workdir);
  const entry = pathKey ? settings.system.workspaceResourceSettings[pathKey] : undefined;
  const mode = entry?.mode ?? "inherit";
  if (mode === "off") {
    return { mode, skillsEnabled: false, skillNames: [], mcpServerIds: [], mcpServers: [] };
  }

  const skillNames =
    mode === "custom"
      ? mergeAlwaysEnabledSkillNames(entry?.skillNames ?? [])
      : mergeAlwaysEnabledSkillNames(settings.skills.selected);
  const mcpServerIds =
    mode === "custom"
      ? [...(entry?.mcpServerIds ?? [])]
      : settings.mcp.servers.map((server) => server.id).filter(Boolean);
  const selectedMcpIds = mode === "custom" ? new Set(mcpServerIds) : null;
  const mcpServers = settings.mcp.servers.filter(
    (server) =>
      server.enabled && server.id.trim() && (!selectedMcpIds || selectedMcpIds.has(server.id)),
  );
  return {
    mode,
    skillsEnabled: settings.skills.enabled,
    skillNames: settings.skills.enabled ? skillNames : [],
    mcpServerIds,
    mcpServers,
  };
}

export function resolveEffectivePromptSettings(
  settings: AppSettings,
  workdir: string,
): EffectivePromptSettings {
  const globalTemplate = settings.agents.find(
    (template) => template.enabled && template.prompt.trim(),
  );
  const globalTemplates = globalTemplate ? [globalTemplate] : [];
  const globalPrompt = globalTemplate?.prompt.trim() ?? "";
  const pathKey = workspaceProjectPathKey(workdir);
  const entry = pathKey ? settings.system.workspaceResourceSettings[pathKey] : undefined;
  const projectPrompt = entry?.projectPrompt.trim() ?? "";
  const projectPromptStrategy = entry?.projectPromptStrategy ?? "append";
  const prompt = projectPrompt
    ? projectPromptStrategy === "replace" || !globalPrompt
      ? projectPrompt
      : `${globalPrompt}\n\n${projectPrompt}`
    : globalPrompt;
  return {
    globalTemplates,
    globalPrompt,
    projectPrompt,
    projectPromptStrategy,
    prompt,
  };
}

export function filterMcpSettingsForWorkspace(
  mcp: McpSettings,
  resources: Pick<EffectiveWorkspaceResources, "mode" | "mcpServerIds">,
): McpSettings {
  if (resources.mode === "inherit") return mcp;
  if (resources.mode === "off") return { ...mcp, servers: [] };
  const allowedIds = new Set(resources.mcpServerIds);
  return { ...mcp, servers: mcp.servers.filter((server) => allowedIds.has(server.id)) };
}

export function updateWorkspaceResourceSettings(
  prev: AppSettings,
  workdir: string,
  patch: Pick<WorkspaceResourceSettings, "mode" | "skillNames" | "mcpServerIds"> &
    Partial<Pick<WorkspaceResourceSettings, "projectPrompt" | "projectPromptStrategy">> & {
      memoryEnabled?: boolean;
    },
): AppSettings {
  const pathKey = workspaceProjectPathKey(workdir);
  if (!pathKey) return prev;
  const entries = { ...prev.system.workspaceResourceSettings };
  const current = entries[pathKey];
  entries[pathKey] = normalizeWorkspaceResourceSettingsEntry({
    ...current,
    ...patch,
    stateVersion: (current?.stateVersion ?? 0) + 1,
    writerId: getRightDockWriterId(),
    updatedAt: Date.now(),
  });
  return normalizeSettings({
    ...prev,
    system: { ...prev.system, workspaceResourceSettings: entries },
  });
}

export function updateWorkspacePromptSettings(
  prev: AppSettings,
  workdir: string,
  patch: { projectPrompt: string; projectPromptStrategy: ProjectPromptStrategy },
): AppSettings {
  const pathKey = workspaceProjectPathKey(workdir);
  if (!pathKey) return prev;
  const entries = { ...prev.system.workspaceResourceSettings };
  const current = entries[pathKey];
  entries[pathKey] = normalizeWorkspaceResourceSettingsEntry({
    ...current,
    mode: current?.mode ?? "inherit",
    skillNames: current?.skillNames ?? [],
    mcpServerIds: current?.mcpServerIds ?? [],
    memoryEnabled: current?.memoryEnabled ?? true,
    ...patch,
    stateVersion: (current?.stateVersion ?? 0) + 1,
    writerId: getRightDockWriterId(),
    updatedAt: Date.now(),
  });
  return normalizeSettings({
    ...prev,
    system: { ...prev.system, workspaceResourceSettings: entries },
  });
}

export function resetWorkspaceResourceSettings(prev: AppSettings, workdir: string): AppSettings {
  return updateWorkspaceResourceSettings(prev, workdir, {
    mode: "inherit",
    skillNames: [],
    mcpServerIds: [],
    projectPrompt: "",
    projectPromptStrategy: "append",
    memoryEnabled: true,
  });
}

/**
 * 该工作空间是否记录并使用记忆（只回答工作空间默认值）。
 *
 * 会话级覆盖不在这里：调用方先看 `ConversationRuntimeEntry.memoryEnabled`，
 * 未设置时才回落到这个默认值。
 */
export function isMemoryEnabledForWorkspace(settings: AppSettings, workdir: string): boolean {
  const pathKey = workspaceProjectPathKey(workdir);
  if (!pathKey) return true;
  return settings.system.workspaceResourceSettings[pathKey]?.memoryEnabled !== false;
}

export function removeWorkspaceResourceReferences(
  prev: AppSettings,
  references: { skillNames?: readonly string[]; mcpServerIds?: readonly string[] },
): AppSettings {
  const removedSkillNames = new Set(
    references.skillNames?.map((name) => name.trim()).filter(Boolean),
  );
  const removedMcpServerIds = new Set(
    references.mcpServerIds?.map((id) => id.trim()).filter(Boolean),
  );
  if (removedSkillNames.size === 0 && removedMcpServerIds.size === 0) return prev;

  let changed = false;
  const entries = { ...prev.system.workspaceResourceSettings };
  const writerId = getRightDockWriterId();
  const updatedAt = Date.now();
  for (const [pathKey, entry] of Object.entries(entries)) {
    if (entry.mode !== "custom") continue;
    const skillNames = entry.skillNames.filter((name) => !removedSkillNames.has(name));
    const mcpServerIds = entry.mcpServerIds.filter((id) => !removedMcpServerIds.has(id));
    if (
      skillNames.length === entry.skillNames.length &&
      mcpServerIds.length === entry.mcpServerIds.length
    ) {
      continue;
    }
    changed = true;
    entries[pathKey] = normalizeWorkspaceResourceSettingsEntry({
      ...entry,
      skillNames,
      mcpServerIds,
      stateVersion: entry.stateVersion + 1,
      writerId,
      updatedAt,
    });
  }
  if (!changed) return prev;
  return normalizeSettings({
    ...prev,
    system: { ...prev.system, workspaceResourceSettings: entries },
  });
}

export function updateMemorySettings(
  prev: AppSettings,
  patch: Partial<MemorySettings>,
): AppSettings {
  return normalizeSettings({
    ...prev,
    memory: {
      ...prev.memory,
      ...patch,
    },
  });
}

export function updateCustomSettings(
  prev: AppSettings,
  patch: Partial<CustomSettings>,
): AppSettings {
  return normalizeSettings({
    ...prev,
    customSettings: {
      ...prev.customSettings,
      ...patch,
    },
  });
}

/**
 * 澄清提示词的模型覆盖解析（两端共用）。返回 null 表示「跟随当前对话模型」：
 * 未选择、供应商已删或模型已停用（与 commitMessageModel 同一回退契约——
 * normalize 已在落库时清掉失效选择，这里再挡一次会话内的时序空窗）。
 */
export function resolvePromptClarifyModel(
  settings: AppSettings,
): { provider: CustomProvider; model: string } | null {
  const selected = settings.customSettings.promptClarifyModel;
  if (!selected) {
    return null;
  }
  const provider = settings.customProviders.find((item) => item.id === selected.customProviderId);
  if (!provider?.activeModels.includes(selected.model)) {
    return null;
  }
  return { provider, model: selected.model };
}

export function updateModelFailover(
  prev: AppSettings,
  providerType: ProviderId,
  patch: Partial<ProviderFailoverSettings>,
): AppSettings {
  return normalizeSettings({
    ...prev,
    modelFailover: {
      ...prev.modelFailover,
      [providerType]: {
        ...prev.modelFailover[providerType],
        ...patch,
      },
    },
  });
}

const RIGHT_DOCK_WRITER_ID_STORAGE_KEY = "liveagent.client-id";

let cachedRightDockWriterId = "";

function generateRightDockWriterId(): string {
  return createUuid().replace(/-/g, "").slice(0, 12);
}

// Stable per-client id used to break stateVersion ties deterministically in
// mergeSyncedRightDockSettings: both sides of a merge evaluate the same
// (stateVersion, writerId) order, so concurrent writers converge without the
// old "+2 beats the echo" version-bump tricks.
export function getRightDockWriterId(): string {
  if (cachedRightDockWriterId) return cachedRightDockWriterId;
  let stored = "";
  try {
    stored = globalThis.localStorage?.getItem(RIGHT_DOCK_WRITER_ID_STORAGE_KEY) ?? "";
  } catch {
    stored = "";
  }
  const normalized = stored.trim().slice(0, 32);
  if (normalized) {
    cachedRightDockWriterId = normalized;
    return normalized;
  }
  const generated = generateRightDockWriterId();
  try {
    globalThis.localStorage?.setItem(RIGHT_DOCK_WRITER_ID_STORAGE_KEY, generated);
  } catch {
    // Ephemeral id for environments without storage (e.g. tests).
  }
  cachedRightDockWriterId = generated;
  return generated;
}

// Version fields are stamped centrally by updateRightDockProjectState; content
// is everything a user can observe or reorder.
function rightDockProjectContentKey(state: RightDockProjectState): string {
  return JSON.stringify({
    activeTabId: state.activeTabId ?? "",
    tabOrder: state.tabOrder,
    tools: RIGHT_DOCK_TOOL_KINDS.map((kind) => [kind, state.tools[kind] ?? null]),
    backgroundTasks: state.backgroundTasks,
    openVersion: state.openVersion,
  });
}

function rightDockFileTreeStateEqual(
  left: RightDockFileTreeState,
  right: RightDockFileTreeState,
): boolean {
  return (
    left.query === right.query &&
    left.selectedPath === right.selectedPath &&
    left.showHidden === right.showHidden &&
    left.revision === right.revision &&
    left.expandedPaths.length === right.expandedPaths.length &&
    left.expandedPaths.every((path, index) => path === right.expandedPaths[index])
  );
}

export function getRightDockProjectState(
  customSettings: CustomSettings,
  projectPathKey: string,
): RightDockProjectState {
  const normalizedPathKey = workspaceProjectPathKey(projectPathKey);
  return normalizeRightDockProjectState(
    normalizedPathKey ? customSettings.rightDock.projects[normalizedPathKey] : {},
  );
}

export function updateChatTranscriptWidth(prev: AppSettings, width: number): AppSettings {
  const nextWidth = normalizeChatTranscriptSettings({ width }).width;
  if (prev.customSettings.chatTranscript.width === nextWidth) return prev;
  return updateCustomSettings(prev, { chatTranscript: { width: nextWidth } });
}

export function updateRightDockWidth(prev: AppSettings, width: number): AppSettings {
  const nextWidth = normalizeIntegerInRange(width, 320, 1280, 420);
  if (prev.customSettings.rightDock.width === nextWidth) return prev;
  return updateCustomSettings(prev, {
    rightDock: {
      ...prev.customSettings.rightDock,
      width: nextWidth,
    },
  });
}

// All persisted dock mutations funnel through here: the updater describes
// content only, and version stamping (stateVersion / writerId / lastUsedAt)
// happens centrally so no call site can get the merge bookkeeping wrong.
export function updateRightDockProjectState(
  prev: AppSettings,
  projectPathKey: string,
  updater: (current: RightDockProjectState) => RightDockProjectState,
): AppSettings {
  const normalizedPathKey = workspaceProjectPathKey(projectPathKey);
  if (!normalizedPathKey) return prev;
  const current = getRightDockProjectState(prev.customSettings, normalizedPathKey);
  const next = normalizeRightDockProjectState(updater(current));
  if (rightDockProjectContentKey(current) === rightDockProjectContentKey(next)) return prev;
  return updateCustomSettings(prev, {
    rightDock: {
      ...prev.customSettings.rightDock,
      projects: {
        ...prev.customSettings.rightDock.projects,
        [normalizedPathKey]: {
          ...next,
          stateVersion: current.stateVersion + 1,
          writerId: getRightDockWriterId(),
          lastUsedAt: Date.now(),
        },
      },
    },
  });
}

export function createRightDockToolTab(kind: RightDockToolKind): RightDockToolTab {
  return {
    openedAt: Date.now(),
    ...(kind === "fileTree" ? { uiState: DEFAULT_RIGHT_DOCK_FILE_TREE_STATE } : {}),
  };
}

export function openRightDockToolTabState(
  current: RightDockProjectState,
  kind: RightDockToolKind,
): RightDockProjectState {
  const tabId = RIGHT_DOCK_SINGLETON_TAB_IDS[kind];
  const alreadyOpen = Boolean(current.tools[kind]);
  if (alreadyOpen && current.activeTabId === tabId && current.tabOrder.includes(tabId)) {
    return current;
  }
  return {
    ...current,
    activeTabId: tabId,
    tabOrder: current.tabOrder.includes(tabId) ? current.tabOrder : [...current.tabOrder, tabId],
    tools: alreadyOpen ? current.tools : { ...current.tools, [kind]: createRightDockToolTab(kind) },
    openVersion: current.openVersion + (alreadyOpen ? 0 : 1),
  };
}

export function openRightDockSingletonTab(
  prev: AppSettings,
  projectPathKey: string,
  kind: RightDockToolKind,
): AppSettings {
  return updateRightDockProjectState(prev, projectPathKey, (current) =>
    openRightDockToolTabState(current, kind),
  );
}

export function isRightDockSingletonTabOpen(
  customSettings: CustomSettings,
  projectPathKey: string,
  kind: RightDockToolKind,
): boolean {
  const state = getRightDockProjectState(customSettings, projectPathKey);
  return Boolean(state.tools[kind]);
}

// Open gesture for the background-tasks tab: pin it visible everywhere and
// clear any dismissal snapshot so previously hidden records reappear.
export function openRightDockBackgroundTasksTabState(
  current: RightDockProjectState,
): RightDockProjectState {
  const tabId = RIGHT_DOCK_BACKGROUND_TASKS_TAB_ID;
  return {
    ...current,
    activeTabId: tabId,
    tabOrder: current.tabOrder.includes(tabId) ? current.tabOrder : [...current.tabOrder, tabId],
    backgroundTasks: { opened: true, dismissedIds: [] },
  };
}

// Close gesture: hide-only. The visible process ids are snapshotted so a
// process outside the snapshot (a newly started one) re-derives the tab on
// every client. The persisted activeTabId stays put — render-time resolution
// falls back while the tab is hidden.
export function closeRightDockBackgroundTasksTabState(
  current: RightDockProjectState,
  visibleProcessIds: readonly string[],
): RightDockProjectState {
  return {
    ...current,
    backgroundTasks: { opened: false, dismissedIds: [...visibleProcessIds] },
  };
}

export function removeRightDockProjectState(
  prev: AppSettings,
  projectPathKey: string,
): AppSettings {
  const normalizedPathKey = workspaceProjectPathKey(projectPathKey);
  if (!normalizedPathKey) return prev;
  const hasRightDockProject = Object.hasOwn(
    prev.customSettings.rightDock.projects,
    normalizedPathKey,
  );
  const hasSshProjectAssociation = Object.hasOwn(
    prev.ssh.projectHostAssociations,
    normalizedPathKey,
  );
  if (!hasRightDockProject && !hasSshProjectAssociation) return prev;
  const currentRightDockProject = getRightDockProjectState(prev.customSettings, normalizedPathKey);
  const hasRightDockTools =
    Object.keys(currentRightDockProject.tools).length > 0 ||
    currentRightDockProject.backgroundTasks.opened ||
    currentRightDockProject.backgroundTasks.dismissedIds.length > 0;
  if (hasRightDockProject && !hasRightDockTools && !hasSshProjectAssociation) return prev;

  const projects = hasRightDockProject
    ? { ...prev.customSettings.rightDock.projects }
    : prev.customSettings.rightDock.projects;
  if (hasRightDockProject && hasRightDockTools) {
    projects[normalizedPathKey] = {
      tabOrder: [],
      tools: {},
      backgroundTasks: { opened: false, dismissedIds: [] },
      openVersion: currentRightDockProject.openVersion + 1,
      stateVersion: currentRightDockProject.stateVersion + 1,
      writerId: getRightDockWriterId(),
      lastUsedAt: Date.now(),
    };
  }
  const projectHostAssociations = hasSshProjectAssociation
    ? { ...prev.ssh.projectHostAssociations }
    : prev.ssh.projectHostAssociations;
  if (hasSshProjectAssociation) delete projectHostAssociations[normalizedPathKey];

  return normalizeSettings({
    ...prev,
    ssh: {
      ...prev.ssh,
      projectHostAssociations,
    },
    customSettings: {
      ...prev.customSettings,
      rightDock: {
        ...prev.customSettings.rightDock,
        projects,
      },
    },
  });
}

export function getRightDockFileTreeState(
  customSettings: CustomSettings,
  projectPathKey: string,
): RightDockFileTreeState {
  const projectState = getRightDockProjectState(customSettings, projectPathKey);
  const state = projectState.tools.fileTree?.uiState;
  return state ? normalizeRightDockFileTreeState(state) : DEFAULT_RIGHT_DOCK_FILE_TREE_STATE;
}

export function updateRightDockFileTreeState(
  prev: AppSettings,
  projectPathKey: string,
  patch: RightDockFileTreeStatePatch,
): AppSettings {
  const normalizedPathKey = workspaceProjectPathKey(projectPathKey);
  if (!normalizedPathKey) return prev;
  const current = getRightDockFileTreeState(prev.customSettings, normalizedPathKey);
  const next: RightDockFileTreeState = {
    query:
      patch.query !== undefined
        ? normalizeRightDockFileTreeSearchQuery(patch.query)
        : current.query,
    selectedPath:
      patch.selectedPath !== undefined
        ? normalizeRightDockFileTreePath(patch.selectedPath)
        : current.selectedPath,
    expandedPaths:
      patch.expandedPaths !== undefined
        ? normalizeRightDockFileTreeExpandedPaths(patch.expandedPaths)
        : current.expandedPaths,
    showHidden: patch.showHidden ?? current.showHidden,
    revision: patch.bumpRevision
      ? current.revision + 1
      : patch.revision !== undefined
        ? normalizeIntegerInRange(patch.revision, 0, Number.MAX_SAFE_INTEGER, 0)
        : current.revision,
  };
  if (rightDockFileTreeStateEqual(current, next)) return prev;
  return updateRightDockProjectState(prev, normalizedPathKey, (projectState) => {
    const tab = projectState.tools.fileTree ?? createRightDockToolTab("fileTree");
    return {
      ...projectState,
      tools: {
        ...projectState.tools,
        fileTree: { ...tab, uiState: next },
      },
    };
  });
}

export function updateUpdateSettings(
  prev: AppSettings,
  patch: Partial<UpdateSettings>,
): AppSettings {
  return normalizeSettings({
    ...prev,
    updates: {
      ...prev.updates,
      ...patch,
    },
  });
}

export function updateCustomProviders(
  prev: AppSettings,
  customProviders: CustomProvider[],
): AppSettings {
  return normalizeSettings({
    ...prev,
    customProviders,
  });
}

export function setSelectedModel(
  prev: AppSettings,
  selectedModel: SelectedModel | undefined,
): AppSettings {
  return normalizeSettings({
    ...prev,
    selectedModel,
  });
}
