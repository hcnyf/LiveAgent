/**
 * Subagent UI wire protocol.
 *
 * 本文件是 GUI/WebUI 的单一协议真源，必须保持零依赖；两端只依据这些随
 * tool_call/tool_result 传输的结构渲染子代理工具调用。
 */

export type SubagentProtocolMode = "readonly" | "worktree";
/**
 * `dispatched` 只出现在「后台派发」的历史重建里：父调用的 tool result 是回执
 * （agents 为空），卡片只能从调用参数还原「派了谁、任务是什么」，此时结果尚未产生。
 */
export type SubagentProtocolStatus = "dispatched" | "completed" | "failed" | "cancelled";
export type SubagentProtocolChannel = "direct" | "shared" | "decision" | "question";

/** Final per-agent report embedded in cards and batch results. */
export type SubagentReportDetails = {
  id: string;
  runId: string;
  name: string;
  role?: string;
  /** true = 模型给了角色标签但没匹配到配置角色：实际是跟随主会话的提示词与模型。 */
  roleUnmatched?: boolean;
  prompt: string;
  templateId?: string;
  mode: SubagentProtocolMode;
  applyPolicy?: "none" | "explicit" | "auto";
  allowedOutputPaths?: string[];
  status: SubagentProtocolStatus;
  summary: string;
  durationMs: number;
  rounds: number;
  toolCalls: number;
  error?: string;
  persistenceWarnings?: string[];
  worktreeRoot?: string;
  workdir?: string;
  branchName?: string;
  changed?: boolean;
  statusText?: string;
  diffStat?: string;
  diff?: string;
  diffTruncated?: boolean;
  untrackedFiles?: string[];
  worktreeStatusError?: string;
  applyStatus?: "applied" | "skipped" | "failed";
  applyMethod?: "git_apply" | "git_apply_3way" | "file_copy_fallback";
  applyChanged?: boolean;
  applyPatchBytes?: number;
  applySkippedReason?: string;
  applyFallbackReason?: string;
  applyCopiedFiles?: string[];
  applyDeletedFiles?: string[];
  applyConflictFiles?: string[];
  applyError?: string;
  appliedToWorkdir?: string;
  worktreeCleanupStatus?: "removed" | "retained" | "skipped" | "failed";
  worktreeCleanupReason?: string;
  worktreeCleanupError?: string;
  worktreeBranchDeleted?: boolean;
  candidateArtifacts?: string[];
  changedPaths?: string[];
};

export type SubagentBatchIssue = {
  agentId?: string;
  code: string;
  message: string;
};

export type SubagentRosterEntry = {
  id: string;
  name: string;
  role: string;
  lastMode: SubagentProtocolMode;
  lastStatus?: string;
  lastSummary?: string;
};

export type SubagentTemplateEntry = {
  id: string;
  name: string;
  description?: string;
};

/** 角色在 Agent 工具描述里的 roster 条目：名字 + 强项 + 模型，供主模型选择。 */
export type SubagentRoleEntry = {
  id: string;
  name: string;
  description?: string;
  strengths: string[];
  modelLabel: string;
};

/** Aggregate result of one Agent tool call. */
export type SubagentBatchDetails = {
  kind: "subagent_batch";
  status: "ok" | "rejected";
  agentCount: number;
  concurrency: number;
  totalDurationMs: number;
  mode: "readonly" | "worktree" | "mixed";
  agents: SubagentReportDetails[];
  issues?: SubagentBatchIssue[];
  roster?: SubagentRosterEntry[];
  templates?: SubagentTemplateEntry[];
};

/** Per-agent live card result, fanned out from one Agent tool call. */
export type SubagentCardDetails = {
  kind: "subagent_card";
  parentToolCallId: string;
  index: number;
  total: number;
  concurrency: number;
  agent: SubagentReportDetails;
};

/** SendMessage tool result payload. */
export type SubagentMessageDetails = {
  kind: "subagent_message";
  parentConversationId: string;
  seq: number;
  senderId: string;
  senderName?: string;
  recipientId: string;
  recipientName?: string;
  channel: SubagentProtocolChannel;
  subject?: string;
  sourceRunId?: string;
  sourceToolCallId?: string;
  bodyPreview: string;
};

/**
 * Synthetic-card tool-call arguments. Cards use tool name "Agent" and the
 * `subagent_card: true` flag so both frontends can tell them apart from the
 * (suppressed) parent Agent call. `index` is 1-based for display.
 */
export type SubagentCardArguments = {
  subagent_card: true;
  parent_tool_call_id: string;
  index: number;
  total: number;
  concurrency?: number;
  id: string;
  name?: string;
  role?: string;
  mode?: SubagentProtocolMode;
  prompt?: string;
};

export function buildSubagentCardToolCallId(parentToolCallId: string, displayIndex: number) {
  return `${parentToolCallId}:agent:${displayIndex}`;
}

export function isSubagentCardArguments(value: unknown): value is SubagentCardArguments {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return record.subagent_card === true && typeof record.id === "string";
}

/**
 * 从父 Agent 调用的参数里还原「这次派了哪些子代理」。
 *
 * 后台派发的 tool result 只是一张回执（`agents: []`），历史重建卡片时没有报告可读；
 * 但调用参数（id / name / role / prompt / mode）是持久化的，足以让卡片在会话里长期
 * 留档。返回的 `status` 固定为 `dispatched`：这时还不知道结果，结果由后续的结果卡片
 * 给出。
 */
export function buildSubagentDispatchReports(args: unknown): SubagentReportDetails[] {
  if (!args || typeof args !== "object" || Array.isArray(args)) return [];
  const record = args as Record<string, unknown>;
  const rawAgents = Array.isArray(record.agents) ? record.agents : [];
  const reports: SubagentReportDetails[] = [];
  for (const rawAgent of rawAgents) {
    if (!rawAgent || typeof rawAgent !== "object" || Array.isArray(rawAgent)) continue;
    const agent = rawAgent as Record<string, unknown>;
    const id = typeof agent.id === "string" ? agent.id.trim() : "";
    const nameText = typeof agent.name === "string" ? agent.name.trim() : "";
    const roleText = typeof agent.role === "string" ? agent.role.trim() : "";
    // 旧数据/省略 id 的派发（1.5.4 起 id 可省略）没有 id 字段：仍要还原出卡片，
    // 否则回合结束后历史里整组委派记录会消失（详情也就无从点开）。
    const fallbackId = nameText || roleText || `agent-${reports.length + 1}`;
    reports.push({
      id: id || fallbackId,
      runId: "",
      name: nameText || id || fallbackId,
      role: typeof agent.role === "string" ? agent.role : undefined,
      prompt: typeof agent.prompt === "string" ? agent.prompt : "",
      mode: agent.mode === "worktree" ? "worktree" : "readonly",
      status: "dispatched",
      summary: "",
      durationMs: 0,
      rounds: 0,
      toolCalls: 0,
    });
  }
  return reports;
}
