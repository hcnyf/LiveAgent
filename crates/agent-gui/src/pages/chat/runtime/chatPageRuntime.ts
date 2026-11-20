import type { AssistantMessage } from "@earendil-works/pi-ai";
import { HOOK_EVENT_TRANSLATION_KEYS } from "@liveagent/ui/lib/automation/index";
import type { HookRunWarning } from "../../../lib/automation/hookRunner";
import type { CompactionStatus } from "../../../lib/chat/compaction/types";
import type { ConversationViewState } from "../../../lib/chat/conversation/conversationState";
import type { ConversationPersistenceCursor } from "../../../lib/chat/history/chatHistory";
import { normalizeErrorMessage } from "../../../lib/providers/llm";
import type { AppSettings, SelectedModel } from "../../../lib/settings";

export const MAX_IDLE_CONVERSATION_RUNTIME_CACHE_ENTRIES = 12;

export type ConversationRuntimeEntry = {
  state: ConversationViewState;
  compactionStatus: CompactionStatus;
  isSending: boolean;
  errorMessage: string | null;
  hookWarning: string | null;
  sessionId: string;
  createdAt: number;
  workdir?: string;
  selectedModel?: SelectedModel;
  /**
   * 本会话对记忆的临时覆盖：`undefined` = 跟随工作空间默认。
   *
   * 只在运行期有效、不落库（用户要的是"这条会话随口聊聊"）；输入框工具条切换。
   */
  memoryEnabled?: boolean;
};

export function resolveConversationPromptWorkdir(params: {
  isAgentMode: boolean;
  workdirOverride?: string;
  gatewayWorkdirOverride?: string;
  persistedWorkdir?: string;
  runtimeWorkdir?: string;
  globalWorkdir: string;
}) {
  const explicitWorkdir = params.workdirOverride?.trim() || params.gatewayWorkdirOverride?.trim();
  if (explicitWorkdir) return explicitWorkdir;
  return (
    params.persistedWorkdir?.trim() ||
    params.runtimeWorkdir?.trim() ||
    (params.isAgentMode ? params.globalWorkdir.trim() : "")
  );
}

export function resolveEffectiveConversationWorkdir(
  params: Parameters<typeof resolveConversationPromptWorkdir>[0],
) {
  const explicitWorkdir = params.workdirOverride ?? params.gatewayWorkdirOverride;
  if (explicitWorkdir !== undefined) return explicitWorkdir.trim();
  if (!params.isAgentMode) return "";
  return resolveConversationPromptWorkdir(params);
}

export function syncMovedConversationRuntimeWorkdir(params: {
  conversationId: string;
  cwd: string;
  runtimeCache: ReadonlyMap<string, ConversationRuntimeEntry>;
  isConversationRunning: (conversationId: string) => boolean;
  updateConversationRuntimeEntry: (
    conversationId: string,
    updater: (prev: ConversationRuntimeEntry) => ConversationRuntimeEntry,
  ) => unknown;
}) {
  const conversationId = params.conversationId.trim();
  const cwd = params.cwd.trim();
  const runtimeEntry = params.runtimeCache.get(conversationId);
  if (
    !conversationId ||
    !cwd ||
    !runtimeEntry ||
    runtimeEntry.isSending ||
    params.isConversationRunning(conversationId)
  ) {
    return false;
  }
  params.updateConversationRuntimeEntry(conversationId, (prev) => ({
    ...prev,
    workdir: cwd,
  }));
  return true;
}

export function createConversationRuntimeEntry(params: {
  state: ConversationViewState;
  sessionId: string;
  createdAt: number;
  compactionStatus?: CompactionStatus;
  isSending?: boolean;
  errorMessage?: string | null;
  hookWarning?: string | null;
  workdir?: string;
  selectedModel?: SelectedModel;
  /**
   * 会话级记忆覆盖。必须在**每次重建 entry** 时原样带回（见
   * `buildRuntimeEntryFromVisibleState` 与 write-back effect）：这个工厂是白名单，
   * 漏一个字段就等于把用户的会话开关静默重置成工作空间默认值。
   */
  memoryEnabled?: boolean;
}): ConversationRuntimeEntry {
  const {
    state,
    sessionId,
    createdAt,
    compactionStatus = { phase: "idle" },
    isSending = false,
    errorMessage = null,
    hookWarning = null,
    workdir,
    selectedModel,
    memoryEnabled,
  } = params;
  return {
    state,
    compactionStatus,
    isSending,
    errorMessage,
    hookWarning,
    sessionId,
    createdAt,
    workdir: workdir?.trim() || undefined,
    selectedModel,
    memoryEnabled,
  };
}

export function createEmptyAssistantUsage(): AssistantMessage["usage"] {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      total: 0,
    },
  };
}

export function setConversationRuntimeCacheEntry(
  cache: Map<string, ConversationRuntimeEntry>,
  conversationId: string,
  entry: ConversationRuntimeEntry,
) {
  const key = conversationId.trim();
  if (!key) return;
  const observableCache = cache as Map<string, ConversationRuntimeEntry> & {
    setRuntimeEntry?: (conversationId: string, entry: ConversationRuntimeEntry) => void;
  };
  if (observableCache.setRuntimeEntry) {
    observableCache.setRuntimeEntry(key, entry);
    return;
  }
  if (cache.has(key)) {
    cache.delete(key);
  }
  cache.set(key, entry);
}

export function pruneIdleConversationRuntimeCaches(params: {
  runtimeCache: Map<string, ConversationRuntimeEntry>;
  persistenceCursors: Map<string, ConversationPersistenceCursor>;
  keepConversationIds?: Iterable<string | undefined | null>;
  maxIdleEntries?: number;
  isConversationRunning?: (conversationId: string) => boolean;
  onPruneConversation?: (conversationId: string) => void;
}) {
  const {
    runtimeCache,
    persistenceCursors,
    keepConversationIds = [],
    maxIdleEntries = MAX_IDLE_CONVERSATION_RUNTIME_CACHE_ENTRIES,
    isConversationRunning,
    onPruneConversation,
  } = params;
  const keepIds = new Set<string>();
  for (const rawId of keepConversationIds) {
    const id = rawId?.trim();
    if (id) keepIds.add(id);
  }
  const idleLimit = Math.max(0, Math.floor(maxIdleEntries));
  const prunedIds: string[] = [];

  const isProtected = (conversationId: string, entry?: ConversationRuntimeEntry) =>
    keepIds.has(conversationId) ||
    Boolean(entry?.isSending) ||
    Boolean(isConversationRunning?.(conversationId));

  const idleRuntimeIds: string[] = [];
  for (const [conversationId, entry] of runtimeCache.entries()) {
    const key = conversationId.trim();
    if (!key) continue;
    if (isProtected(key, entry)) continue;
    idleRuntimeIds.push(key);
  }

  const runtimePruneCount = Math.max(0, idleRuntimeIds.length - idleLimit);
  for (const conversationId of idleRuntimeIds.slice(0, runtimePruneCount)) {
    runtimeCache.delete(conversationId);
    persistenceCursors.delete(conversationId);
    onPruneConversation?.(conversationId);
    prunedIds.push(conversationId);
  }

  for (const conversationId of Array.from(persistenceCursors.keys())) {
    const key = conversationId.trim();
    if (!key || runtimeCache.has(key) || isProtected(key)) continue;
    persistenceCursors.delete(key);
    onPruneConversation?.(key);
    prunedIds.push(key);
  }

  return prunedIds;
}

export function buildErrorAssistantMessage(params: {
  model: {
    api: AssistantMessage["api"];
    provider: AssistantMessage["provider"];
    id: string;
  };
  errorMessage: string;
  timestamp?: number;
}): AssistantMessage {
  const errorMessage = normalizeErrorMessage(params.errorMessage, "Request failed");
  const displayText =
    errorMessage === "Request failed" ||
    errorMessage.startsWith("Request failed:") ||
    errorMessage.startsWith("Request failed：")
      ? errorMessage
      : `Request failed: ${errorMessage}`;
  return {
    role: "assistant",
    content: [{ type: "text", text: displayText }],
    api: params.model.api,
    provider: params.model.provider,
    model: params.model.id,
    usage: createEmptyAssistantUsage(),
    stopReason: "error",
    errorMessage,
    timestamp: params.timestamp ?? Date.now(),
  };
}

export function appendSystemPrompt(base: string | undefined, suffix: string) {
  const head = (base || "").trim();
  const tail = (suffix || "").trim();
  if (!tail) return head;
  if (!head) return tail;
  return `${head}\n\n${tail}`;
}

export function formatHookWarningMessage(
  locale: AppSettings["locale"],
  t: (key: string) => string,
  warning: HookRunWarning,
) {
  const eventLabel = t(HOOK_EVENT_TRANSLATION_KEYS[warning.event]);
  return locale === "en-US"
    ? `Hook "${warning.hookName}" failed during ${eventLabel}: ${warning.message}`
    : `Hook「${warning.hookName}」在 ${eventLabel} 执行失败：${warning.message}`;
}
