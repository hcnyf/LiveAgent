import type { SubagentRole } from "@liveagent/ui/lib/settings";
import { resolveRoleRef, routeRoleByStrengths } from "./roleRouting";
import { MAX_AGENTS, type SubagentApplyPolicy, type SubagentMode } from "./types";
import { rolesNamedInUserRequest } from "./userRequest";

/**
 * 派发计划的解析与分波。
 *
 * 主会话只负责「拆成几个任务、各自交给谁」，具体的执行顺序、依赖等待、波次派发
 * 由宿主确定性地完成：同一波并行，有依赖的任务等上游完成。这里只做纯计算，
 * 不碰运行时，方便单测。
 */

export const MAX_DISPATCH_TASKS = 16;
const TASK_KEY_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

export type DispatchTask = {
  key: string;
  title: string;
  prompt: string;
  /** 解析到的角色 id（可能为空：没有匹配角色）。 */
  roleId?: string;
  roleName?: string;
  mode: SubagentMode;
  applyPolicy: SubagentApplyPolicy;
  allowedOutputPaths: string[];
  dependsOn: string[];
};

export type DispatchPlan = {
  tasks: DispatchTask[];
  /** 按依赖分层后的执行波次；同一波可并行，波与波串行。 */
  waves: DispatchTask[][];
  concurrency: number;
};

export type DispatchPlanResult = { ok: true; plan: DispatchPlan } | { ok: false; issues: string[] };

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.map((entry) => readString(entry)).filter(Boolean);
}

/**
 * 校验并归一化 `Dispatch` 的参数。
 *
 * 依赖环、未知依赖、重复 key 都直接拒绝——计划一旦开跑就没法回头改顺序，
 * 宁可在派发前把错误还给主模型重写。
 */
export function normalizeDispatchPlan(
  args: unknown,
  options: {
    roles?: readonly SubagentRole[];
    forceReadonly?: boolean;
    /** 本轮用户原话：任务漏传 role 时按用户点名的唯一角色补回。 */
    userRequest?: string;
  } = {},
): DispatchPlanResult {
  const record = asRecord(args);
  const rawTasks = Array.isArray(record.tasks) ? record.tasks : [];
  const issues: string[] = [];
  if (rawTasks.length === 0) issues.push("tasks must contain at least one entry.");
  if (rawTasks.length > MAX_DISPATCH_TASKS) {
    issues.push(`tasks supports at most ${MAX_DISPATCH_TASKS} entries; got ${rawTasks.length}.`);
  }

  const tasks: DispatchTask[] = [];
  const seen = new Set<string>();
  rawTasks.forEach((raw, index) => {
    const entry = asRecord(raw);
    const key = readString(entry.key);
    const ref = `tasks[${index}]`;
    if (!key) {
      issues.push(`${ref}.key is required.`);
      return;
    }
    if (!TASK_KEY_PATTERN.test(key)) {
      issues.push(
        `${ref}.key must match ${TASK_KEY_PATTERN.source} (letters, digits, dots, dashes, underscores).`,
      );
      return;
    }
    if (seen.has(key)) {
      issues.push(`${ref}.key "${key}" is duplicated; every task needs a unique key.`);
      return;
    }
    seen.add(key);

    const prompt = typeof entry.prompt === "string" ? entry.prompt.trim() : "";
    if (!prompt) {
      issues.push(`${ref}.prompt is required.`);
      return;
    }

    const rawMode = readString(entry.mode);
    let mode: SubagentMode = "worktree";
    if (rawMode) {
      if (rawMode !== "readonly" && rawMode !== "worktree") {
        issues.push(`${ref}.mode must be "readonly" or "worktree"; got "${rawMode}".`);
        return;
      }
      mode = rawMode;
    }
    if (options.forceReadonly) {
      if (mode === "worktree") {
        issues.push(`${ref}.mode=worktree is not available in this turn (plan mode).`);
        return;
      }
      mode = "readonly";
    }

    const rawPolicy = readString(entry.apply_policy);
    let applyPolicy: SubagentApplyPolicy = "none";
    if (rawPolicy) {
      if (rawPolicy !== "none" && rawPolicy !== "auto" && rawPolicy !== "explicit") {
        issues.push(
          `${ref}.apply_policy must be "none", "auto", or "explicit"; got "${rawPolicy}".`,
        );
        return;
      }
      applyPolicy = rawPolicy;
    }
    if (mode !== "worktree" && applyPolicy !== "none") {
      issues.push(`${ref}.apply_policy is only valid with mode=worktree.`);
      return;
    }
    const allowedOutputPaths = readStringArray(entry.allowed_output_paths);
    if (applyPolicy === "explicit" && allowedOutputPaths.length === 0) {
      issues.push(`${ref}.apply_policy=explicit requires at least one allowed_output_paths entry.`);
      return;
    }

    const roleRef = readString(entry.role);
    let role: SubagentRole | undefined;
    if (roleRef) {
      role = resolveRoleRef(options.roles, roleRef);
      if (!role) {
        issues.push(
          `${ref}.role "${roleRef}" does not match an enabled role; use a configured role name or id.`,
        );
        return;
      }
    } else {
      // 没点名就按这条任务自己的描述匹配强项；仍匹配不到时，如果用户原话点名了
      // 唯一角色，宿主直接补回该角色（上游截断可能把 role 字段整个丢掉）。
      role = routeRoleByStrengths(options.roles, prompt)?.role;
      if (!role) {
        const named = rolesNamedInUserRequest(options.userRequest, options.roles);
        if (named.length === 1) role = named[0];
      }
      if (!role && (options.roles ?? []).some((item) => item.enabled)) {
        const roleList = (options.roles ?? [])
          .filter((item) => item.enabled)
          .map((item) => `${item.name} (${item.id})`)
          .join(", ");
        issues.push(
          `${ref}.role is required: no enabled role matched this task; pick one from: ${roleList}.`,
        );
        return;
      }
    }

    tasks.push({
      key,
      title: readString(entry.title) || key,
      prompt,
      roleId: role?.id,
      roleName: role?.name,
      mode,
      applyPolicy,
      allowedOutputPaths,
      dependsOn: readStringArray(entry.depends_on),
    });
  });

  if (issues.length > 0) return { ok: false, issues };

  const byKey = new Map(tasks.map((task) => [task.key, task]));
  for (const task of tasks) {
    for (const dep of task.dependsOn) {
      if (dep === task.key) {
        issues.push(`tasks[${task.key}].depends_on cannot reference itself.`);
        continue;
      }
      if (!byKey.has(dep)) {
        issues.push(`tasks[${task.key}].depends_on references unknown task "${dep}".`);
      }
    }
  }
  if (issues.length > 0) return { ok: false, issues };

  const waves = buildWaves(tasks, byKey);
  if (!waves) {
    return { ok: false, issues: ["tasks have a dependency cycle; the plan cannot be ordered."] };
  }

  const rawConcurrency = typeof record.concurrency === "number" ? record.concurrency : undefined;
  const concurrency = Math.max(
    1,
    Math.min(
      MAX_AGENTS,
      Math.floor(rawConcurrency ?? Math.min(MAX_AGENTS, Math.max(1, tasks.length))),
    ),
  );

  return { ok: true, plan: { tasks, waves, concurrency } };
}

/** Kahn 分层：返回 null 表示有环。 */
function buildWaves(
  tasks: DispatchTask[],
  byKey: ReadonlyMap<string, DispatchTask>,
): DispatchTask[][] | null {
  const remaining = new Map(tasks.map((task) => [task.key, task.dependsOn.length]));
  const dependents = new Map<string, string[]>();
  for (const task of tasks) {
    for (const dep of task.dependsOn) {
      const list = dependents.get(dep) ?? [];
      list.push(task.key);
      dependents.set(dep, list);
    }
  }

  const waves: DispatchTask[][] = [];
  let ready = tasks.filter((task) => task.dependsOn.length === 0);
  let processed = 0;
  while (ready.length > 0) {
    waves.push(ready);
    processed += ready.length;
    const next: DispatchTask[] = [];
    for (const task of ready) {
      for (const key of dependents.get(task.key) ?? []) {
        const left = (remaining.get(key) ?? 1) - 1;
        remaining.set(key, left);
        if (left === 0) {
          const dependent = byKey.get(key);
          if (dependent) next.push(dependent);
        }
      }
    }
    ready = next;
  }

  return processed === tasks.length ? waves : null;
}
