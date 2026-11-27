import {
  buildSubagentRunDetail,
  type SubagentRunDetail,
} from "@liveagent/ui/lib/subagents/runDetail";
import { mergeSubagentRunOutcome, readSubagentRunOutcome } from "./runOutcomeRegistry";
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
 * 定位键是「父调用 + agent 序号」而不是 agentId：同一个角色/agent 被多次派发时，
 * 旧卡片必须读它自己那一次运行，否则会拿到最新一次的状态、耗时与过程。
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
// 读取中又来了新的刷新请求（典型的是一次 1s 轮询正在等 store.ready()，而子代理同时在
// 这一刻结束）：不能直接丢掉，否则终态要等下一次轮询甚至要等重挂载。
const pendingRefresh = new Set<string>();
const EMPTY_DETAIL: SubagentRunDetail = { steps: [] };
// 同一个运行会被画布节点、委派卡片、过程面板同时订阅：轮询必须按订阅计数，
// 否则任意一个卸载就会把别人的定时器一起清掉，表现为「状态不再刷新」。
const trackers = new Map<string, { total: number; active: number }>();

function notify() {
  for (const listener of listeners) listener();
}

/** 运行详情的定位键：父调用 id + 0 基 agent 序号。 */
export function subagentRunDetailKey(parentToolCallId: string, agentIndex: number) {
  return `${parentToolCallId.trim()}#${agentIndex}`;
}

/** 宿主在会话切换时注册「当前会话的子代理 store」读取入口。 */
export function setSubagentRunDetailSource(next: (() => SubagentConversationStore | null) | null) {
  source = next;
  for (const key of [...timers.keys()]) stopPolling(key);
  pendingRefresh.clear();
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

export function getSubagentRunDetailState(
  parentToolCallId: string,
  agentIndex: number,
): RunDetailState {
  return states.get(subagentRunDetailKey(parentToolCallId, agentIndex)) ?? EMPTY_STATE;
}

async function loadDetail(
  key: string,
  parentToolCallId: string,
  agentIndex: number,
  skipWhenCached = false,
) {
  const store = source?.() ?? null;
  if (!store) return;
  if (inflight.has(key)) {
    if (!skipWhenCached) pendingRefresh.add(key);
    return;
  }
  // 历史卡片只取一次；但「上一次采样还是 running」的缓存必须重读一次终态，
  // 否则批次刚结束时（active 从 true 翻成 false）会永远停在运行中，直到重挂载。
  if (skipWhenCached) {
    const cachedDetail = states.get(key)?.detail;
    if (cachedDetail && cachedDetail.status !== "running") return;
  }
  inflight.add(key);
  try {
    // 切换会话会 dispose 掉上一个 store：切回来时拿到的是一个新建的空 store，
    // 摘要要等 hydrate 完成才出现。这里必须等 ready，否则「派发 → 切走 → 切回」
    // 永远读不到状态，卡片会一直停在「已派发」。
    try {
      await store.ready();
    } catch {
      // hydrate 失败就退回已有缓存；详情只是附加信息，不该打断会话。
    }
    const summary = store.findRunSummary(parentToolCallId, agentIndex);
    // 进程级终态：store 可能还在水合/被重置，但 run 结束这件事已经发生。
    const outcome = readSubagentRunOutcome(parentToolCallId, agentIndex);
    if (!summary) {
      if (outcome) {
        states.set(key, {
          detail: buildSubagentRunDetail([], {
            status: outcome.status,
            rounds: outcome.rounds,
            toolCalls: outcome.toolCalls,
            startedAt: outcome.startedAt,
            durationMs: outcome.durationMs,
            error: outcome.error,
          }),
          loading: false,
        });
        notify();
      } else {
        const previous = states.get(key);
        if (previous?.loading) {
          states.set(key, { detail: undefined, loading: false });
          notify();
        }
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
    // 优先级：进程级终态 > store 摘要（摘要可能比真实终态旧）。
    const detail = buildSubagentRunDetail(messages, {
      status: outcome?.status ?? summary.status,
      rounds: outcome?.rounds ?? summary.roundCount,
      toolCalls: outcome?.toolCalls ?? summary.toolCallCount,
      startedAt: outcome?.startedAt ?? summary.startedAt,
      durationMs: outcome
        ? outcome.durationMs
        : summary.endedAt !== undefined && summary.endedAt >= summary.startedAt
          ? summary.endedAt - summary.startedAt
          : undefined,
      error: outcome?.error ?? summary.error,
    });
    const previous = states.get(key);
    states.set(key, { detail, loading: false });
    if (previous?.detail !== detail || previous.loading) notify();
  } catch {
    // 过程只是附加信息：取不到就保持「暂无过程」，不打扰会话。但终态是事实——
    // 读过程失败（记录还没写完 / schema 不匹配）也必须让卡片停下表。
    const previous = states.get(key);
    const detail = mergeSubagentRunOutcome(
      previous?.detail,
      readSubagentRunOutcome(parentToolCallId, agentIndex),
      EMPTY_DETAIL,
    );
    if (detail !== previous?.detail) {
      states.set(key, { detail, loading: false });
      notify();
    }
  } finally {
    inflight.delete(key);
    if (pendingRefresh.delete(key)) void loadDetail(key, parentToolCallId, agentIndex, false);
  }
}

function stopPolling(key: string) {
  const timer = timers.get(key);
  if (timer === undefined) return;
  window.clearInterval(timer);
  timers.delete(key);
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
  const { parentToolCallId, agentIndex, active } = params;
  const key = subagentRunDetailKey(parentToolCallId, agentIndex);
  if (!parentToolCallId.trim()) return;
  if (!states.has(key)) {
    states.set(key, { detail: undefined, loading: true });
    notify();
  }
  const tracker = trackers.get(key) ?? { total: 0, active: 0 };
  tracker.total += 1;
  if (active) tracker.active += 1;
  trackers.set(key, tracker);

  void loadDetail(key, parentToolCallId, agentIndex, !active);

  if (tracker.active === 0) {
    stopPolling(key);
    return;
  }
  // 已经有一份定时器就复用：重复挂会得到多个 1s 轮询，卸载时又互相清掉。
  if (timers.has(key)) return;
  timers.set(
    key,
    window.setInterval(() => {
      if ((trackers.get(key)?.active ?? 0) > 0) {
        void loadDetail(key, parentToolCallId, agentIndex);
      }
    }, REFRESH_INTERVAL_MS),
  );
}

/** `active` 必须与注册时一致，引用计数才能正确归零。 */
export function untrackSubagentRunDetail(
  parentToolCallId: string,
  agentIndex: number,
  active = false,
) {
  const key = subagentRunDetailKey(parentToolCallId, agentIndex);
  const tracker = trackers.get(key);
  if (!tracker) {
    stopPolling(key);
    return;
  }
  tracker.total = Math.max(0, tracker.total - 1);
  if (active) tracker.active = Math.max(0, tracker.active - 1);
  if (tracker.total === 0) {
    trackers.delete(key);
    stopPolling(key);
    return;
  }
  if (tracker.active === 0) stopPolling(key);
}

/** 子代理刚结束时立刻刷新它自己的运行态：状态/耗时/轮次不等下一次轮询。 */
export function refreshSubagentRunDetail(parentToolCallId: string, agentIndex: number) {
  const key = subagentRunDetailKey(parentToolCallId, agentIndex);
  void loadDetail(key, parentToolCallId, agentIndex, false);
}

/** 当前会话的子代理 store（随会话切换由宿主注册）；详情面板复用它读完整消息。 */
export function getSubagentRunStore(): SubagentConversationStore | null {
  return source?.() ?? null;
}

/** 按 `parentToolCallId + agentIndex` 找那一次运行摘要（同一个 agent 复用也不串台）。 */
export function findSubagentRunSummary(
  parentToolCallId: string,
  agentIndex: number,
): SubagentRunSummary | undefined {
  const store = source?.() ?? null;
  if (!store) return undefined;
  return store.findRunSummary(parentToolCallId, agentIndex);
}
