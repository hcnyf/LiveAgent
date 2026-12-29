import type { Tool, ToolCall, ToolResultMessage } from "@earendil-works/pi-ai";
import type { SubagentRole } from "@liveagent/ui/lib/settings";
import type {
  SubagentBatchDetails,
  SubagentReportDetails,
} from "@liveagent/ui/lib/subagents/protocol";
import { Type } from "typebox";
import type { ProviderRuntimeConfig } from "../providers/runtime/types";
import type { RuntimePlatform } from "../runtimePlatform";
import type { ProviderId } from "../settings";
import type { AdditionalProjectRoot } from "../tools/additionalProjectRoots";
import {
  type BuiltinToolBundle,
  type BuiltinToolExecutionContext,
  type BuiltinToolMetadata,
  createBuiltinMetadataMap,
} from "../tools/builtinTypes";
import { ToolPathResolver } from "../tools/pathUtils";
import { onBackgroundBatchSettled, startBackgroundBatch } from "./backgroundRuns";
import { buildSubagentCardResult, buildSubagentCardToolCall, renderBatchResultText } from "./cards";
import { type DispatchPlan, type DispatchTask, normalizeDispatchPlan } from "./dispatchPlan";
import {
  buildRejectedBatchDetails,
  issue,
  renderBatchRejectionText,
  type SubagentIssue,
  toolErrorResult,
} from "./errors";
import { type SubagentWorktreeIpc, tauriSubagentWorktreeIpc } from "./ipc/worktree";
import { refreshSubagentRunDetail } from "./liveRunDetail";
import { selectReadOnlyTools } from "./policy";
import {
  alignIdentityWithRole,
  buildRoleEntries,
  buildRosterEntries,
  buildTemplateEntries,
  createSubagentIdentity,
  formatRoles,
  formatRoster,
  formatTemplates,
} from "./roster";
import { buildSubagentRunId, executeSubagentRun, type SubagentRunEnvironment } from "./run";
import { publishSubagentRunOutcome } from "./runOutcomeRegistry";
import type { SubagentScheduler } from "./scheduler";
import { createSendMessageTools } from "./sendMessageTool";
import type { SubagentConversationStore } from "./store";
import {
  AGENT_TOOL_NAME,
  DISPATCH_TOOL_NAME,
  MAX_AGENTS,
  type SubagentTemplate,
  type SubagentToolRegistry,
} from "./types";
import { createSequentialQueue, normalizeErrorMessage, runWithConcurrency } from "./utils";
import { parseSubagentBatch, type ResolvedSubagentSpec } from "./validate";

function roleChoicesFor(roles: readonly SubagentRole[]) {
  return [...new Set(roles.flatMap((role) => [role.id, role.name]).filter(Boolean))];
}

function buildAgentEntryProperties(enabledRoles: readonly SubagentRole[]) {
  const hasRoles = enabledRoles.length > 0;
  const roleList = enabledRoles.map((role) => `${role.name} (${role.id})`).join(", ");
  const roleDescription = hasRoles
    ? `Include this on every entry. Use one of the enabled roles: ${roleList}. If the user names a role, use that exact role. The host rejects calls that resolve to no role; if this field is missing, the host can only bind the role explicitly named in the latest user message.`
    : "Configured role id or display name. When it matches an enabled role, that role prompt, default mode and model apply. Creation field: only valid when the id is first created.";
  // 故意不做 schema 级必填：上游流式截断会丢掉 JSON 前缀（连带 role），宿主仍能按
  // 「用户原话点名的角色」补回；若补不回来，parseSubagentBatch 的硬约束会整批拒绝。
  const roleSchema = Type.Optional(
    Type.String(
      hasRoles
        ? { enum: roleChoicesFor(enabledRoles), description: roleDescription }
        : { description: roleDescription },
    ),
  );
  return {
    id: Type.Optional(
      Type.String({
        maxLength: 200,
        description:
          "Stable agent id (letters, digits, dots, dashes, underscores). Omit to let the host derive a fresh stable id; pass an existing id only to resume that agent. Omitted ids start a fresh context unless resume=true.",
      }),
    ),
    prompt: Type.String({
      minLength: 1,
      description:
        "REQUIRED non-empty task for this run. Include the user's goal and enough scope/constraints for a fresh subagent (it cannot see this conversation).",
    }),
    name: Type.Optional(
      Type.String({ description: "Display name. Only valid when the id is first created." }),
    ),
    role: roleSchema,
    identity: Type.Optional(
      Type.String({
        description:
          "Long-lived persona/identity instructions. Only valid when the id is first created.",
      }),
    ),
    template: Type.Optional(
      Type.String({
        description: "Enabled AGENTS template id or name. Only valid when the id is first created.",
      }),
    ),
    mode: Type.Optional(
      Type.Union([Type.Literal("readonly"), Type.Literal("worktree")], {
        description:
          "readonly = inspect-only tools; worktree = file+shell tools in an isolated git worktree. worktree needs a git repository: an empty workspace is initialized automatically, other non-git workspaces fall back to readonly. Defaults: new agent readonly, resumed agent keeps its last mode.",
      }),
    ),
    apply_policy: Type.Optional(
      Type.Union([Type.Literal("none"), Type.Literal("explicit"), Type.Literal("auto")], {
        description:
          "Worktree merge-back policy. none (default) never applies; auto applies the patch; explicit applies only files matching allowed_output_paths.",
      }),
    ),
    allowed_output_paths: Type.Optional(
      Type.Array(Type.String(), {
        description:
          "Workspace-relative files/directories (globs allowed) permitted to merge back. Required with apply_policy=explicit.",
      }),
    ),
    resume: Type.Optional(
      Type.Boolean({
        description:
          "Defaults to true for an explicit id; defaults to false when id is omitted (fresh context per dispatch). Set false to start a fresh private context for the same stable id, or true to resume it.",
      }),
    ),
    retain_worktree: Type.Optional(
      Type.Boolean({
        description:
          "Keep the worktree after a successful run even when it could be cleaned up safely.",
      }),
    ),
  };
}

function buildAgentParameters(enabledRoles: readonly SubagentRole[]) {
  const entryProperties = buildAgentEntryProperties(enabledRoles);
  const single = Type.Object(entryProperties, { additionalProperties: false });
  const batch = Type.Object(
    {
      agents: Type.Array(Type.Object(entryProperties, { additionalProperties: false }), {
        minItems: 1,
        maxItems: MAX_AGENTS,
        description: "One entry per delegated job. Independent entries run in parallel.",
      }),
      concurrency: Type.Optional(
        Type.Integer({
          minimum: 1,
          maximum: MAX_AGENTS,
          description: `Maximum agents running concurrently. Defaults to ${MAX_AGENTS}.`,
        }),
      ),
    },
    { additionalProperties: false },
  );
  // 接口化：单个任务直接扁平传 { role, prompt }；并行批次才用 { agents: [...] }。
  return Type.Union([single, batch], {
    description:
      "Single task: { role, prompt }. Parallel batch: { agents: [{ role, prompt }, ...] }.",
  });
}
function renderBackgroundDispatchText(params: {
  agents: ResolvedSubagentSpec[];
  concurrency: number;
}) {
  const lines = params.agents.map((entry) => {
    const role = entry.role ? ` (${entry.role.name})` : "";
    return `- ${entry.spec.id}${role}: ${entry.spec.prompt.replace(/\s+/g, " ").slice(0, 140)}`;
  });
  return [
    `Dispatched ${params.agents.length} subagent(s) in the background (concurrency ${params.concurrency}).`,
    ...lines,
    "They keep running after this turn ends. Their results will arrive as a new message; continue with other work meanwhile, and do not call Agent again just to wait for them.",
  ].join("\n");
}

async function resolveOutputPaths(params: {
  agents: ResolvedSubagentSpec[];
  workdir: string;
  resolveHomeDir?: () => Promise<string>;
}): Promise<{ agents: ResolvedSubagentSpec[]; issues: SubagentIssue[] }> {
  const resolver = new ToolPathResolver({
    workdir: params.workdir,
    resolveHomeDir: params.resolveHomeDir,
  });
  const issues: SubagentIssue[] = [];
  const agents: ResolvedSubagentSpec[] = [];
  for (const resolved of params.agents) {
    if (resolved.spec.allowedOutputPaths.length === 0) {
      agents.push(resolved);
      continue;
    }
    const allowedOutputPaths: string[] = [];
    for (const rawPath of resolved.spec.allowedOutputPaths) {
      try {
        const resolvedPath = await resolver.resolvePath(rawPath, {
          label: `Agent.allowed_output_paths for ${resolved.spec.id}`,
          intent: "write",
          required: true,
        });
        if (resolvedPath.scope !== "workspace") {
          throw new Error("does not resolve inside the workspace");
        }
        const relativePath = resolvedPath.relativePath ?? "";
        if (relativePath && !allowedOutputPaths.includes(relativePath)) {
          allowedOutputPaths.push(relativePath);
        }
      } catch (error) {
        issues.push(
          issue(
            "output_path_outside_workspace",
            `allowed_output_paths entry "${rawPath}" must resolve inside the workspace: ${normalizeErrorMessage(error, "invalid path")}`,
            resolved.spec.id,
          ),
        );
      }
    }
    agents.push({ ...resolved, spec: { ...resolved.spec, allowedOutputPaths } });
  }
  return { agents, issues };
}

/**
 * Everything the chat turn supplies to enable subagent delegation. The store
 * is the conversation's single source of truth (its conversationId doubles as
 * the parent conversation id); the scheduler is the turn's single scheduler.
 */
/** 角色指定的模型：换模型必须连带换 runtime（协议/鉴权都挂在它上面）。 */
export type SubagentRoleRuntime = {
  providerId: ProviderId;
  model: string;
  runtime: ProviderRuntimeConfig;
};

export type SubagentRuntimeConfig = {
  providerId: ProviderId;
  model: string;
  runtime: ProviderRuntimeConfig;
  /** 轮次所属会话 id：后台批次按它登记，必须与宿主展示用的会话 id 一致。 */
  conversationId?: string;
  /** 配置的子代理角色表；角色决定提示词、默认 mode 与模型。 */
  roles?: readonly SubagentRole[];
  /** roleId → 该角色的模型与 runtime。跟随主会话的角色不在表里。 */
  roleRuntimes?: ReadonlyMap<string, SubagentRoleRuntime>;
  /**
   * 父会话实际生效的规则文本（全局 AGENTS 模板 + 工作区提示词，与主会话同一来源）。
   * 子代理看不到父会话的 system prompt / 工作区规则，由宿主随每次派发自动下传，
   * 保证「委派」只换执行者、不换执行标准。
   */
  inheritedRules?: string;
  /** 本轮真实用户原话：宿主据此强制绑定被点名的角色，并给子代理补全任务上下文。 */
  userRequest?: string;
  sessionId?: string;
  templates: SubagentTemplate[];
  store: SubagentConversationStore;
  scheduler: SubagentScheduler;
  /** 自动压缩触发线占 contextWindow 的百分比（设置项 `system.autoCompactThresholdPercent`）。 */
  autoCompactThresholdPercent?: number;
};

export function createSubagentTools(params: {
  providerId: ProviderId;
  model: string;
  runtime: ProviderRuntimeConfig;
  conversationId?: string;
  roles?: readonly SubagentRole[];
  roleRuntimes?: ReadonlyMap<string, SubagentRoleRuntime>;
  /** 父会话实际生效的规则文本，随每次子代理 run 下传（见 SubagentRuntimeConfig）。 */
  inheritedRules?: string;
  /** 本轮真实用户原话（宿主注入，见 SubagentRuntimeConfig.userRequest）。 */
  userRequest?: string;
  runtimePlatform?: RuntimePlatform;
  workdir: string;
  resolveHomeDir?: () => Promise<string>;
  sessionId?: string;
  templates: SubagentTemplate[];
  store: SubagentConversationStore;
  scheduler: SubagentScheduler;
  baseTools: Tool[];
  executeToolCall: (toolCall: ToolCall, signal?: AbortSignal) => Promise<ToolResultMessage>;
  metadataByName: Map<string, BuiltinToolMetadata>;
  additionalRoots?: readonly AdditionalProjectRoot[];
  createSubagentToolRegistry?: (workdir: string) => Promise<SubagentToolRegistry>;
  worktreeIpc?: SubagentWorktreeIpc;
  /** 自动压缩触发线占 contextWindow 的百分比（设置项 `system.autoCompactThresholdPercent`）。 */
  autoCompactThresholdPercent?: number;
  /** 父对话检查点上下文;仅用于 worktree apply 合并回父工作区前捕获前像,
   * 不下发给子代理自身的工具注册表(子代理 workdir 是临时目录)。 */
  checkpoint?: { conversationId: string; turnId: string };
  /** Plan mode:一切子代理强制 readonly,worktree 请求按参数错误拒绝。 */
  forceReadonly?: boolean;
}): BuiltinToolBundle {
  const store = params.store;
  const templates = params.templates;
  const messageBusEnabled = Boolean(store.conversationId);
  const worktreeIpc = params.worktreeIpc ?? tauriSubagentWorktreeIpc;
  const readonlyTools = selectReadOnlyTools({
    tools: params.baseTools,
    metadataByName: params.metadataByName,
    // Plan mode 承诺"本轮不可能发生变更";只读子代理据此也不得继承
    // isReadOnly:false 的 MCP 业务工具(平时放行是为了调研便利)。
    strictReadOnly: params.forceReadonly,
  });
  const enqueueWorktreeApply = createSequentialQueue();
  const agentRunQueues = new Map<string, ReturnType<typeof createSequentialQueue>>();
  const enqueueAgentRun = <T>(agentId: string, run: () => Promise<T>) => {
    let enqueue = agentRunQueues.get(agentId);
    if (!enqueue) {
      enqueue = createSequentialQueue();
      agentRunQueues.set(agentId, enqueue);
    }
    return enqueue(run);
  };

  // The roster/template blocks below reflect store state at registry-build
  // time; the registry builder awaits store.ready() before calling this.
  const rosterEntries = buildRosterEntries(store.listIdentities(), store.latestRunsByAgent());
  const templateEntries = buildTemplateEntries(templates);
  const enabledRoles = (params.roles ?? []).filter((role) => role.enabled);
  const roleEntries = buildRoleEntries(enabledRoles, (role) => role.model || "follow main session");

  const toolAgent: Tool = {
    name: AGENT_TOOL_NAME,
    description: [
      "Delegate one or more independent jobs to persistent, isolated subagents.",
      'Canonical call shape (host-enforced) — single task uses this flat call: Agent({ "role": <enabled role name or id from the list below>, "prompt": <complete task: goal + constraints + acceptance criteria> }). For parallel jobs use Agent({ "agents": [ { "role": ..., "prompt": ... } ] }). Every entry needs role and prompt; role must be one of the enabled roles listed below.',
      ...(params.forceReadonly
        ? [
            "PLAN MODE: every subagent is readonly this turn — mode=worktree is rejected. Delegate research/review only; file changes happen after the plan is approved.",
          ]
        : []),
      "Pass one entry per job in `agents`; independent entries run in parallel up to `concurrency`. Reports arrive in a later turn, so if a later job depends on an earlier one, dispatch it after that report has arrived.",
      "For project-sized work with several role-sized workstreams, prefer the Dispatch tool: submit the whole plan once and let the host order the waves deterministically.",
      "Subagents always run in the background: this tool returns a dispatch receipt immediately and their final reports arrive as a new message in a later turn, so you can keep working or talking to the user. Do not poll or re-call Agent just to wait; continue with independent work, or end your turn and the delivered results will bring you back.",
      "Each agent has a stable `id` inside this conversation. `id` is optional: when dispatching by role or name you may omit it and the host derives a stable role id for you (omitted `id` starts a fresh context per dispatch; pass `resume: true` to reuse the role's previous sub-conversation). Pass an existing `id` to resume that specific agent (default), or a new `id` for a separate persona/instance.",
      "HOST-ENFORCED dispatch rules (violations reject the whole call with a structured error): when configured roles exist, every entry must resolve to one of the enabled roles listed in the schema (name or id) — unknown roles are rejected instead of falling back (no anonymous subagents on the session model). Always include `role`; if it is missing, the host can only recover the role named in the latest user message, otherwise the call is rejected. If the user's message names a role, use that exact role.",
      "Creation fields (name, role, identity, template) apply only when an id is first created; sending different values for an existing id is an error. For an existing id, send only id and the new prompt.",
      "mode=readonly (default for new agents) gives inspect-only tools — use it for research, review, and discussion. mode=worktree gives file+shell tools inside an isolated git worktree — use it only when file changes are expected or explicitly requested. A resumed agent keeps its previous mode unless you set mode.",
      "apply_policy controls merge-back from a worktree: none (default) never applies, auto applies the patch automatically, explicit applies only when every changed file matches allowed_output_paths.",
      "retain_worktree=true keeps a safely-cleanable worktree for review. Worktrees with unapplied changes or failed agents are always retained.",
      "Subagents cannot call Agent recursively. Worktree mode must not modify global LiveAgent settings, MCP server configuration, cron tasks, or user-level skills.",
      "Do NOT pre-check or enumerate MCP servers/tools (no McpManager list/tools/test/diagnose, no ToolSearch) before dispatching. Pass only the task, constraints and acceptance criteria — each subagent has its own tool registry with enabled MCP business tools and decides which tools to use. This overrides any general tool-availability pre-check rule for delegated jobs.",
      "Subagents communicate through SendMessage (to=parent is parent-private; to=* is a shared broadcast); do not use workspace files as a message channel.",
      "Include the new user request and any parent-conversation context each subagent needs in that agent's prompt. The parent conversation is not copied automatically; the host does hand each subagent the parent's rule text (global template and workspace prompt) automatically, so restate only the task, its scope, and constraints specific to this job — target sources, deadline, what counts as done.",
      "Invalid calls start no agents and return a structured error listing the roster and enabled templates — fix every issue and retry with one corrected call.",
      "Existing agents that may be resumed by id:",
      formatRoster(rosterEntries),
      "Configured subagent roles (call by role=<id or name>). If the user names a role, always use it. If the job clearly falls within a role's strengths, delegate to that role instead of doing the work yourself:",
      formatRoles(roleEntries),
      "Enabled AGENTS templates (reference by template=<id>):",
      formatTemplates(templateEntries),
    ].join("\n"),
    parameters: buildAgentParameters(enabledRoles),
  };

  async function executeAgentToolCall(
    toolCall: ToolCall,
    signal?: AbortSignal,
    context?: BuiltinToolExecutionContext,
  ): Promise<ToolResultMessage> {
    if (toolCall.name !== AGENT_TOOL_NAME) {
      return toolErrorResult(toolCall, `Unknown tool: ${toolCall.name}`);
    }
    if (signal?.aborted) {
      return toolErrorResult(toolCall, "Cancelled");
    }

    try {
      await store.ready();
    } catch (error) {
      return toolErrorResult(
        toolCall,
        normalizeErrorMessage(error, "Agent could not load the subagent roster."),
      );
    }

    const rejectBatch = (issues: SubagentIssue[]) => {
      const roster = buildRosterEntries(store.listIdentities(), store.latestRunsByAgent());
      const templateList = buildTemplateEntries(templates);
      // 拒绝文案里已经嵌了模板；角色不进协议结构（保持 payload 形状不变）。
      return toolErrorResult(
        toolCall,
        renderBatchRejectionText({ issues, roster, templates: templateList }),
        buildRejectedBatchDetails({ issues, roster, templates: templateList }),
      );
    };

    const identities = new Map(
      store.listIdentities().map((identity) => [identity.agentId, identity]),
    );
    const parsed = parseSubagentBatch(toolCall.arguments, {
      identities,
      templates,
      roles: enabledRoles,
      forceReadonly: params.forceReadonly,
      userRequest: params.userRequest,
    });
    if (!parsed.ok) {
      return rejectBatch(parsed.issues);
    }
    const { agents, issues: pathIssues } = await resolveOutputPaths({
      agents: parsed.batch.agents,
      workdir: params.workdir,
      resolveHomeDir: params.resolveHomeDir,
    });
    if (pathIssues.length > 0) {
      return rejectBatch(pathIssues);
    }

    const concurrency = parsed.batch.concurrency;
    const scheduler = context?.subagentScheduler ?? params.scheduler;
    const startedAt = Date.now();

    const env: SubagentRunEnvironment = {
      providerId: params.providerId,
      model: params.model,
      runtime: params.runtime,
      runtimePlatform: params.runtimePlatform,
      workdir: params.workdir,
      additionalRoots: params.additionalRoots?.map((root) => ({
        ...root,
        // Keep this boundary defensive even when createSubagentTools is used
        // without the higher-level builtin registry builder.
        access: "read" as const,
      })),
      sessionId: params.sessionId,
      messageBusEnabled,
      store,
      scheduler,
      worktree: worktreeIpc,
      autoCompactThresholdPercent: params.autoCompactThresholdPercent,
      createChildToolRegistry: params.createSubagentToolRegistry,
      readonlyTools,
      readonlyExecuteToolCall: params.executeToolCall,
      withMessageTools: messageBusEnabled
        ? (agent, tools, execute) => {
            const bundle = createSendMessageTools({
              store,
              senderId: agent.id,
              senderName: agent.name,
              currentRunId: agent.runId,
            });
            const messageToolNames = new Set(bundle.tools.map((tool) => tool.name));
            return {
              tools: [...tools, ...bundle.tools],
              execute: (childToolCall, childSignal) =>
                messageToolNames.has(childToolCall.name)
                  ? bundle.executeToolCall(childToolCall, childSignal)
                  : execute(childToolCall, childSignal),
            };
          }
        : undefined,
      enqueueWorktreeApply,
      checkpoint: params.checkpoint,
      onStatus: context?.emitToolStatus,
    };

    /**
     * 角色指定了模型时，整套换 runtime（协议/端点/鉴权都挂在 runtime 上）。
     * 跟随主会话的角色没有 override，沿用本轮会话的模型。
     */
    const envForAgent = (role: SubagentRole | undefined): SubagentRunEnvironment => {
      const override = role ? params.roleRuntimes?.get(role.id) : undefined;
      if (!override) return env;
      return {
        ...env,
        providerId: override.providerId,
        model: override.model,
        runtime: override.runtime,
      };
    };

    // 卡片标题取 identity.name：角色解析成功时必须是角色名（模型传的 name 不得覆盖）。
    const identityFor = (resolved: ResolvedSubagentSpec) =>
      alignIdentityWithRole({
        identity:
          resolved.existingIdentity ??
          createSubagentIdentity({
            parentConversationId: store.conversationId,
            toolCallId: toolCall.id,
            spec: resolved.spec,
            template: resolved.template,
            role: resolved.role,
            now: Date.now(),
          }),
        role: resolved.role,
      });

    const runAgentTask = async (
      resolved: ResolvedSubagentSpec,
      index: number,
      runSignal: AbortSignal | undefined,
    ): Promise<SubagentReportDetails> => {
      const identityPreview = identityFor(resolved);
      const cardToolCall = buildSubagentCardToolCall({
        parentToolCallId: toolCall.id,
        spec: resolved.spec,
        identity: identityPreview,
        index,
        total: agents.length,
        concurrency,
      });
      // 后台 run 可能在本轮结束之后才推进：emit 是尽力而为，宿主拆掉了就不要炸掉整批。
      try {
        context?.emitToolCall?.(cardToolCall);
        context?.emitToolExecutionStart?.(cardToolCall);
      } catch (error) {
        console.warn("failed to emit subagent card start", error);
      }
      const finish = (report: SubagentReportDetails) => {
        try {
          context?.emitToolResult?.(
            cardToolCall,
            buildSubagentCardResult({
              parentToolCallId: toolCall.id,
              cardToolCall,
              report,
              index,
              total: agents.length,
              concurrency,
            }),
          );
        } catch (error) {
          console.warn("failed to emit subagent card result", error);
        }
        // 进程级终态登记：不依赖 store 的落盘/水合时序，展示层可以直接采信。
        const terminalStatus =
          report.status === "completed" || report.status === "cancelled" ? report.status : "failed";
        publishSubagentRunOutcome(toolCall.id, index, {
          status: terminalStatus,
          rounds: report.rounds,
          toolCalls: report.toolCalls,
          startedAt: Date.now() - report.durationMs,
          durationMs: report.durationMs,
          summary: report.summary,
          error: report.error,
        });
        // 这次运行的状态已经落盘：立刻刷新它的详情，避免卡片/画布在下一轮轮询前
        // 还停在 running（尤其是同批其它 agent 仍在跑时）。
        refreshSubagentRunDetail(toolCall.id, index);
        return report;
      };

      try {
        const request = {
          spec: resolved.spec,
          existingIdentity: resolved.existingIdentity,
          template: resolved.template,
          role: resolved.role,
          roleUnmatched: resolved.roleUnmatched,
          parentToolCallId: toolCall.id,
          index,
          total: agents.length,
          inheritedRules: params.inheritedRules,
          signal: runSignal,
        };
        const report = await enqueueAgentRun(resolved.spec.id, () =>
          scheduler.runSubagent(
            () => executeSubagentRun(envForAgent(resolved.role), request),
            runSignal,
          ),
        );
        return finish(report);
      } catch (error) {
        // Scheduler-level rejection (aborted while queued) or an unexpected
        // escape from the run state machine.
        const cancelled =
          runSignal?.aborted || (error instanceof Error && error.message === "Cancelled");
        return finish({
          id: resolved.spec.id,
          runId: buildSubagentRunId(toolCall.id, resolved.spec.id, index),
          name: identityPreview.name,
          role: identityPreview.role,
          roleUnmatched: resolved.roleUnmatched === true ? true : undefined,
          prompt: resolved.spec.prompt,
          templateId: resolved.spec.templateId,
          mode: resolved.spec.mode,
          status: cancelled ? "cancelled" : "failed",
          summary: "",
          durationMs: Date.now() - startedAt,
          rounds: 0,
          toolCalls: 0,
          error: cancelled
            ? "Cancelled"
            : normalizeErrorMessage(error, "Delegated subagent failed"),
        });
      }
    };

    // 后台派发：不 await，把 run 交给登记表托管；结果稍后以新消息回传。
    if (parsed.batch.background) {
      // 用轮次自己的 conversationId（与宿主画布展示用的那个一致），不要用 store 的：
      // 草稿会话里 store.conversationId 可能还是空串，批次就跟画布对不上、按钮不出现。
      const backgroundConversationId = params.conversationId?.trim() || store.conversationId;
      const backgroundBatch = backgroundConversationId
        ? startBackgroundBatch({
            conversationId: backgroundConversationId,
            parentToolCallId: toolCall.id,
            total: agents.length,
            internal: context?.internalSubagentBatch === true,
          })
        : null;
      const batchSignal = backgroundBatch?.controller.signal ?? signal;
      const settle = backgroundBatch?.settle ?? (() => undefined);
      void runWithConcurrency(agents, concurrency, async (resolved, index) => {
        try {
          const report = await runAgentTask(resolved, index, batchSignal);
          settle(report);
          return report;
        } catch (error) {
          // runAgentTask 自己已兜底；万一有异常漏出来，也必须结算这个 agent——
          // 批次少结算一个就永远停在「运行中」：结果不回传、卡片不停表、
          // 「停止后台」也清不掉它。
          console.warn("background subagent run escaped", error);
          const crashedIdentity = identityFor(resolved);
          const crashed: SubagentReportDetails = {
            id: resolved.spec.id,
            runId: buildSubagentRunId(toolCall.id, resolved.spec.id, index),
            name: crashedIdentity.name,
            role: crashedIdentity.role,
            roleUnmatched: resolved.roleUnmatched === true ? true : undefined,
            prompt: resolved.spec.prompt,
            templateId: resolved.spec.templateId,
            mode: resolved.spec.mode,
            status: "failed",
            summary: "",
            durationMs: 0,
            rounds: 0,
            toolCalls: 0,
            error: normalizeErrorMessage(error, "Delegated subagent crashed"),
          };
          publishSubagentRunOutcome(toolCall.id, index, {
            status: "failed",
            rounds: 0,
            toolCalls: 0,
            durationMs: 0,
            error: crashed.error,
          });
          settle(crashed);
          return crashed;
        }
      }).catch((error) => {
        console.warn("background subagent batch failed", error);
      });
      return {
        role: "toolResult",
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        content: [{ type: "text", text: renderBackgroundDispatchText({ agents, concurrency }) }],
        details: {
          kind: "subagent_batch",
          status: "ok",
          agentCount: agents.length,
          concurrency,
          totalDurationMs: 0,
          mode: agents.every((entry) => entry.spec.mode === "readonly") ? "readonly" : "worktree",
          // 回执带上宿主解析后的派发快照（含自动派生的 id / 角色名）：历史重建卡片时
          // 不再依赖模型原样传入 id（省略 id 的派发以前会在回合结束后从历史里消失）。
          agents: agents.map((resolved, index) => {
            const identity = identityFor(resolved);
            return {
              id: resolved.spec.id,
              runId: buildSubagentRunId(toolCall.id, resolved.spec.id, index),
              name: identity.name,
              role: identity.role,
              roleUnmatched: resolved.roleUnmatched === true ? true : undefined,
              prompt: resolved.spec.prompt,
              templateId: resolved.spec.templateId,
              mode: resolved.spec.mode,
              status: "dispatched",
              summary: "",
              durationMs: 0,
              rounds: 0,
              toolCalls: 0,
            };
          }),
        },
        isError: false,
        timestamp: Date.now(),
      };
    }

    const reports = await runWithConcurrency(agents, concurrency, (resolved, index) =>
      runAgentTask(resolved, index, signal),
    );

    const details: SubagentBatchDetails = {
      kind: "subagent_batch",
      status: "ok",
      agentCount: reports.length,
      concurrency,
      totalDurationMs: Date.now() - startedAt,
      mode: reports.every((report) => report.mode === "readonly")
        ? "readonly"
        : reports.every((report) => report.mode === "worktree")
          ? "worktree"
          : "mixed",
      agents: reports,
    };

    return {
      role: "toolResult",
      toolCallId: toolCall.id,
      toolName: toolCall.name,
      content: [{ type: "text", text: renderBatchResultText(details) }],
      details,
      isError: reports.some((report) => report.status !== "completed"),
      timestamp: Date.now(),
    };
  }

  const dispatchParameters = Type.Object(
    {
      tasks: Type.Array(
        Type.Object(
          {
            key: Type.String({
              minLength: 1,
              maxLength: 64,
              description:
                "Stable task key (letters, digits, dots, dashes, underscores). Referenced by depends_on.",
            }),
            title: Type.Optional(
              Type.String({ maxLength: 120, description: "Short human-readable task name." }),
            ),
            prompt: Type.String({
              minLength: 1,
              description:
                "Complete task for the subagent. Restate the scope and constraints; subagents cannot see this conversation.",
            }),
            role: Type.Optional(
              Type.String(
                enabledRoles.length > 0
                  ? {
                      enum: roleChoicesFor(enabledRoles),
                      description: `Include on every task. Use one of the enabled roles: ${enabledRoles.map((role) => `${role.name} (${role.id})`).join(", ")}. The host rejects tasks that resolve to no role.`,
                    }
                  : {
                      description:
                        "Configured role name or id. Omit to match one by the prompt text and the role strengths.",
                    },
              ),
            ),
            mode: Type.Optional(
              Type.Union([Type.Literal("readonly"), Type.Literal("worktree")], {
                description:
                  "worktree (default) gives file+shell tools in an isolated worktree; readonly is inspect-only.",
              }),
            ),
            apply_policy: Type.Optional(
              Type.Union([Type.Literal("none"), Type.Literal("auto"), Type.Literal("explicit")], {
                description:
                  "Merge-back policy. none (default) keeps changes as candidates in the worktree; auto applies the patch; explicit applies only files matching allowed_output_paths.",
              }),
            ),
            allowed_output_paths: Type.Optional(Type.Array(Type.String())),
            depends_on: Type.Optional(
              Type.Array(Type.String(), {
                description: "Task keys that must finish before this task starts.",
              }),
            ),
          },
          { additionalProperties: false },
        ),
        { minItems: 1, maxItems: 16 },
      ),
      concurrency: Type.Optional(
        Type.Integer({
          minimum: 1,
          maximum: MAX_AGENTS,
          description: "Parallel agents per wave. Defaults to the wave size.",
        }),
      ),
    },
    { additionalProperties: false },
  );

  const toolDispatch: Tool = {
    name: DISPATCH_TOOL_NAME,
    description: [
      "Submit a delivery plan for project-sized work and let the host run it deterministically.",
      "Use this instead of answering a multi-part request yourself: split the request into role-sized tasks, then submit the plan once.",
      "The host validates the plan, resolves roles, orders tasks by depends_on, runs independent tasks in parallel and dependent tasks after their upstream. Intermediate waves do NOT wake this conversation; the final wave's reports arrive as a new message.",
      "This tool returns immediately, so keep handling other requests while the plan runs. Do not poll or re-dispatch the same work.",
      "Each task runs as a normal background subagent: restate the full task (subagents cannot see this conversation). When roles are configured, include `role` on every task (one of the enabled roles listed in the schema); tasks that resolve to no role are rejected.",
      "Do not pre-check or enumerate MCP servers/tools before submitting the plan; subagents choose their own tools.",
      "Configured roles:",
      formatRoles(roleEntries),
    ].join("\n"),
    parameters: dispatchParameters,
  };

  const DISPATCH_UPSTREAM_SUMMARY_MAX_CHARS = 2_000;

  const buildWavePrompt = (
    task: DispatchTask,
    upstream: ReadonlyMap<string, { summary: string; status: string }>,
  ) => {
    if (task.dependsOn.length === 0) return task.prompt;
    const lines = task.dependsOn.map((key) => {
      const entry = upstream.get(key);
      const summary = (entry?.summary ?? "").trim();
      const clipped =
        summary.length > DISPATCH_UPSTREAM_SUMMARY_MAX_CHARS
          ? `${summary.slice(0, DISPATCH_UPSTREAM_SUMMARY_MAX_CHARS)}…`
          : summary;
      return `### ${key} (${entry?.status ?? "unknown"})\n${clipped || "(no report)"}`;
    });
    return [
      task.prompt,
      "",
      "Upstream task results from this plan (context only; their file changes are NOT in your workspace unless the plan applied them):",
      ...lines,
    ].join("\n");
  };

  const renderDispatchReceipt = (plan: DispatchPlan) => {
    const lines = [
      `Dispatch plan accepted: ${plan.tasks.length} task(s) in ${plan.waves.length} wave(s), concurrency=${plan.concurrency}.`,
    ];
    plan.waves.forEach((wave, index) => {
      const label = wave.length > 1 ? " (parallel)" : "";
      const tasks = wave
        .map((task) => `${task.key}${task.roleName ? ` [${task.roleName}]` : ""}`)
        .join(", ");
      const deps = wave
        .flatMap((task) => task.dependsOn)
        .filter((key, position, all) => all.indexOf(key) === position);
      lines.push(
        `- wave ${index + 1}${label}: ${tasks}${deps.length > 0 ? ` after ${deps.join(", ")}` : ""}`,
      );
    });
    lines.push(
      "Running in the background; the final wave's reports arrive as a new message. Keep handling other requests.",
    );
    return lines.join("\n");
  };

  const reportDispatchFailure = async (waveIndex: number, result: ToolResultMessage) => {
    const text = result.content
      .map((part) => (part.type === "text" ? part.text : ""))
      .join("\n")
      .trim();
    try {
      await store.appendBusMessage({
        senderId: "dispatch",
        senderName: "Dispatch",
        recipientId: "parent",
        channel: "direct",
        subject: "Dispatch plan stopped",
        bodyMarkdown: `Wave ${waveIndex + 1} could not be dispatched, so the rest of the plan was not started.\n\n${text}`,
      });
    } catch (error) {
      console.warn("failed to report dispatch failure", error);
    }
  };

  const runDispatchPlan = async (
    plan: DispatchPlan,
    toolCall: ToolCall,
    signal: AbortSignal | undefined,
    context: BuiltinToolExecutionContext | undefined,
  ) => {
    const upstream = new Map<string, { summary: string; status: string }>();
    for (let waveIndex = 0; waveIndex < plan.waves.length; waveIndex += 1) {
      const wave = plan.waves[waveIndex];
      if (signal?.aborted) return;
      const isFinal = waveIndex === plan.waves.length - 1;
      const waveCallId = `${toolCall.id}:wave:${waveIndex + 1}`;
      const waveCall: ToolCall = {
        type: "toolCall",
        id: waveCallId,
        name: AGENT_TOOL_NAME,
        arguments: {
          concurrency: plan.concurrency,
          agents: wave.map((task) => ({
            id: task.key,
            name: task.title.slice(0, 120),
            role: task.roleId,
            prompt: buildWavePrompt(task, upstream),
            mode: task.mode,
            apply_policy: task.applyPolicy,
            allowed_output_paths:
              task.allowedOutputPaths.length > 0 ? task.allowedOutputPaths : undefined,
            resume: false,
          })),
        },
      };
      const settled = new Promise<SubagentReportDetails[]>((resolve) => {
        const unsubscribe = onBackgroundBatchSettled((event) => {
          if (event.parentToolCallId !== waveCallId) return;
          unsubscribe();
          resolve([...event.reports]);
        });
      });
      const result = await executeAgentToolCall(waveCall, signal, {
        ...(context ?? {}),
        parentToolCall: waveCall,
        internalSubagentBatch: !isFinal,
      });
      if (result.isError) {
        await reportDispatchFailure(waveIndex, result);
        return;
      }
      const reports = await settled;
      wave.forEach((task, index) => {
        const report = reports[index];
        if (report) upstream.set(task.key, { summary: report.summary, status: report.status });
      });
    }
  };

  async function executeDispatchToolCall(
    toolCall: ToolCall,
    signal?: AbortSignal,
    context?: BuiltinToolExecutionContext,
  ): Promise<ToolResultMessage> {
    if (signal?.aborted) return toolErrorResult(toolCall, "Cancelled");
    try {
      await store.ready();
    } catch (error) {
      return toolErrorResult(
        toolCall,
        normalizeErrorMessage(error, "Dispatch could not load the subagent roster."),
      );
    }
    const parsed = normalizeDispatchPlan(toolCall.arguments, {
      roles: enabledRoles,
      forceReadonly: params.forceReadonly,
      userRequest: params.userRequest,
    });
    if (!parsed.ok) {
      return toolErrorResult(
        toolCall,
        `Invalid dispatch plan; fix these and call Dispatch again:\n- ${parsed.issues.join("\n- ")}`,
      );
    }
    const conversationId = params.conversationId?.trim() || store.conversationId;
    if (!conversationId) {
      return toolErrorResult(
        toolCall,
        "Dispatch requires an attached conversation; use Agent for this turn instead.",
      );
    }
    void runDispatchPlan(parsed.plan, toolCall, signal, context).catch((error) => {
      console.warn("dispatch plan failed", error);
    });
    return {
      role: "toolResult",
      toolCallId: toolCall.id,
      toolName: toolCall.name,
      content: [{ type: "text", text: renderDispatchReceipt(parsed.plan) }],
      details: {
        kind: "subagent_dispatch",
        status: "running",
        waves: parsed.plan.waves.map((wave) => wave.map((task) => task.key)),
        tasks: parsed.plan.tasks.map((task) => ({
          key: task.key,
          title: task.title,
          roleId: task.roleId,
          mode: task.mode,
          applyPolicy: task.applyPolicy,
          dependsOn: task.dependsOn,
        })),
      },
      isError: false,
      timestamp: Date.now(),
    };
  }

  return {
    groupId: "subagent",
    tools: [toolAgent, toolDispatch],
    executeToolCall: (toolCall, signal, context) =>
      toolCall.name === DISPATCH_TOOL_NAME
        ? executeDispatchToolCall(toolCall, signal, context)
        : executeAgentToolCall(toolCall, signal, context),
    metadataByName: createBuiltinMetadataMap([
      [
        AGENT_TOOL_NAME,
        {
          groupId: "subagent",
          kind: "subagent_batch",
          isReadOnly: false,
          displayCategory: "system",
        },
      ],
      [
        DISPATCH_TOOL_NAME,
        {
          groupId: "subagent",
          kind: "subagent_dispatch",
          isReadOnly: false,
          displayCategory: "system",
        },
      ],
    ]),
  };
}
