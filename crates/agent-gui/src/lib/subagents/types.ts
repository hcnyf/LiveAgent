import type { Tool, ToolCall, ToolResultMessage } from "@earendil-works/pi-ai";

export const AGENT_TOOL_NAME = "Agent";
export const DISPATCH_TOOL_NAME = "Dispatch";
export const SEND_MESSAGE_TOOL_NAME = "SendMessage";

export const SUBAGENT_PARENT_ID = "parent";
export const SUBAGENT_BROADCAST_RECIPIENT = "*";

export const MAX_AGENTS = 8;
export const DEFAULT_CONCURRENCY = MAX_AGENTS;
/**
 * 单份子代理最终报告的字符上限。回传给主会话的报告默认完整带上；超过上限才截断并
 * 明确标注已显示/总长。取 32k：常见调研/审查报告（2–3 万字）可完整回传，不会在表格中途被切。
 */
export const MAX_SUMMARY_CHARS = 32_000;
export const MAX_DIFF_CHARS = 20_000;

/**
 * Version stamp persisted with every run. Bumping it invalidates stored
 * private contexts whose prompt/layout assumptions no longer hold.
 */
export const SUBAGENT_CONTEXT_SCHEMA_VERSION = 2;

export const SUBAGENT_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export type SubagentMode = "readonly" | "worktree";
export type SubagentApplyPolicy = "none" | "explicit" | "auto";
export type SubagentRunStatus = "running" | "completed" | "failed" | "cancelled";
export type SubagentMessageChannel = "direct" | "shared" | "decision" | "question";

/** One fully validated agent request inside an Agent tool call. */
export type SubagentSpec = {
  id: string;
  prompt: string;
  name?: string;
  role?: string;
  /** 解析到的配置角色 id（settings.system.subagentRoles）；未命中角色时为空。 */
  roleId?: string;
  /** 宿主注入的本轮用户原话（仅用于让子代理补齐被截断的任务上下文，不进运行摘要）。 */
  userRequest?: string;
  identity?: string;
  templateId?: string;
  mode: SubagentMode;
  applyPolicy: SubagentApplyPolicy;
  allowedOutputPaths: string[];
  resume: boolean;
  retainWorktree: boolean;
};

export type SubagentTemplate = {
  id: string;
  name: string;
  description: string;
  prompt: string;
};

export type SubagentIdentity = {
  parentConversationId: string;
  agentId: string;
  name: string;
  role: string;
  /** 与配置角色关联时的角色 id；自由文本角色为空。 */
  roleId?: string;
  identityPrompt: string;
  templateId?: string;
  lastMode: SubagentMode;
  createdToolCallId?: string;
  createdAt: number;
  updatedAt: number;
};

export type SubagentRunSummary = {
  id: string;
  parentConversationId: string;
  parentToolCallId: string;
  agentId: string;
  agentIndex: number;
  agentTotal: number;
  prompt: string;
  mode: SubagentMode;
  status: SubagentRunStatus;
  providerId: string;
  model: string;
  sessionId?: string;
  workdir?: string;
  worktreeRoot?: string;
  branchName?: string;
  contextSchemaVersion: number;
  activeSegmentIndex: number;
  totalSegmentCount: number;
  totalMessageCount: number;
  roundCount: number;
  toolCallCount: number;
  compactionCount: number;
  summary?: string;
  error?: string;
  startedAt: number;
  endedAt?: number;
  updatedAt: number;
};

export type SubagentMessageRecord = {
  id: number;
  parentConversationId: string;
  seq: number;
  senderId: string;
  senderName?: string;
  recipientId: string;
  recipientName?: string;
  channel: SubagentMessageChannel;
  subject?: string;
  bodyMarkdown: string;
  sourceRunId?: string;
  sourceToolCallId?: string;
  createdAt: number;
};

export type SubagentWorktreeInfo = {
  repoRoot: string;
  worktreeRoot: string;
  workdir: string;
  branchName: string;
  /** 这个仓库是本次为跑隔离任务临时初始化的，清理时要连 `.git` 一起删掉。 */
  temporaryRepo?: boolean;
};

export type SubagentWorktreeStatus = {
  changed: boolean;
  status: string;
  diffStat: string;
  diff: string;
  diffTruncated: boolean;
  untrackedFiles: string[];
};

export type SubagentWorktreeApplyResult = {
  applied: boolean;
  changed: boolean;
  status: string;
  patchBytes: number;
  skippedReason?: string;
  applyMethod?: "git_apply" | "git_apply_3way" | "file_copy_fallback";
  fallbackReason?: string;
  copiedFiles?: string[];
  deletedFiles?: string[];
  conflictFiles?: string[];
};

export type SubagentWorktreeCleanupResult = {
  worktreeRoot: string;
  branchName?: string;
  removed: boolean;
  branchDeleted: boolean;
  /** 临时仓库的 `.git` 是否已随清理删除。 */
  temporaryRepoRemoved?: boolean;
  skippedReason?: string;
  error?: string;
};

export type WorktreeApplyDecision = {
  shouldApply: boolean;
  skippedReason?: string;
  changedPaths: string[];
  candidateArtifacts: string[];
};

export type WorktreeCleanupDecision = {
  shouldCleanup: boolean;
  reason: string;
};

/** A tool registry slice a subagent may execute against. */
export type SubagentToolRegistry = {
  tools: Tool[];
  executeToolCall: (toolCall: ToolCall, signal?: AbortSignal) => Promise<ToolResultMessage>;
  metadataByName: Map<string, ToolMetadataLike>;
};

/**
 * Structural subset of BuiltinToolMetadata. The domain layer never imports
 * from ../tools; the adapter layer's metadata maps satisfy this shape.
 */
export type ToolMetadataLike = {
  groupId: string;
  kind: string;
  isReadOnly: boolean;
};
