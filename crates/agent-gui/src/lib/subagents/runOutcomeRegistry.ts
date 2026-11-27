import type { SubagentRunStatus } from "./types";

/**
 * 进程级的子代理终态登记表。
 *
 * 为什么需要它：运行状态的正规来源是子代理 store（内存 + IPC 落盘），但 store 会
 * 在切会话/编辑重发时被 dispose 或 invalidate，水合又是异步的——UI 轮询有概率在
 * 「运行已结束、store 还没拿到新摘要」的窗口里读到旧的 running，表现为「结果已经
 * 回来了，卡片和详情却还显示执行中，切会话才恢复」。
 *
 * 这里在子代理 run 结束的那一刻（同一进程内）直接登记终态，按
 * `parentToolCallId + agentIndex` 定位；展示层订阅它并优先采信，就不再依赖 store 的时序。
 *
 * 「订阅」这一层是必需的：只在下一次 `loadDetail` 里读一次还不够——轮询可能已经停了
 * （批次结算 → active 翻 false），或者那一次读取撞上 `inflight` 被丢掉。终态是**事件**，
 * 不是需要轮询去发现的**状态**，所以登记即广播，挂载中的卡片/详情立刻重渲染。
 */
export type SubagentRunOutcome = {
  status: SubagentRunStatus;
  rounds: number;
  toolCalls: number;
  startedAt?: number;
  durationMs?: number;
  summary?: string;
  error?: string;
  /** 写入时刻（毫秒）。 */
  updatedAt: number;
};

/** 一份「状态 + 统计」快照里可以被终态覆盖的字段。 */
export type SubagentRunOutcomeFields = {
  status?: string;
  rounds?: number;
  toolCalls?: number;
  startedAt?: number;
  durationMs?: number;
  error?: string;
};

const outcomes = new Map<string, SubagentRunOutcome>();
const listeners = new Set<() => void>();

function outcomeKey(parentToolCallId: string, agentIndex: number) {
  return `${parentToolCallId.trim()}#${agentIndex}`;
}

function notify() {
  for (const listener of listeners) listener();
}

/** 子代理 run 结束时调用（成功/失败/取消都算）。 */
export function publishSubagentRunOutcome(
  parentToolCallId: string,
  agentIndex: number,
  outcome: Omit<SubagentRunOutcome, "updatedAt">,
) {
  const key = outcomeKey(parentToolCallId, agentIndex);
  if (!key.trim()) return;
  const next: SubagentRunOutcome = { ...outcome, updatedAt: Date.now() };
  const previous = outcomes.get(key);
  // 同一运行只会结束一次；重复登记同值时不换引用、也不惊动订阅者。
  if (previous && sameOutcome(previous, next)) return;
  outcomes.set(key, next);
  notify();
}

function sameOutcome(a: SubagentRunOutcome, b: SubagentRunOutcome) {
  return (
    a.status === b.status &&
    a.rounds === b.rounds &&
    a.toolCalls === b.toolCalls &&
    a.startedAt === b.startedAt &&
    a.durationMs === b.durationMs &&
    (a.error ?? "") === (b.error ?? "")
  );
}

export function readSubagentRunOutcome(
  parentToolCallId: string,
  agentIndex: number,
): SubagentRunOutcome | undefined {
  return outcomes.get(outcomeKey(parentToolCallId, agentIndex));
}

export function subscribeSubagentRunOutcomes(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * 把终态叠到任意一份状态快照上（字段级覆盖，终态没给的字段保留原值）。
 *
 * `base` 缺席时返回基于 `fallback` 的新对象——卡片在 store 还没水合完时也能直接显示
 * 「已完成 + 轮次 + 工具次数 + 耗时」，而不是干等下一次轮询。
 */
export function mergeSubagentRunOutcome<T extends SubagentRunOutcomeFields>(
  base: T | undefined,
  outcome: SubagentRunOutcome | undefined,
  fallback: T,
): T {
  const current = base ?? fallback;
  if (!outcome) return current;
  const next = { ...current } as T;
  if (outcome.status) next.status = outcome.status;
  if (outcome.rounds !== undefined) next.rounds = outcome.rounds;
  if (outcome.toolCalls !== undefined) next.toolCalls = outcome.toolCalls;
  if (outcome.startedAt !== undefined) next.startedAt = outcome.startedAt;
  if (outcome.durationMs !== undefined) next.durationMs = outcome.durationMs;
  if (outcome.error !== undefined) next.error = outcome.error;
  return next;
}

/** 测试用：清空登记表（不触发订阅者）。 */
export function resetSubagentRunOutcomesForTests() {
  outcomes.clear();
}
