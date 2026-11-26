import {
  buildSubagentRunDetail,
  type SubagentRunDetail,
} from "@liveagent/ui/lib/subagents/runDetail";
import type { SubagentConversationStore } from "./store";
import type { SubagentRunSummary } from "./types";

/**
 * 子代理「运行过程」的桌面侧取数。
 *
 * 父会话只拿到子代理的终态报告，看不到它内部走了哪些步；过程只能从子代理运行态里取。
 * 好消息是运行态已经在内存里：`SubagentConversationStore.saveRunState` 每次落盘都会把
 * 分段塞进 `hydrated` 缓存，所以 `loadRunState` 命中缓存时是同步的、不花 IPC。
 *
 * 取数时机：卡片挂载时取一次（历史卡片也能看到过程），运行中按 1s 轮询刷新（子代理每个
 * 回合边界落一次盘，所以最细也就这个粒度）。用户切会话时宿主会重新注册数据源。
 *
 * 已知边界：运行态按 `parentToolCallId + agentIndex` 定位，但 store 只保留每个 agentId
 * **最新一次**运行的摘要，所以同一个 agentId 被更早的 Agent 调用用过时，那些历史卡片取
 * 不到过程（显示为「暂无过程」）。要覆盖全部历史需要按 (parentToolCallId, agentIndex)
 * 反查 runId，留待后续。
 */

const REFRESH_INTERVAL_MS = 1_000;

type RunDetailState = {
  detail: SubagentRunDetail | undefined;
  loading: boolean;
};

const EMPTY_STATE: RunDetailState = { detail: undefined, loading: false };

let source: (() => SubagentConversationStore | null) | null = null;
const states = new Map<string, RunDetailState>();
const listeners = new Set<() => void>();
const timers = new Map<string, number>();
const inflight = new Set<string>();
// 同一个 agentId 会被画布节点、委派卡片、过程面板同时订阅：轮询必须按订阅计数，
// 否则任意一个卸载就会把别人的定时器一起清掉，表现为「状态不再刷新」。
const trackers = new Map<string, { total: number; active: number }>();

function notify() {
  for (const listener of listeners) listener();
}

/** 宿主在会话切换时注册「当前会话的子代理 store」读取入口。 */
export function setSubagentRunDetailSource(next: (() => SubagentConversationStore | null) | null) {
  source = next;
  for (const key of [...timers.keys()]) stopPolling(key);
  for (const key of [...states.keys()]) states.delete(key);
  trackers.clear();
  notify();
}

export function subscribeSubagentRunDetail(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSubagentRunDetailState(agentId: string): RunDetailState {
  return states.get(agentId) ?? EMPTY_STATE;
}

function runKey(parentToolCallId: string, agentIndex: number) {
  return `${parentToolCallId.trim()}#${agentIndex}`;
}

function resolveRunSummary(store: SubagentConversationStore, key: string) {
  for (const summary of store.latestRunsByAgent().values()) {
    if (runKey(summary.parentToolCallId, summary.agentIndex) === key) return summary;
  }
  return undefined;
}

async function loadDetail(
  agentId: string,
  parentToolCallId: string,
  agentIndex: number,
  skipWhenCached = false,
) {
  const store = source?.() ?? null;
  if (!store || inflight.has(agentId)) return;
  // 历史卡片只取一次；但「上一次采样还是 running」的缓存必须重读一次终态，
  // 否则批次刚结束时（active 从 true 翻成 false）会永远停在运行中，直到重挂载。
  if (skipWhenCached) {
    const cachedDetail = states.get(agentId)?.detail;
    if (cachedDetail && cachedDetail.status !== "running") return;
  }
  inflight.add(agentId);
  try {
    // 切换会话会 dispose 掉上一个 store：切回来时拿到的是一个新建的空 store，
    // 摘要要等 hydrate 完成才在 latestRunsByAgent() 里出现。这里必须等 ready，
    // 否则「派发 → 切走 → 切回」永远读不到状态，卡片会一直停在「已派发」。
    try {
      await store.ready();
    } catch {
      // hydrate 失败就退回已有缓存；详情只是附加信息，不该打断会话。
    }
    const summary = resolveRunSummary(store, runKey(parentToolCallId, agentIndex));
    if (!summary) {
      const previous = states.get(agentId);
      if (previous?.loading) {
        states.set(agentId, { detail: undefined, loading: false });
        notify();
      }
      return;
    }
    // 空 systemPrompt/tools 只影响规范化时的兜底，不影响分段里的消息本身。
    const state = await store.loadRunState({
      runSummary: summary,
      systemPrompt: "",
      tools: [],
    });
    const messages = state?.segments.flatMap((segment) => segment.messages) ?? [];
    const detail = buildSubagentRunDetail(messages, {
      status: summary.status,
      rounds: summary.roundCount,
      toolCalls: summary.toolCallCount,
      startedAt: summary.startedAt,
      durationMs:
        summary.endedAt !== undefined && summary.endedAt >= summary.startedAt
          ? summary.endedAt - summary.startedAt
          : undefined,
      error: summary.error,
    });
    const previous = states.get(agentId);
    states.set(agentId, { detail, loading: false });
    if (previous?.detail !== detail || previous.loading) notify();
  } catch {
    // 过程只是附加信息：取不到就保持「暂无过程」，不打扰会话。
  } finally {
    inflight.delete(agentId);
  }
}

function stopPolling(agentId: string) {
  const timer = timers.get(agentId);
  if (timer === undefined) return;
  window.clearInterval(timer);
  timers.delete(agentId);
}

/**
 * 卡片挂载时调一次：立刻取一次过程，并在运行中时每秒刷新。
 * `active` 为 false（子代理已结束）时只取一次，不挂定时器。
 */
export function trackSubagentRunDetail(params: {
  agentId: string;
  parentToolCallId: string;
  agentIndex: number;
  active: boolean;
}) {
  const { agentId, parentToolCallId, agentIndex, active } = params;
  if (!agentId) return;
  if (!states.has(agentId)) {
    states.set(agentId, { detail: undefined, loading: true });
    notify();
  }
  const tracker = trackers.get(agentId) ?? { total: 0, active: 0 };
  tracker.total += 1;
  if (active) tracker.active += 1;
  trackers.set(agentId, tracker);

  void loadDetail(agentId, parentToolCallId, agentIndex, !active);

  if (tracker.active === 0) {
    stopPolling(agentId);
    return;
  }
  // 已经有一份定时器就复用：重复挂会得到多个 1s 轮询，卸载时又互相清掉。
  if (timers.has(agentId)) return;
  timers.set(
    agentId,
    window.setInterval(() => {
      if ((trackers.get(agentId)?.active ?? 0) > 0) {
        void loadDetail(agentId, parentToolCallId, agentIndex);
      }
    }, REFRESH_INTERVAL_MS),
  );
}

/** `active` 必须与注册时一致，引用计数才能正确归零。 */
export function untrackSubagentRunDetail(agentId: string, active = false) {
  const tracker = trackers.get(agentId);
  if (!tracker) {
    stopPolling(agentId);
    return;
  }
  tracker.total = Math.max(0, tracker.total - 1);
  if (active) tracker.active = Math.max(0, tracker.active - 1);
  if (tracker.total === 0) {
    trackers.delete(agentId);
    stopPolling(agentId);
    return;
  }
  if (tracker.active === 0) stopPolling(agentId);
}

/** 当前会话的子代理 store（随会话切换由宿主注册）；详情面板复用它读完整消息。 */
export function getSubagentRunStore(): SubagentConversationStore | null {
  return source?.() ?? null;
}

/** 按 `parentToolCallId + agentIndex` 找最近一次运行摘要（store 只保留最新一次）。 */
export function findSubagentRunSummary(
  parentToolCallId: string,
  agentIndex: number,
): SubagentRunSummary | undefined {
  const store = source?.() ?? null;
  if (!store) return undefined;
  return resolveRunSummary(store, runKey(parentToolCallId, agentIndex));
}
