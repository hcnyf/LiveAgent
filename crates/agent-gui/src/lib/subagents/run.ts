import type { Tool, ToolCall, ToolResultMessage } from "@earendil-works/pi-ai";
import type { SubagentRole } from "@liveagent/ui/lib/settings";
import type { SubagentReportDetails } from "@liveagent/ui/lib/subagents/protocol";
import { CompactionController } from "../chat/compaction/controller";
import {
  appendMessagesToConversation,
  buildRequestContext,
  type ConversationViewState,
  createConversationStateFromContext,
} from "../chat/conversation/conversationState";
import { createTurnCancellationFromSignal } from "../chat/conversation/turnCancellation";
import { runAssistantWithTools } from "../chat/runner/agentRunner";
import { runWithOverflowRecovery } from "../providers/runtime/overflowRecovery";
import type { ProviderRuntimeConfig } from "../providers/runtime/types";
import type { RuntimePlatform } from "../runtimePlatform";
import type { ProviderId } from "../settings";
import type { AdditionalProjectRoot } from "../tools/additionalProjectRoots";
import { renderMessageBusSnapshot } from "./bus";
import { toolErrorResult } from "./errors";
import type { SubagentWorktreeIpc } from "./ipc/worktree";
import { decideWorktreeApply, decideWorktreeCleanup, selectWorktreeTools } from "./policy";
import {
  buildMessageBusUpdateMessage,
  buildSubagentContext,
  buildSubagentContinuationMessage,
  buildSubagentSystemPrompt,
  resolveSubagentRetainedUserText,
} from "./prompts";
import { alignIdentityWithRole, createSubagentIdentity } from "./roster";
import type { SubagentScheduler } from "./scheduler";
import type { SubagentConversationStore } from "./store";
import {
  MAX_DIFF_CHARS,
  type SubagentIdentity,
  type SubagentMode,
  type SubagentRunStatus,
  type SubagentSpec,
  type SubagentTemplate,
  type SubagentToolRegistry,
  type SubagentWorktreeInfo,
  type SubagentWorktreeStatus,
} from "./types";
import {
  assistantMessageToText,
  normalizeErrorMessage,
  randomIdSuffix,
  sanitizeLabelPart,
  truncateText,
} from "./utils";

type ChildToolExecutor = (toolCall: ToolCall, signal?: AbortSignal) => Promise<ToolResultMessage>;

export type SubagentRunEnvironment = {
  providerId: ProviderId;
  model: string;
  runtime: ProviderRuntimeConfig;
  runtimePlatform?: RuntimePlatform;
  workdir: string;
  additionalRoots?: readonly AdditionalProjectRoot[];
  sessionId?: string;
  messageBusEnabled: boolean;
  store: SubagentConversationStore;
  scheduler: SubagentScheduler;
  worktree: SubagentWorktreeIpc;
  createChildToolRegistry?: (workdir: string) => Promise<SubagentToolRegistry>;
  readonlyTools: Tool[];
  readonlyExecuteToolCall: ChildToolExecutor;
  withMessageTools?: (
    agent: { id: string; name: string; runId: string },
    tools: Tool[],
    execute: ChildToolExecutor,
  ) => { tools: Tool[]; execute: ChildToolExecutor };
  enqueueWorktreeApply: <T>(run: () => Promise<T>) => Promise<T>;
  /** 父对话检查点上下文;传给 worktree.apply 让后端在改写父工作区前捕获前像。 */
  checkpoint?: { conversationId: string; turnId: string };
  /** 自动压缩触发线占 contextWindow 的百分比（设置项 `system.autoCompactThresholdPercent`）。 */
  autoCompactThresholdPercent?: number;
  onStatus?: (status: string | null) => void;
};

export type SubagentRunRequest = {
  spec: SubagentSpec;
  existingIdentity?: SubagentIdentity;
  template?: SubagentTemplate;
  /** 配置角色：提示词与模型来自角色表。 */
  role?: SubagentRole;
  /** 模型给了角色标签但没匹配到配置角色（报告里要标出来，别让人以为角色生效了）。 */
  roleUnmatched?: boolean;
  parentToolCallId: string;
  index: number;
  total: number;
  /** 父会话实际生效的规则文本；子代理看不到父会话提示词，只能靠它继承标准。 */
  inheritedRules?: string;
  signal?: AbortSignal;
};

/** 运行期进度落盘的最小间隔：够让面板 2s 内看到轮次/工具数，又不至于写库过密。 */
const PROGRESS_PERSIST_MIN_INTERVAL_MS = 2_000;

export function buildSubagentRunId(parentToolCallId: string, agentId: string, index: number) {
  const call = sanitizeLabelPart(parentToolCallId, "call");
  const agent = sanitizeLabelPart(agentId, `agent-${index + 1}`);
  return `${call}:agent:${index + 1}:${agent}:${randomIdSuffix()}`;
}

function buildWorktreeLabel(params: {
  sessionId?: string;
  parentToolCallId: string;
  agentId: string;
  index: number;
}) {
  const prefix = params.sessionId
    ? sanitizeLabelPart(params.sessionId.split(":")[0] || params.sessionId, "session")
    : "session";
  const call = sanitizeLabelPart(params.parentToolCallId, "call");
  const agent = sanitizeLabelPart(params.agentId, `agent-${params.index + 1}`);
  // agent 名放在最前：后端会把这个标签截成 worktree 的目录名（目录名长度直接决定
  // worktree 里每个文件的完整路径长度），截断后剩下的必须是最有信息量的那一段。
  return `${agent}-${params.index + 1}-${call}-${prefix}`;
}

function isCancellation(error: unknown, signal?: AbortSignal) {
  if (signal?.aborted) return true;
  return error instanceof Error && error.message === "Cancelled";
}

/**
 * Execute one subagent run through five explicit phases:
 * provision (identity + worktree + tools + resume) -> execute (turn loop with
 * turn-boundary incremental persistence) -> settle (apply/cleanup) -> report.
 * Batch-level validation happened before this function is called.
 */
export async function executeSubagentRun(
  env: SubagentRunEnvironment,
  request: SubagentRunRequest,
): Promise<SubagentReportDetails> {
  const { spec, template, role, signal } = request;
  const startedAt = Date.now();
  const persistenceEnabled = Boolean(env.store.conversationId);

  // ---- provision: identity ------------------------------------------------
  const createdIdentity =
    request.existingIdentity ??
    createSubagentIdentity({
      parentConversationId: env.store.conversationId,
      toolCallId: request.parentToolCallId,
      spec,
      template,
      role,
      now: startedAt,
    });
  // 角色是身份的唯一来源：复用的旧身份可能存着与角色名不一致的 name（卡片标题就是它），
  // 这里归一到角色名，并把这次归一一起落库——旧记录首次复用后即修好。
  let identity = alignIdentityWithRole({ identity: createdIdentity, role });
  const identityNeedsPersist =
    !request.existingIdentity || identity !== createdIdentity || identity.lastMode !== spec.mode;
  if (identity.lastMode !== spec.mode) {
    identity = { ...identity, lastMode: spec.mode };
  }

  const runId = buildSubagentRunId(request.parentToolCallId, spec.id, request.index);
  const existingRunSummary = spec.resume ? env.store.getLatestRun(spec.id) : undefined;
  const subagentSessionId = env.sessionId
    ? (existingRunSummary?.sessionId ??
      (spec.resume
        ? `${env.sessionId}:subagent:${sanitizeLabelPart(spec.id, `agent-${request.index + 1}`)}`
        : `${env.sessionId}:subagent:${sanitizeLabelPart(spec.id, `agent-${request.index + 1}`)}:fresh:${sanitizeLabelPart(runId, "run")}`))
    : undefined;

  // ---- mutable run outcome -------------------------------------------------
  let rounds = 0;
  let toolCalls = 0;
  let compactions = 0;
  let worktree: SubagentWorktreeInfo | undefined;
  let worktreeStatus: SubagentWorktreeStatus | undefined;
  let worktreeStatusError: string | undefined;
  // 实际执行模式：worktree 在「没有 git 仓库」的工作区里不可用，会降级成只读。
  let effectiveMode: SubagentMode = spec.mode;
  let applyStatus: SubagentReportDetails["applyStatus"];
  let applyMethod: SubagentReportDetails["applyMethod"];
  let applyChanged: boolean | undefined;
  let applyPatchBytes: number | undefined;
  let applySkippedReason: string | undefined;
  let applyFallbackReason: string | undefined;
  let applyCopiedFiles: string[] | undefined;
  let applyDeletedFiles: string[] | undefined;
  let applyConflictFiles: string[] | undefined;
  let applyError: string | undefined;
  let appliedToWorkdir: string | undefined;
  let worktreeCleanupStatus: SubagentReportDetails["worktreeCleanupStatus"];
  let worktreeCleanupReason: string | undefined;
  let worktreeCleanupError: string | undefined;
  let worktreeBranchDeleted: boolean | undefined;
  let candidateArtifacts: string[] | undefined;
  let changedPaths: string[] | undefined;
  let childWorkdir = env.workdir;

  const persistenceWarnings: string[] = [];
  const trackedPersists: Promise<void>[] = [];
  let lastPersistedMessageCount = -1;

  const persistRun = (
    status: SubagentRunStatus,
    view: ConversationViewState,
    options?: {
      summary?: string;
      error?: string;
      endedAt?: number;
    },
  ) => {
    if (!persistenceEnabled) return Promise.resolve();
    return env.store.saveRunState({
      id: runId,
      parentToolCallId: request.parentToolCallId,
      agentId: spec.id,
      agentIndex: request.index,
      agentTotal: request.total,
      prompt: spec.prompt,
      mode: effectiveMode,
      status,
      providerId: env.providerId,
      model: env.model,
      sessionId: subagentSessionId,
      workdir: childWorkdir,
      worktreeRoot: worktree?.worktreeRoot,
      branchName: worktree?.branchName,
      roundCount: rounds,
      toolCallCount: toolCalls,
      compactionCount: compactions,
      summary: options?.summary,
      error: options?.error,
      startedAt,
      endedAt: options?.endedAt,
      state: view,
    });
  };
  const schedulePersist = (
    status: SubagentRunStatus,
    view: ConversationViewState,
    options?: { summary?: string; error?: string; endedAt?: number; force?: boolean },
  ) => {
    if (
      !options?.force &&
      status === "running" &&
      view.meta.totalMessageCount === lastPersistedMessageCount
    ) {
      return;
    }
    lastPersistedMessageCount = view.meta.totalMessageCount;
    trackedPersists.push(
      persistRun(status, view, options).catch((error) => {
        persistenceWarnings.push(
          normalizeErrorMessage(error, "Failed to persist subagent history"),
        );
      }),
    );
  };
  /**
   * 进度落盘：工具一开跑，counters 就变了，但整段持久化要等本轮结束——那段空窗里
   * 面板一直显示「0 轮 / 0 工具」，看起来像卡死。这里按「计数变化」补写一次最近
   * 落定的状态（只改 counters 与时间戳，消息内容不变）。
   */
  let lastProgressPersistedAt = 0;
  const persistProgress = () => {
    if (!persistenceEnabled) return;
    // 时间节流（2s）：工具密集时不能每个工具都刷一次。
    const now = Date.now();
    if (now - lastProgressPersistedAt < PROGRESS_PERSIST_MIN_INTERVAL_MS) return;
    lastProgressPersistedAt = now;
    // 只更新 counters（轻量 IPC），不重写整段消息。
    void env.store
      .touchRunProgress({
        id: runId,
        parentToolCallId: request.parentToolCallId,
        agentIndex: request.index,
        rounds,
        toolCalls,
      })
      .catch(() => {
        // 进度只是展示增强：写不进去不影响运行，下一次轮次边界仍会整段落盘。
      });
  };

  const flushPersists = async () => {
    while (trackedPersists.length > 0) {
      const pending = trackedPersists.splice(0);
      await Promise.all(pending);
    }
  };

  const buildReport = (
    status: SubagentReportDetails["status"],
    outcome: { summary?: string; error?: string },
  ): SubagentReportDetails => ({
    id: spec.id,
    runId,
    name: identity.name,
    role: identity.role,
    // 角色标签没匹配到配置角色：卡片据此提示「跟随主会话模型」，避免再次被名字骗过去。
    roleUnmatched: request.roleUnmatched === true ? true : undefined,
    prompt: spec.prompt,
    templateId: spec.templateId,
    // 隔离模式不可用时会降级成只读：报告里的 mode 必须是「实际怎么跑的」，
    // 否则父会话会以为有可合并的改动。
    mode: effectiveMode,
    applyPolicy: effectiveMode === "worktree" ? spec.applyPolicy : undefined,
    allowedOutputPaths: spec.allowedOutputPaths.length > 0 ? spec.allowedOutputPaths : undefined,
    status,
    summary: outcome.summary ?? "",
    durationMs: Date.now() - startedAt,
    rounds,
    toolCalls,
    error: outcome.error,
    persistenceWarnings: persistenceWarnings.length > 0 ? [...persistenceWarnings] : undefined,
    worktreeRoot: worktree?.worktreeRoot,
    workdir: worktree?.workdir,
    branchName: worktree?.branchName,
    changed: worktreeStatus?.changed,
    statusText:
      worktreeStatus?.status ??
      (effectiveMode !== spec.mode ? "worktree unavailable: ran read-only" : undefined),
    diffStat: worktreeStatus?.diffStat,
    diff: worktreeStatus?.diff,
    diffTruncated: worktreeStatus?.diffTruncated,
    untrackedFiles: worktreeStatus?.untrackedFiles,
    worktreeStatusError,
    applyStatus,
    applyMethod,
    applyChanged,
    applyPatchBytes,
    applySkippedReason,
    applyFallbackReason,
    applyCopiedFiles,
    applyDeletedFiles,
    applyConflictFiles,
    applyError,
    appliedToWorkdir,
    worktreeCleanupStatus,
    worktreeCleanupReason,
    worktreeCleanupError,
    worktreeBranchDeleted,
    candidateArtifacts,
    changedPaths,
  });

  const renderBusSnapshot = async () => {
    if (!env.messageBusEnabled) return "";
    try {
      const messages = await env.store.listBusMessages(spec.id);
      return renderMessageBusSnapshot({
        messages,
        currentAgentId: spec.id,
        currentAgentName: identity.name,
      }).text;
    } catch (error) {
      console.warn("Failed to load subagent message bus snapshot", error);
      return "";
    }
  };

  const fetchWorktreeStatus = async () => {
    if (!worktree) return;
    try {
      worktreeStatus = await env.worktree.status({
        worktreeRoot: worktree.worktreeRoot,
        maxDiffChars: MAX_DIFF_CHARS,
      });
    } catch (error) {
      worktreeStatusError = normalizeErrorMessage(
        error,
        "Failed to inspect subagent worktree status",
      );
    }
  };

  const settleWorktree = async (terminal: "completed" | "failed" | "cancelled") => {
    if (!worktree) return;
    const worktreeRoot = worktree.worktreeRoot;
    env.onStatus?.(`Inspecting worktree changes for ${identity.name}…`);
    await fetchWorktreeStatus();

    const agentSucceeded = terminal === "completed";
    if (agentSucceeded) {
      const applyDecision = worktreeStatus
        ? decideWorktreeApply({ spec, status: worktreeStatus })
        : undefined;
      if (applyDecision) {
        changedPaths = applyDecision.changedPaths;
        candidateArtifacts = applyDecision.candidateArtifacts;
      }
      if (worktreeStatus?.changed && applyDecision?.shouldApply) {
        env.onStatus?.(`Applying worktree changes from ${identity.name}…`);
        try {
          const applyResult = await env.enqueueWorktreeApply(() =>
            env.worktree.apply({
              parentWorkdir: env.workdir,
              worktreeRoot,
              ...(env.checkpoint ? { checkpoint: env.checkpoint } : {}),
            }),
          );
          applyStatus = applyResult.applied ? "applied" : "skipped";
          applyMethod = applyResult.applyMethod;
          applyChanged = applyResult.changed;
          applyPatchBytes = applyResult.patchBytes;
          applySkippedReason = applyResult.skippedReason;
          applyFallbackReason = applyResult.fallbackReason;
          applyCopiedFiles = applyResult.copiedFiles;
          applyDeletedFiles = applyResult.deletedFiles;
          applyConflictFiles = applyResult.conflictFiles;
          appliedToWorkdir = env.workdir;
        } catch (error) {
          applyStatus = "failed";
          applyError = normalizeErrorMessage(error, "Failed to apply subagent worktree changes");
        }
      } else {
        applyStatus = "skipped";
        applyChanged = false;
        applyPatchBytes = 0;
        applySkippedReason = worktreeStatusError
          ? "status_unavailable"
          : (applyDecision?.skippedReason ?? "no_changes");
      }
    } else {
      applyStatus = "skipped";
      applyChanged = false;
      applyPatchBytes = 0;
      applySkippedReason = terminal === "cancelled" ? "agent_cancelled" : "agent_failed";
    }

    const cleanupDecision = agentSucceeded
      ? decideWorktreeCleanup({
          spec,
          status: worktreeStatus,
          statusError: worktreeStatusError,
          applyStatus,
          applySkippedReason,
        })
      : { shouldCleanup: false, reason: applySkippedReason ?? "agent_failed" };
    worktreeCleanupReason = cleanupDecision.reason;
    if (cleanupDecision.shouldCleanup) {
      env.onStatus?.(`Cleaning up worktree for ${identity.name}…`);
      try {
        const cleanupResult = await env.worktree.cleanup({
          worktreeRoot: worktree.worktreeRoot,
          branchName: worktree.branchName,
          // 临时仓库（空工作区 / 非 git 目录）要在工作树移除后连 `.git` 一起清掉。
          repoRoot: worktree.repoRoot,
          temporaryRepo: worktree.temporaryRepo,
        });
        worktreeBranchDeleted = cleanupResult.branchDeleted;
        if (cleanupResult.error) {
          worktreeCleanupStatus = "failed";
          worktreeCleanupError = cleanupResult.error;
        } else if (cleanupResult.removed) {
          worktreeCleanupStatus = "removed";
        } else {
          worktreeCleanupStatus = "skipped";
          worktreeCleanupReason = cleanupResult.skippedReason ?? worktreeCleanupReason;
        }
      } catch (error) {
        worktreeCleanupStatus = "failed";
        worktreeCleanupError = normalizeErrorMessage(error, "Failed to clean up subagent worktree");
      }
    } else {
      worktreeCleanupStatus = "retained";
    }
    env.onStatus?.(null);
  };

  // ---- provision: persist identity ----------------------------------------
  if (persistenceEnabled && identityNeedsPersist) {
    try {
      identity = await env.store.upsertIdentity(identity);
    } catch (error) {
      const message = normalizeErrorMessage(error, "Failed to persist subagent identity");
      return buildReport("failed", {
        error: `provision_failed: ${message}`,
      });
    }
  }

  // Latest full view (base state + messages emitted since); what failure
  // and turn-boundary persistence write.
  let lastView: ConversationViewState | undefined;

  try {
    // ---- provision: tools / worktree ---------------------------------------
    let childTools: Tool[];
    let childExecute: ChildToolExecutor;
    if (spec.mode === "worktree") {
      if (!env.createChildToolRegistry) {
        throw new Error(
          "worktree_unavailable: Agent mode=worktree is not available in this runtime.",
        );
      }
      env.onStatus?.(`Creating isolated worktree for ${identity.name}…`);
      try {
        worktree = await env.worktree.create({
          workdir: env.workdir,
          label: buildWorktreeLabel({
            sessionId: env.sessionId,
            parentToolCallId: request.parentToolCallId,
            agentId: spec.id,
            index: request.index,
          }),
        });
      } catch (error) {
        const message = normalizeErrorMessage(error, "Failed to create subagent worktree");
        // 只有「工作区没有 git 仓库」这类前置条件不满足才降级；git 的其它失败
        // （权限、磁盘、路径）仍然按失败上报，别把真问题藏进只读结果里。
        if (!message.includes("worktree_unavailable")) throw error;
        effectiveMode = "readonly";
        worktreeStatusError = message;
        env.onStatus?.(null);
      }
      if (worktree) {
        env.onStatus?.(null);
        const childRegistry = await env.createChildToolRegistry(worktree.workdir);
        childTools = selectWorktreeTools({
          tools: childRegistry.tools,
          metadataByName: childRegistry.metadataByName,
        });
        childExecute = childRegistry.executeToolCall;
        childWorkdir = worktree.workdir;
      } else {
        // 降级路径：读/搜/MCP 仍然可用，只是没有写入与合并。
        childTools = env.readonlyTools;
        childExecute = env.readonlyExecuteToolCall;
      }
    } else {
      childTools = env.readonlyTools;
      childExecute = env.readonlyExecuteToolCall;
    }
    if (env.withMessageTools) {
      const attached = env.withMessageTools(
        { id: spec.id, name: identity.name, runId },
        childTools,
        childExecute,
      );
      childTools = attached.tools;
      childExecute = attached.execute;
    }
    const childToolNames = new Set(childTools.map((tool) => tool.name));

    // ---- provision: context (resume or fresh) ------------------------------
    const systemPrompt = buildSubagentSystemPrompt({
      // 降级成只读时要让子代理知道自己的真实边界，否则它会尝试写文件然后一路报错。
      spec:
        effectiveMode === spec.mode
          ? spec
          : { ...spec, mode: effectiveMode, applyPolicy: "none", allowedOutputPaths: [] },
      identity,
      template,
      role,
      worktree,
      agentIndex: request.index,
      agentTotal: request.total,
      messageBusEnabled: env.messageBusEnabled,
      inheritedRules: request.inheritedRules,
    });
    // 发给模型的请求上下文：与主会话同口径带上 checkpoint bridge（摘要只经它进入请求）。
    const buildChildRequestContext = (state: ConversationViewState) =>
      buildRequestContext(state, { includeCheckpointBridge: true });
    // 子代理复用同一压缩状态机：结果状态经 compact 的返回值落地，sinks 只触发运行期持久化。
    const compaction = new CompactionController();
    compaction.bindTurn({
      providerId: env.providerId,
      model: env.model,
      runtime: env.runtime,
      sessionId: subagentSessionId,
      cancellation: createTurnCancellationFromSignal(signal),
      autoCompactThresholdPercent: env.autoCompactThresholdPercent,
      sinks: {
        persist: async (state) => {
          schedulePersist("running", state);
          return undefined;
        },
      },
      resolveRetainedUserText: resolveSubagentRetainedUserText,
    });

    let restoredState: ConversationViewState | null = null;
    if (existingRunSummary) {
      const restored = await env.store.loadRunState({
        runSummary: existingRunSummary,
        systemPrompt,
        tools: childTools,
      });
      if (restored) {
        // 续跑消息追加之前先按恢复出的上下文做一次发送前压缩。
        const compacted = await compaction.compact({
          trigger: "pre-send",
          state: restored,
          buildContext: buildChildRequestContext,
        });
        compactions = compaction.stats.compactionsApplied;
        restoredState = appendMessagesToConversation(
          compacted.outcome === "compacted" ? compacted.state : restored,
          [
            buildSubagentContinuationMessage({
              spec,
              identity,
              resumedFrom: existingRunSummary,
              messageBusSnapshot: await renderBusSnapshot(),
              messageBusEnabled: env.messageBusEnabled,
            }),
          ],
        );
      }
    }
    // The state whose request context is the runner's current message
    // baseline. Advanced only when an applied compaction replaces the
    // turn context.
    let baseState: ConversationViewState =
      restoredState ??
      createConversationStateFromContext(
        buildSubagentContext({
          spec,
          identity,
          template,
          role,
          worktree,
          tools: childTools,
          agentIndex: request.index,
          agentTotal: request.total,
          messageBusSnapshot: await renderBusSnapshot(),
          messageBusEnabled: env.messageBusEnabled,
        }),
      );
    lastView = baseState;
    schedulePersist("running", baseState);

    // ---- execute ------------------------------------------------------------
    const runAssistantOnce = (state: ConversationViewState) =>
      runAssistantWithTools({
        providerId: env.providerId,
        model: env.model,
        runtime: env.runtime,
        runtimePlatform: env.runtimePlatform,
        context: buildChildRequestContext(state),
        workdir: childWorkdir,
        additionalRoots: env.additionalRoots,
        sessionId: subagentSessionId,
        nativeWebSearch: env.runtime.nativeWebSearchEnabled !== false,
        tools: childTools,
        subagentScheduler: env.scheduler,
        executeToolCall: (childToolCall, childSignal) => {
          if (!childToolNames.has(childToolCall.name)) {
            return Promise.resolve(
              toolErrorResult(
                childToolCall,
                `Tool ${childToolCall.name} is not available to delegated subagents in mode=${effectiveMode}.`,
              ),
            );
          }
          return childExecute(childToolCall, childSignal);
        },
        onRequestPrepared: (recipe) => compaction.noteRequest(recipe),
        onTurnStart: (round) => {
          rounds = Math.max(rounds, round);
          persistProgress();
        },
        onTextDelta: () => {},
        onToolExecutionStart: () => {
          toolCalls += 1;
          persistProgress();
        },
        onBeforeNextTurn: async ({ emittedMessages, runtimeContext, willContinue }) => {
          const view = appendMessagesToConversation(baseState, emittedMessages);
          lastView = view;
          if (!willContinue) {
            schedulePersist("running", view);
            return null;
          }
          const busUpdateMessage = buildMessageBusUpdateMessage(await renderBusSnapshot());

          // controller 内部消化非中止失败；用户中止会原样抛出。
          const compacted = await compaction.compact({
            trigger: "post-tool",
            state: view,
            buildContext: buildChildRequestContext,
            forkMessages: runtimeContext.messages,
          });

          if (compacted.outcome !== "compacted") {
            schedulePersist("running", view);
            if (!busUpdateMessage) return null;
            const context = buildChildRequestContext(view);
            return {
              context: { ...context, messages: [...context.messages, busUpdateMessage] },
              emittedMessages: [...emittedMessages, busUpdateMessage],
            };
          }

          const nextState = compacted.state;
          compactions = compaction.stats.compactionsApplied;
          baseState = nextState;
          lastView = nextState;
          schedulePersist("running", nextState);
          // 带 bus 刷新时从状态重建：压缩后 segment 为空，bus 消息成为首条 user、bridge
          // 合入它——不出现连续两条 user，且与下一轮从 view 重建的请求字节一致。
          return {
            context: buildChildRequestContext(
              busUpdateMessage
                ? appendMessagesToConversation(nextState, [busUpdateMessage])
                : nextState,
            ),
            emittedMessages: busUpdateMessage ? [busUpdateMessage] : [],
          };
        },
        signal,
      });

    // 反应式溢出恢复：与主会话同口径——同样的输入重发必然再溢出，压缩不成就原样抛出。
    // 子代理此前完全没有这条路径，于是恢复型任务动辄以「超出长度」直接失败。
    const result = await runWithOverflowRecovery({
      run: () => runAssistantOnce(baseState),
      compactForOverflow: async () => {
        const compactedForOverflow = await compaction.compact({
          trigger: "overflow",
          state: baseState,
          buildContext: buildChildRequestContext,
        });
        if (compactedForOverflow.outcome !== "compacted") return false;
        compactions = compaction.stats.compactionsApplied;
        baseState = compactedForOverflow.state;
        lastView = baseState;
        schedulePersist("running", baseState, { force: true });
        return true;
      },
    });

    const finalState = appendMessagesToConversation(baseState, result.emittedMessages);
    lastView = finalState;

    // ---- settle ---------------------------------------------------------------
    await settleWorktree("completed");

    // ---- report ---------------------------------------------------------------
    const summary =
      truncateText(assistantMessageToText(result.assistant).trim()) ||
      "(subagent returned an empty report)";
    schedulePersist("completed", finalState, { summary, endedAt: Date.now() });
    await flushPersists();
    return buildReport("completed", { summary });
  } catch (error) {
    const cancelled = isCancellation(error, signal);
    const status: "failed" | "cancelled" = cancelled ? "cancelled" : "failed";
    const message = cancelled
      ? "Cancelled"
      : normalizeErrorMessage(error, "Delegated subagent failed");
    try {
      await settleWorktree(status);
    } catch {
      // Settlement is best-effort on the failure path.
    }
    if (lastView) {
      schedulePersist(status, lastView, { error: message, endedAt: Date.now() });
    }
    await flushPersists();
    return buildReport(status, { error: message });
  }
}
