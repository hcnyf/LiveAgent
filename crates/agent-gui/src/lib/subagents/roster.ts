import type { SubagentRole } from "@liveagent/ui/lib/settings";
import type {
  SubagentRoleEntry,
  SubagentRosterEntry,
  SubagentTemplateEntry,
} from "@liveagent/ui/lib/subagents/protocol";
import type { SubagentIdentity, SubagentRunSummary, SubagentSpec, SubagentTemplate } from "./types";
import { truncateText } from "./utils";

const MAX_LISTED_AGENTS = 12;
const MAX_REMINDER_FIELD_CHARS = 360;

export function titleizeStableId(value: string) {
  const words = value
    .trim()
    .split(/[^a-zA-Z0-9]+/g)
    .filter(Boolean);
  if (words.length === 0) return "";
  return words.map((word) => `${word.slice(0, 1).toUpperCase()}${word.slice(1)}`).join(" ");
}

/**
 * Create the persistent identity for a new stable agent id. Creation fields
 * are honored verbatim; missing fields are derived mechanically from the id
 * or the referenced template — never inferred from prompt text.
 */
export function createSubagentIdentity(params: {
  parentConversationId: string;
  toolCallId: string;
  spec: SubagentSpec;
  template?: SubagentTemplate;
  role?: SubagentRole;
  now: number;
}): SubagentIdentity {
  const name =
    params.spec.name?.trim() ||
    params.role?.name.trim() ||
    params.template?.name.trim() ||
    titleizeStableId(params.spec.id) ||
    params.spec.id;
  const role =
    params.spec.role?.trim() ||
    params.role?.description.trim() ||
    params.role?.name.trim() ||
    params.template?.description.trim() ||
    name;
  return {
    parentConversationId: params.parentConversationId,
    agentId: params.spec.id,
    name,
    role,
    roleId: params.role?.id ?? params.spec.roleId,
    identityPrompt: params.spec.identity?.trim() ?? "",
    templateId: params.template?.id ?? params.spec.templateId,
    lastMode: params.spec.mode,
    createdToolCallId: params.toolCallId,
    createdAt: params.now,
    updatedAt: params.now,
  };
}

/**
 * 角色是身份的唯一来源：只要角色解析成功，身份的展示名（以及 role 标签）就归一到角色名。
 *
 * 复用已有身份时，库里可能存着模型当年随手写的 name（与角色名不一致，卡片标题取的正是它），
 * 这里一次性归一；调用方据此把这次归一落库，旧记录随之修好。没匹配到角色时原样返回。
 */
export function alignIdentityWithRole(params: {
  identity: SubagentIdentity;
  role?: SubagentRole;
}): SubagentIdentity {
  const roleName = params.role?.name.trim();
  if (!roleName) return params.identity;
  if (
    params.identity.name === roleName &&
    params.identity.role === roleName &&
    params.identity.roleId === params.role?.id
  ) {
    return params.identity;
  }
  return {
    ...params.identity,
    name: roleName,
    role: roleName,
    roleId: params.role?.id,
  };
}

export function buildRosterEntries(
  identities: Iterable<SubagentIdentity>,
  latestRunsByAgent: Map<string, SubagentRunSummary>,
): SubagentRosterEntry[] {
  const entries: SubagentRosterEntry[] = [];
  for (const identity of identities) {
    const latestRun = latestRunsByAgent.get(identity.agentId);
    entries.push({
      id: identity.agentId,
      name: identity.name,
      role: identity.role,
      lastMode: identity.lastMode,
      lastStatus: latestRun?.status,
      lastSummary: latestRun?.summary ? truncateText(latestRun.summary, 500) : undefined,
    });
  }
  return entries;
}

export function buildTemplateEntries(templates: SubagentTemplate[]): SubagentTemplateEntry[] {
  return templates.map((template) => ({
    id: template.id,
    name: template.name,
    description: template.description || undefined,
  }));
}

/** Roster block embedded in the Agent tool description. */
export function formatRoster(entries: SubagentRosterEntry[]) {
  if (entries.length === 0) {
    return "No existing agents are recorded for this parent conversation.";
  }
  return entries
    .slice(0, MAX_LISTED_AGENTS)
    .map((entry) => {
      const status = entry.lastStatus ? ` status=${entry.lastStatus}` : "";
      const summary = entry.lastSummary ? ` summary=${entry.lastSummary}` : "";
      return `id=${entry.id} name=${entry.name} role=${entry.role} mode=${entry.lastMode}${status}${summary}`;
    })
    .join("\n");
}

/** 角色 roster：名字 + 强项 + 模型，主模型据此点名或按强项选择。 */
export function buildRoleEntries(
  roles: readonly SubagentRole[],
  modelLabelForRole: (role: SubagentRole) => string,
): SubagentRoleEntry[] {
  return roles.map((role) => ({
    id: role.id,
    name: role.name,
    description: role.description.trim() || undefined,
    strengths: role.strengths,
    modelLabel: modelLabelForRole(role),
  }));
}

/** Role block embedded in the Agent tool description. */
export function formatRoles(entries: SubagentRoleEntry[]) {
  if (entries.length === 0) return "No configured subagent roles are available.";
  return entries
    .slice(0, MAX_LISTED_AGENTS)
    .map((entry) => {
      const strengths = entry.strengths.length > 0 ? ` strengths=${entry.strengths.join("/")}` : "";
      const description = entry.description ? ` - ${entry.description}` : "";
      return `${entry.id} (${entry.name})${strengths} model=${entry.modelLabel}${description}`;
    })
    .join("\n");
}

/** Template block embedded in the Agent tool description. */
export function formatTemplates(entries: SubagentTemplateEntry[]) {
  if (entries.length === 0) return "No enabled AGENTS templates are available.";
  return entries
    .slice(0, MAX_LISTED_AGENTS)
    .map((entry) => {
      const description = entry.description ? ` - ${entry.description}` : "";
      return `${entry.id} (${entry.name})${description}`;
    })
    .join("\n");
}

function truncateReminderField(value: string, maxChars = MAX_REMINDER_FIELD_CHARS) {
  const text = value.trim().replace(/\s+/g, " ");
  if (text.length <= maxChars) return text;
  return `${text.slice(0, maxChars)}...`;
}

/**
 * 归一化身份列表：过滤空 id/name、按 agentId 排序、按上限截断。
 * 稳定段与易变段共用同一份选择结果，保证两段的截断口径一致——否则会出现
 * “稳定段列了某个 agent、易变段却没有它”的错位。
 *
 * 排序**不用 `localeCompare`**：它依赖 locale 与 ICU 版本，同样输入在不同环境下
 * 可能给出不同顺序，等于凭空制造前缀差异
 * （见 spec/liveagent/frontend/prompt-cache-stability.md 的 Common Mistake 一节）。
 * 归一化本身也是必需的：`listIdentities()` 按 `updatedAt` 倒序返回，任一身份被更新
 * 都会改变返回顺序，而稳定段要求“身份集合不变则字节不变”。
 * 代价是超过上限时列出的不再是最近更新的 12 个，而是 id 序最靠前的 12 个。
 */
function selectListedIdentities(identities: SubagentIdentity[]) {
  const usable = identities
    .filter((identity) => identity.agentId.trim() && identity.name.trim())
    .sort((a, b) => (a.agentId < b.agentId ? -1 : a.agentId > b.agentId ? 1 : 0));
  return {
    listed: usable.slice(0, MAX_LISTED_AGENTS),
    omittedCount: Math.max(0, usable.length - MAX_LISTED_AGENTS),
  };
}

/**
 * System-prompt reminder for the parent agent listing existing subagents,
 * so follow-up user requests are routed to the stable ids instead of the
 * parent impersonating them.
 *
 * 只含身份字段（id / name / role）：身份集合不变则字节不变，可以安全地待在
 * systemPrompt 里。mode 不属于身份——它随每次 Agent 调用变化（lastMode），
 * 放这里会破坏稳定段的字节稳定性，因此与运行状态（status / last_task /
 * last_summary）一样由 buildRosterRunStatusSection 单独渲染并后置到消息尾部。
 */
export function buildRosterIdentitySection(params: { identities: SubagentIdentity[] }) {
  const { listed, omittedCount } = selectListedIdentities(params.identities);
  if (listed.length === 0) return "";

  const agentLines = listed.map((identity) => {
    const fields = [
      `id=${identity.agentId}`,
      `name=${truncateReminderField(identity.name, 120)}`,
      `role=${truncateReminderField(identity.role, 160)}`,
    ];
    return `- ${fields.join(" ")}`;
  });

  if (omittedCount > 0) {
    agentLines.push(`- ... ${omittedCount} more omitted`);
  }

  return [
    "Existing delegated agents in this parent conversation:",
    ...agentLines,
    "",
    "If the latest user message is addressed to these existing agents, experts, or the previous team — or asks them to continue, revise, compare, or discuss a follow-up — call Agent again with an `agents` entry per existing id. Do not impersonate those agents from the parent transcript.",
    "Agent resumes each id's previous private context by default, so put only the new user request and any necessary parent-visible context in each resumed agent's prompt. Do not restate name, identity, or template for an existing id — but still include `role` (the host requires it on every entry). Set resume=false only when the user asks to replace, rebuild, or start fresh.",
    "For simple parent-level summaries of already returned reports, you may answer directly without calling Agent.",
  ].join("\n");
}

/**
 * 角色政策段：进**主会话**的 system prompt，告诉主模型什么时候该把活派给谁。
 *
 * 为什么不能只靠 Agent 工具描述：工具描述是"调用时才看"的，主模型很容易先自己答完
 * 再想起有子代理。角色匹配（尤其是"没点名、但任务属于某角色强项"）必须在 system 层
 * 明确写成政策，才稳定生效。文本必须纯函数（同样输入恒等），否则会作废前缀缓存。
 */
export function buildRolesIdentitySection(params: {
  roles: readonly SubagentRole[];
  /** 仅派发模式：主会话没有写文件工具，改代码只能派给角色。 */
  delegateOnly?: boolean;
}) {
  const roles = params.roles.filter((role) => role.enabled);
  if (roles.length === 0) return "";
  const lines = roles.map((role) => {
    const fields = [
      `id=${role.id}`,
      `name=${truncateReminderField(role.name, 60)}`,
      role.strengths.length > 0
        ? `strengths=${role.strengths.map((tag) => truncateReminderField(tag, 24)).join("/")}`
        : null,
      role.followSessionModel ? "model=session" : `model=${truncateReminderField(role.model, 80)}`,
    ].filter((field): field is string => Boolean(field));
    const description = role.description.trim();
    return `- ${fields.join(" ")}${description ? ` — ${truncateReminderField(description, 120)}` : ""}`;
  });
  return [
    ...(params.delegateOnly
      ? [
          "Delegate-only mode is ON: Write/Edit/Delete are not available in this session. Every file or code change must be delegated to a role; keep this session ready to receive new requests.",
        ]
      : []),
    "Configured subagent roles (delegation policy):",
    ...lines,
    "",
    `DISPATCH CONTRACT (host-enforced — single task uses this exact flat call): Agent({ "role": "<one of: ${roles.map((role) => role.name).join(", ")}>", "prompt": "<complete task: goal + constraints + acceptance criteria>" })`,
    '- For parallel jobs use the batch form: Agent({ "agents": [ { "role": ..., "prompt": ... } ] }). Every entry MUST include `role` (an enabled role id or exact name from the list above) and a non-empty `prompt`. Role is the only identity source; never invent a label or omit it.',
    "Before calling Agent/Dispatch (host-enforced; violating any item rejects the whole call with a structured error):",
    "- `agents[]` entries (and Dispatch `tasks[]`) MUST include `role` set to an enabled role id or exact name from the list above. The tool schema lists the allowed values, so never invent a label; if `role` is missing, the host can only recover a role explicitly named in the latest user message, otherwise the whole call is rejected.",
    "- If the latest user message names a role, use that exact role. A different role is rejected.",
    "- `prompt` MUST be a non-empty, self-contained task description (include the user's goal and key constraints).",
    "- Use only documented fields; omit `id` for a fresh agent, pass an existing `id` only to resume it.",
    "- Do NOT pre-check tool/MCP availability for a delegated job: do not call McpManager (list/tools/test/diagnose) or ToolSearch just to inspect what a subagent might use. Dispatch first with only the task, constraints and acceptance criteria — every subagent has its own tool registry (including enabled MCP business tools) and decides which tools to use. Availability pre-checks apply only to work you perform yourself — this overrides any general rule that requires checking tool availability before searching or delegating.",
    "Default to delegating: the parent session routes work to a role and reviews the result rather than doing the work itself.",
    "If the user names a role (by its name or id), the dispatch MUST use that role — the host enforces this and rejects a mismatch.",
    "Pass role on EVERY delegated agent entry — including when you resume an existing agent id or only restate the task. The host enforces this: an unknown role label or an entry that resolves to no enabled role rejects the whole call with a structured error (there is no silent fallback to the session model).",
    "If the request clearly falls within a role's strengths, delegate to that role instead of answering it yourself. Do not pre-answer and then delegate.",
    "Delegation changes who executes the work, not the standard the result has to meet. The host already hands every subagent the parent's own rule text (global template and workspace prompt) and tells it that this subagent contract wins, so do not copy the rulebook into the task: restate the task, its scope, and any constraint specific to this job — target sources, deadline, what counts as done.",
    'Answer directly only when no configured role fits, the matching role is disabled, or the work needs an exchange with the user that a one-shot subagent cannot have. "I could finish faster myself", "the subagent\'s model may be weaker", or "let me search once first" are not reasons to skip a role that fits.',
    "If no configured role fits the request, answer directly — do not dispatch an anonymous subagent (rejected while roles are configured).",
  ].join("\n");
}

/**
 * roster 的易变段：只含随子代理 run 推进而变的字段。
 *
 * 与稳定段共用 selectListedIdentities 的选择结果，所以列出的 id 必定是稳定段的子集；
 * 没有历史 run 的身份不出现（与拆分前“无 latestRun 就不带这些字段”同口径）。
 *
 * 纯函数：不含时间量、不含随机量，同样输入恒等输出——调用方据此用“输出是否与上次
 * 相同”判定要不要投递。
 */
export function buildRosterRunStatusSection(params: {
  identities: SubagentIdentity[];
  latestRunsByAgent: Map<string, SubagentRunSummary>;
}) {
  const { listed } = selectListedIdentities(params.identities);

  const agentLines: string[] = [];
  for (const identity of listed) {
    const latestRun = params.latestRunsByAgent.get(identity.agentId);
    if (!latestRun) continue;
    const fields = [
      `id=${identity.agentId}`,
      `status=${latestRun.status}`,
      // mode 随每次 Agent 调用变化，从身份段移到这里；仍是确定性字段，不破坏纯函数约定。
      `mode=${identity.lastMode}`,
      `last_task=${truncateReminderField(latestRun.prompt)}`,
    ];
    if (latestRun.summary) {
      fields.push(`last_summary=${truncateReminderField(latestRun.summary)}`);
    }
    agentLines.push(`- ${fields.join(" ")}`);
  }
  if (agentLines.length === 0) return "";

  return [
    "Latest run state of the delegated agents listed in the system prompt:",
    ...agentLines,
  ].join("\n");
}
