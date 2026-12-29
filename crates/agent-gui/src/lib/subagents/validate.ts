import type { SubagentRole } from "@liveagent/ui/lib/settings";
import { issue, type SubagentIssue } from "./errors";
import { type RoleMatch, resolveRoleRef, resolveSubagentRole } from "./roleRouting";
import {
  DEFAULT_CONCURRENCY,
  MAX_AGENTS,
  SUBAGENT_BROADCAST_RECIPIENT,
  SUBAGENT_ID_PATTERN,
  SUBAGENT_PARENT_ID,
  type SubagentApplyPolicy,
  type SubagentIdentity,
  type SubagentMode,
  type SubagentSpec,
  type SubagentTemplate,
} from "./types";
import { rolesNamedInUserRequest } from "./userRequest";
import { asObject, clampInteger, optionalString } from "./utils";

const MAX_USER_REQUEST_CHARS = 4_000;

type RoleSource = "explicit" | "name" | "identity" | "user" | "strengths";

export type ResolvedSubagentSpec = {
  spec: SubagentSpec;
  existingIdentity?: SubagentIdentity;
  template?: SubagentTemplate;
  /** 解析到的配置角色（显式点名 / 名字命中 / 身份继承 / 强项兜底）。 */
  role?: SubagentRole;
  /** 角色来自哪一级解析，用于排障与卡片提示。 */
  roleSource?: RoleSource;
  /** 模型给了角色标签却没匹配到任何配置角色（卡片要说明"跟随主会话模型"）。 */
  roleUnmatched?: boolean;
  /** 强项兜底命中时带上匹配详情，卡片据此解释“为什么是它”。 */
  roleMatch?: RoleMatch;
};

export type ParsedSubagentBatch = {
  agents: ResolvedSubagentSpec[];
  concurrency: number;
  /** 后台派发：不等子代理跑完就返回，结果稍后回传。 */
  background: boolean;
};

export type ParseBatchResult =
  | { ok: true; batch: ParsedSubagentBatch }
  | { ok: false; issues: SubagentIssue[] };

export function normalizeLookupKey(value: string) {
  return value.trim().toLowerCase();
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

function fitAgentId(prefix: string, hash: string): string {
  const slug = prefix
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/^[^A-Za-z0-9]+/, "")
    .slice(0, 48)
    .replace(/[-.]+$/, "");
  const candidate = `${slug || "agent"}-${hash}`;
  if (SUBAGENT_ID_PATTERN.test(candidate)) return candidate;
  return `agent-${hash}`;
}

/** 显式给了 id 但含中文/空格/超长等不符合规范字符时，确定性地转成一个合法 id（同输入同结果）。 */
function normalizeProvidedAgentId(raw: string): string {
  if (SUBAGENT_ID_PATTERN.test(raw)) return raw;
  return fitAgentId(raw, fnv1aHex(normalizeLookupKey(raw)));
}

/**
 * 省略 id（或空串）时按角色/name 派生稳定 id：同一角色反复「省略 id 派发」会命中同一个
 * 子会话身份（可自然续跑、上下文连续），同时严格符合 SUBAGENT_ID_PATTERN。
 */
function deriveOmittedAgentId(params: {
  roleId?: string;
  role?: string;
  name?: string;
  index: number;
}): string {
  if (params.roleId) {
    const compact = params.roleId.replace(/[^A-Za-z0-9]/g, "");
    return fitAgentId(`role-${compact.slice(0, 20) || "r"}`, fnv1aHex(params.roleId));
  }
  if (params.role) {
    return fitAgentId("role", fnv1aHex(normalizeLookupKey(params.role)));
  }
  if (params.name) {
    return fitAgentId(params.name, fnv1aHex(normalizeLookupKey(params.name)));
  }
  return fitAgentId(`agent-${params.index + 1}`, fnv1aHex(String(params.index)));
}

export function createTemplateLookup(templates: SubagentTemplate[]) {
  const byKey = new Map<string, SubagentTemplate>();
  for (const template of templates) {
    if (template.id.trim()) byKey.set(normalizeLookupKey(template.id), template);
    if (template.name.trim()) byKey.set(normalizeLookupKey(template.name), template);
  }
  return byKey;
}

const KNOWN_AGENT_KEYS = new Set([
  "id",
  "prompt",
  "name",
  "role",
  "identity",
  "template",
  "mode",
  "apply_policy",
  "allowed_output_paths",
  "resume",
  "retain_worktree",
]);

const MODES = new Set<SubagentMode>(["readonly", "worktree"]);
const APPLY_POLICIES = new Set<SubagentApplyPolicy>(["none", "explicit", "auto"]);

function parseOptionalBoolean(
  value: unknown,
  field: string,
  agentId: string | undefined,
  issues: SubagentIssue[],
): boolean | undefined {
  if (typeof value === "undefined") return undefined;
  if (typeof value === "boolean") return value;
  issues.push(issue("invalid_arguments", `${field} must be a boolean when present.`, agentId));
  return undefined;
}

function parsePathList(
  value: unknown,
  agentId: string | undefined,
  issues: SubagentIssue[],
): string[] {
  if (typeof value === "undefined") return [];
  if (!Array.isArray(value)) {
    issues.push(
      issue(
        "invalid_arguments",
        "allowed_output_paths must be an array of workspace-relative path strings.",
        agentId,
      ),
    );
    return [];
  }
  const paths: string[] = [];
  for (const entry of value) {
    const text = typeof entry === "string" ? entry.trim() : "";
    if (!text) {
      issues.push(
        issue(
          "invalid_arguments",
          "allowed_output_paths entries must be non-empty strings.",
          agentId,
        ),
      );
      continue;
    }
    if (!paths.includes(text)) paths.push(text);
  }
  return paths;
}

function conflictFields(params: {
  identity: SubagentIdentity;
  /**
   * 模型传的 name。角色解析成功时传 undefined：身份由角色决定，name 只是别名，
   * 拿它去比对旧身份会把「同名不同角色」的历史记录误判成冲突。
   */
  name?: string;
  /**
   * 角色引用。调用方应传**解析后的角色名**：身份里存的就是角色名，而派发路径
   * （Dispatch 计划）传的是 roleId——拿原始串直接比对会把「同一个角色的两种写法」
   * 判成冲突。
   */
  role?: string;
  identityText?: string;
  templateId?: string;
}) {
  const mismatches: string[] = [];
  if (params.name && params.name !== params.identity.name) mismatches.push("name");
  if (params.role && params.role !== params.identity.role) mismatches.push("role");
  if (params.identityText && params.identityText !== params.identity.identityPrompt) {
    mismatches.push("identity");
  }
  if (
    params.templateId &&
    normalizeLookupKey(params.templateId) !== normalizeLookupKey(params.identity.templateId ?? "")
  ) {
    mismatches.push("template");
  }
  return mismatches;
}

/**
 * Validate and resolve one Agent tool call into a batch of runnable specs.
 * All-or-nothing: any issue rejects the whole call so no partial batch spawns.
 * No inference — mode/apply/paths must be stated; defaults are mechanical
 * (new agent -> readonly, resumed agent -> its last mode).
 */
function normalizeAgentCallArguments(raw: Record<string, unknown>): Record<string, unknown> {
  if (Array.isArray(raw.agents)) return raw;
  // 扁平单任务接口：Agent({ role, prompt, ... }) 等价于 agents:[{...}]。
  if (typeof raw.prompt === "string" || typeof raw.role === "string") {
    const { concurrency, background, ...entry } = raw;
    return {
      ...(concurrency !== undefined ? { concurrency } : {}),
      ...(background !== undefined ? { background } : {}),
      agents: [entry],
    };
  }
  return raw;
}

export function parseSubagentBatch(
  rawArgs: unknown,
  options: {
    identities: Map<string, SubagentIdentity>;
    templates: SubagentTemplate[];
    /** 配置的角色表（settings.system.subagentRoles）；缺省时退回旧的自由文本 role。 */
    roles?: SubagentRole[];
    /** Plan mode:强制一切子代理 readonly(worktree 请求成为错误而非静默降级)。 */
    forceReadonly?: boolean;
    /** 本轮用户原话（宿主注入）：用户点名角色时强制使用该角色。 */
    userRequest?: string;
  },
): ParseBatchResult {
  const issues: SubagentIssue[] = [];
  const args = normalizeAgentCallArguments(asObject(rawArgs));

  for (const key of Object.keys(args)) {
    if (key !== "agents" && key !== "concurrency" && key !== "background") {
      issues.push(
        issue(
          "invalid_arguments",
          `Unknown Agent parameter "${key}". Provide { agents: [...], concurrency?, background? } only.`,
        ),
      );
    }
  }

  const rawAgents = args.agents;
  if (!Array.isArray(rawAgents) || rawAgents.length === 0) {
    issues.push(
      issue("invalid_arguments", "agents must be a non-empty array of agent request objects."),
    );
    return { ok: false, issues };
  }
  if (rawAgents.length > MAX_AGENTS) {
    issues.push(
      issue(
        "invalid_arguments",
        `agents supports at most ${MAX_AGENTS} entries per call; got ${rawAgents.length}. Split dependent work across sequential calls.`,
      ),
    );
  }

  const identitiesByKey = new Map<string, SubagentIdentity>();
  for (const identity of options.identities.values()) {
    identitiesByKey.set(normalizeLookupKey(identity.agentId), identity);
  }
  const templateLookup = createTemplateLookup(options.templates);

  const configuredRoles = options.roles ?? [];
  // 用户本轮点名的启用角色：由宿主强制绑定（不依赖模型记得传 role）。
  const namedRoles = rolesNamedInUserRequest(options.userRequest, configuredRoles);
  const singleNamedRole = namedRoles.length === 1 ? namedRoles[0] : undefined;
  const roleListText = configuredRoles
    .filter((role) => role.enabled)
    .map((role) => `${role.name} (${role.id})`)
    .join(", ");
  const hostUserRequest = options.userRequest?.trim()
    ? options.userRequest.trim().slice(0, MAX_USER_REQUEST_CHARS)
    : undefined;
  const resolved: ResolvedSubagentSpec[] = [];
  const seenIds = new Map<string, string>();

  for (const [index, rawEntry] of rawAgents.entries()) {
    if (!rawEntry || typeof rawEntry !== "object" || Array.isArray(rawEntry)) {
      issues.push(issue("invalid_arguments", `agents[${index}] must be an object.`));
      continue;
    }
    const entry = asObject(rawEntry);
    const prompt = optionalString(entry.prompt) ?? "";
    const name = optionalString(entry.name);
    const role = optionalString(entry.role);
    const identityText = optionalString(entry.identity);
    const templateRef = optionalString(entry.template);
    const explicitRole = resolveRoleRef(configuredRoles, role);
    const nameRole = explicitRole ? undefined : resolveRoleRef(configuredRoles, name);
    // 用户原话点名了唯一角色、模型又没指定角色时，宿主直接把角色绑上（后面解析优先级里体现）。
    const userBoundRole =
      !explicitRole && !nameRole && singleNamedRole ? singleNamedRole : undefined;

    // id 可选：省略/空串时按角色（或 name）派生稳定 id；含中文等非法字符时自动规范化。
    // 不再因 id 写法问题拒绝整批派发（模型以角色名自然派发时经常省略 id 或写中文 id）。
    const providedId = optionalString(entry.id) ?? "";
    const autoDerivedId = providedId.length === 0;
    let id = providedId
      ? normalizeProvidedAgentId(providedId)
      : deriveOmittedAgentId({
          roleId: (explicitRole ?? nameRole ?? userBoundRole)?.id,
          role,
          name,
          index,
        });
    if (autoDerivedId) {
      // 同批对同一角色并行派多个任务且都没写 id：自动拆成独立实例后缀，不报重复 id。
      let ordinal = 2;
      while (seenIds.has(normalizeLookupKey(id))) {
        const suffix = `-${ordinal}`;
        id = `${id.slice(0, 64 - suffix.length)}${suffix}`;
        ordinal += 1;
      }
    }
    const agentRef = id;

    for (const key of Object.keys(entry)) {
      if (!KNOWN_AGENT_KEYS.has(key)) {
        issues.push(
          issue(
            "invalid_arguments",
            `Unknown agent field "${key}". Allowed fields: ${[...KNOWN_AGENT_KEYS].join(", ")}.`,
            agentRef,
          ),
        );
      }
    }

    if (!prompt) {
      issues.push(
        issue("invalid_arguments", "prompt is required and must be non-empty.", agentRef),
      );
    }

    const duplicateKey = normalizeLookupKey(id);
    if (seenIds.has(duplicateKey)) {
      issues.push(
        issue(
          "duplicate_agent_id",
          `Duplicate agent id "${id}" in one call. Merge both requests into one prompt for that agent.`,
          agentRef,
        ),
      );
    } else {
      seenIds.set(duplicateKey, id);
    }

    let template: SubagentTemplate | undefined;
    if (templateRef) {
      template = templateLookup.get(normalizeLookupKey(templateRef));
      if (!template) {
        issues.push(
          issue(
            "unknown_template",
            `Unknown template "${templateRef}". Only enabled AGENTS templates can be referenced.`,
            agentRef,
          ),
        );
      }
    }

    const existingIdentity = identitiesByKey.get(normalizeLookupKey(id));

    // 角色解析优先级：显式点名 > name 命中 > 既有身份上的角色 > 强项兜底（仅新身份）。
    //
    // 为什么补 name 与 identity 两级：模型经常在续派/并行时不写 role，只写 name
    // （甚至只复用 id），而身份里明明记着角色。旧实现一律当"没点名"，于是角色的提示词、
    // 强项与**模型**全部丢失，卡片却仍显示角色名（来自 name/身份）——看起来"角色对了、
    // 模型不对"，实测就是这么发生的。
    //
    // 仍然保留一条约束：复用已有身份时不做强项兜底（续跑被静默换人比"没匹配上"更难查）。
    //
    // 顺序说明：name→role 查找用**原始** name（上面已完成）；展示名归一排在冲突检查之前。
    const identityRole =
      explicitRole || nameRole
        ? undefined
        : resolveRoleRef(configuredRoles, existingIdentity?.role);
    const boundUserRole = explicitRole || nameRole || identityRole ? undefined : userBoundRole;
    const autoRole =
      existingIdentity || explicitRole || nameRole || identityRole || boundUserRole
        ? undefined
        : resolveSubagentRole({ roles: configuredRoles, roleRef: role, prompt });
    const resolvedRole = explicitRole
      ? { role: explicitRole, source: "explicit" as const }
      : nameRole
        ? { role: nameRole, source: "name" as const }
        : identityRole
          ? { role: identityRole, source: "identity" as const }
          : boundUserRole
            ? { role: boundUserRole, source: "user" as const }
            : autoRole
              ? { role: autoRole.role, source: "strengths" as const, match: autoRole.match }
              : undefined;
    const effectiveRole = resolvedRole?.role;
    const roleSource = resolvedRole?.source;
    const roleMatch = resolvedRole && "match" in resolvedRole ? resolvedRole.match : undefined;
    // 只有在"确实配了角色表"时才提示未匹配：没配置角色的用户写自由文本 role 是正常用法。
    const roleUnmatched = Boolean(role?.trim() && !effectiveRole && configuredRoles.length > 0);

    // 派发规则的工程硬约束（配了角色表时）：
    // - role 必须命中一个启用的配置角色（未知角色直接拒绝，不再静默回落到主会话模型）；
    // - 任何路径都没解析出角色也拒绝（不允许匿名子代理用主会话模型跑）；
    // - 用户原话点名了唯一角色时，解析结果必须是它（点名 HAC 却派给别人/不传都会被拒）。
    if (configuredRoles.length > 0) {
      const firstRoleName = configuredRoles[0]?.name ?? "<role name>";
      const exampleCall = `{"role":"${firstRoleName}","prompt":"<complete task + constraints>"}`;
      if (role?.trim() && !explicitRole) {
        issues.push(
          issue(
            "unknown_role",
            `Unknown role "${role}". Use role=<name or id> from enabled roles: ${roleListText}. Correct call shape: ${exampleCall}`,
            agentRef,
          ),
        );
      } else if (!effectiveRole) {
        issues.push(
          issue(
            "role_required",
            `Every delegated agent must resolve to an enabled role. Add role=<name or id> from: ${roleListText}. Correct call shape: ${exampleCall}`,
            agentRef,
          ),
        );
      } else if (singleNamedRole && effectiveRole.id !== singleNamedRole.id) {
        issues.push(
          issue(
            "role_mismatch",
            `The latest user message names role "${singleNamedRole.name}". Use role="${singleNamedRole.name}" (id=${singleNamedRole.id}) for this dispatch instead of "${effectiveRole.name}". Correct call shape: {"role":"${singleNamedRole.name}","prompt":"<complete task + constraints>"}`,
            agentRef,
          ),
        );
      }
    }

    if (existingIdentity) {
      const mismatches = conflictFields({
        identity: existingIdentity,
        // 角色是身份的唯一来源：角色解析成功时，模型写的 name 不参与冲突比较。
        // 否则旧身份（persisted name=克劳德、role=小大老师）下次续派会被误判 identity_conflict。
        name: effectiveRole ? undefined : name,
        // 角色名比较用解析结果：身份里存的是角色名，而派发可能传的是 roleId。
        role: effectiveRole?.name ?? role,
        identityText,
        templateId: template?.id ?? templateRef,
      });
      if (mismatches.length > 0) {
        issues.push(
          issue(
            "identity_conflict",
            `Agent "${id}" already exists with a stored identity; conflicting field(s): ${mismatches.join(", ")}. Omit creation fields to reuse it, or pick a new id for a genuinely new persona.`,
            agentRef,
          ),
        );
      }
    }

    const rawMode = optionalString(entry.mode);
    let mode: SubagentMode;
    if (rawMode) {
      if (!MODES.has(rawMode as SubagentMode)) {
        issues.push(
          issue(
            "invalid_arguments",
            `mode must be "readonly" or "worktree"; got "${rawMode}".`,
            agentRef,
          ),
        );
        mode = "readonly";
      } else if (options.forceReadonly && rawMode === "worktree") {
        // Plan mode 下 worktree 是明确冲突,按仓库取向报错而非静默降级:
        // 模型应改用 readonly 调研,文件改动留到计划批准后的执行轮。
        issues.push(
          issue(
            "invalid_arguments",
            "Plan mode is active: subagents are readonly-only. Use mode=readonly (or omit mode); do file changes after the plan is approved.",
            agentRef,
          ),
        );
        mode = "readonly";
      } else {
        mode = rawMode as SubagentMode;
      }
    } else if (options.forceReadonly) {
      // 缺省也强制 readonly:复用的 worktree 身份在 plan mode 里同样只读。
      mode = "readonly";
    } else {
      mode = existingIdentity?.lastMode ?? effectiveRole?.mode ?? "readonly";
    }

    const rawApplyPolicy = optionalString(entry.apply_policy);
    let applyPolicy: SubagentApplyPolicy = "none";
    if (rawApplyPolicy) {
      if (!APPLY_POLICIES.has(rawApplyPolicy as SubagentApplyPolicy)) {
        issues.push(
          issue(
            "invalid_arguments",
            `apply_policy must be "none", "explicit", or "auto"; got "${rawApplyPolicy}".`,
            agentRef,
          ),
        );
      } else if (mode !== "worktree") {
        issues.push(
          issue(
            "invalid_arguments",
            "apply_policy is only valid with mode=worktree. Readonly agents cannot write files.",
            agentRef,
          ),
        );
      } else {
        applyPolicy = rawApplyPolicy as SubagentApplyPolicy;
      }
    }

    const allowedOutputPaths = parsePathList(entry.allowed_output_paths, agentRef, issues);
    if (allowedOutputPaths.length > 0 && applyPolicy !== "explicit") {
      issues.push(
        issue(
          "invalid_arguments",
          "allowed_output_paths requires apply_policy=explicit (and mode=worktree).",
          agentRef,
        ),
      );
    }
    if (applyPolicy === "explicit" && allowedOutputPaths.length === 0) {
      issues.push(
        issue(
          "invalid_arguments",
          "apply_policy=explicit requires at least one allowed_output_paths entry.",
          agentRef,
        ),
      );
    }

    // 省略 id（宿主自动派生稳定角色 id）时默认新上下文：反复按角色派发任务不继承旧会话，
    // 避免一次异常派发污染后续；显式 id 仍默认续跑，显式传 resume 时以传值为准。
    const resume = parseOptionalBoolean(entry.resume, "resume", agentRef, issues) ?? !autoDerivedId;
    const retainWorktree =
      parseOptionalBoolean(entry.retain_worktree, "retain_worktree", agentRef, issues) ?? false;

    resolved.push({
      spec: {
        id,
        prompt,
        // 角色是身份的唯一来源：角色解析成功（explicit / name / identity / strengths 任一）
        // 时展示名就是角色名，模型传的 name 不得覆盖它；没匹配到角色才用模型给的 name，
        // 缺省留空由下游回退 id。
        name: effectiveRole?.name ?? name,
        role: effectiveRole?.name ?? role,
        roleId: effectiveRole?.id,
        userRequest: hostUserRequest,
        identity: identityText,
        templateId: template?.id ?? existingIdentity?.templateId,
        mode,
        applyPolicy,
        allowedOutputPaths,
        resume,
        retainWorktree,
      },
      existingIdentity,
      template,
      role: effectiveRole,
      roleSource,
      roleUnmatched,
      roleMatch,
    });
  }

  if (issues.length > 0) {
    return { ok: false, issues };
  }

  const concurrency = Math.min(
    resolved.length,
    clampInteger(args.concurrency, DEFAULT_CONCURRENCY, 1, MAX_AGENTS),
  );
  return {
    ok: true,
    // 默认后台派发（super-agent 语义）：主会话派完活就能继续；需要本轮拿到报告时
    // 显式传 background=false。
    batch: { agents: resolved, concurrency, background: args.background !== false },
  };
}

export type RecipientValidation =
  | { ok: true; recipientId: string }
  | { ok: false; message: string };

/**
 * Resolve and validate a SendMessage recipient against the live roster.
 * Unknown recipients are rejected so a typo can never create a message
 * nobody will ever read.
 */
export function validateRecipient(params: {
  to: unknown;
  channel?: string;
  senderId: string;
  knownAgentIds: Iterable<string>;
}): RecipientValidation {
  const known = new Map<string, string>();
  for (const idValue of params.knownAgentIds) {
    const id = idValue.trim();
    if (id) known.set(normalizeLookupKey(id), id);
  }
  const describeValid = () => {
    const ids = [...known.values()];
    const targets = [
      params.senderId === SUBAGENT_PARENT_ID ? "" : `"${SUBAGENT_PARENT_ID}"`,
      `"${SUBAGENT_BROADCAST_RECIPIENT}"`,
      ...ids.filter((id) => id !== params.senderId).map((id) => `"${id}"`),
    ].filter(Boolean);
    return targets.length > 0
      ? `Valid recipients: ${targets.join(", ")}.`
      : "No recipients available.";
  };

  const raw = typeof params.to === "string" ? params.to.trim() : "";
  if (!raw) {
    if (params.channel === "shared") {
      return { ok: true, recipientId: SUBAGENT_BROADCAST_RECIPIENT };
    }
    return {
      ok: false,
      message: `SendMessage requires "to" unless channel=shared (which broadcasts to *). ${describeValid()}`,
    };
  }
  if (raw === SUBAGENT_BROADCAST_RECIPIENT) {
    return { ok: true, recipientId: SUBAGENT_BROADCAST_RECIPIENT };
  }
  if (normalizeLookupKey(raw) === SUBAGENT_PARENT_ID) {
    if (params.senderId === SUBAGENT_PARENT_ID) {
      return {
        ok: false,
        message: `The parent agent cannot send a message to itself. ${describeValid()}`,
      };
    }
    return { ok: true, recipientId: SUBAGENT_PARENT_ID };
  }
  const canonical = known.get(normalizeLookupKey(raw));
  if (!canonical) {
    return {
      ok: false,
      message: `Unknown recipient "${raw}". ${describeValid()}`,
    };
  }
  return { ok: true, recipientId: canonical };
}
