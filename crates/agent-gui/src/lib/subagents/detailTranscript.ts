import {
  buildSubagentTranscript,
  EMPTY_SUBAGENT_TRANSCRIPT_VIEW,
  type SubagentTranscriptView,
} from "@liveagent/ui/lib/subagents/transcript";
import { findSubagentRunSummary, getSubagentRunStore } from "./liveRunDetail";
import { readSubagentRunOutcome } from "./runOutcomeRegistry";

/**
 * 右侧 dock 的「子代理完整会话」取数。
 *
 * 与 `liveRunDetail`（会话内卡片的摘要过程）分开：
 * - 这里要完整消息（含工具返回），只在详情 tab 打开时取，关掉即释放；
 * - 键是 tab id（父调用 + agent 序号），`agentId` 被同一子代理复用也不会串台。
 *
 * 运行中的子代理每个回合边界才落盘一次，所以按 1s 轮询刷新即可，与卡片摘要同源。
 */

const REFRESH_INTERVAL_MS = 1_000;

export type SubagentTranscriptState = SubagentTranscriptView;

const EMPTY_STATE: SubagentTranscriptState = EMPTY_SUBAGENT_TRANSCRIPT_VIEW;

const states = new Map<string, SubagentTranscriptState>();
const listeners = new Set<() => void>();
const timers = new Map<string, number>();
const inflight = new Set<string>();

function notify() {
  for (const listener of listeners) listener();
}

export function subscribeSubagentTranscript(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSubagentTranscriptState(key: string): SubagentTranscriptState {
  return states.get(key) ?? EMPTY_STATE;
}

async function loadTranscript(params: {
  key: string;
  parentToolCallId: string;
  agentIndex: number;
}) {
  const { key, parentToolCallId, agentIndex } = params;
  if (inflight.has(key)) return;
  inflight.add(key);
  try {
    // 与 liveRunDetail 同因：切回会话时 store 是新建的，摘要要等 hydrate 完成。
    const store = getSubagentRunStore();
    if (!store) return;
    try {
      await store.ready();
    } catch {
      // hydrate 失败就按空态处理，不打断面板。
    }
    const summary = findSubagentRunSummary(parentToolCallId, agentIndex);
    const outcome = readSubagentRunOutcome(parentToolCallId, agentIndex);
    if (!summary) {
      // ready 之后仍找不到 = 这次运行不在当前 store 里（已被裁剪，或属于别的会话）。
      // 有进程级终态就用它兜底；否则收敛成「未知」并停表，不能停在 loading。
      const previous = states.get(key);
      if (outcome) {
        states.set(key, {
          ...EMPTY_STATE,
          status: outcome.status,
          rounds: outcome.rounds,
          toolCalls: outcome.toolCalls,
          startedAt: outcome.startedAt,
          durationMs: outcome.durationMs,
          error: outcome.error,
          loading: false,
        });
        notify();
      } else if (!previous || previous.loading) {
        states.set(key, { ...EMPTY_STATE, loading: false });
        notify();
      }
      stopPolling(key);
      return;
    }
    let messages: unknown = [];
    try {
      const state = await store.loadRunState({ runSummary: summary, systemPrompt: "", tools: [] });
      messages = state?.segments.flatMap((segment) => segment.messages) ?? [];
    } catch {
      // 记录还没写完 / 已被裁剪：过程留空即可，状态与统计照旧按终态收敛——
      // 否则详情会停在「执行中」等下一次轮询，而轮询可能已经停了。
    }
    const effectiveStatus = outcome?.status ?? summary.status;
    const next: SubagentTranscriptState = {
      transcript: buildSubagentTranscript(messages),
      // 进程级终态优先：摘要可能是结束前的旧状态。
      status: effectiveStatus,
      prompt: summary.prompt,
      model: summary.model,
      mode: summary.mode,
      rounds: outcome?.rounds ?? summary.roundCount,
      toolCalls: outcome?.toolCalls ?? summary.toolCallCount,
      startedAt: outcome?.startedAt ?? summary.startedAt,
      durationMs: outcome
        ? outcome.durationMs
        : summary.endedAt !== undefined && summary.endedAt >= summary.startedAt
          ? summary.endedAt - summary.startedAt
          : undefined,
      error: outcome?.error ?? summary.error,
      loading: false,
    };
    // 运行结束后不再轮询；再开面板时 `track` 会重新取一次。
    if (!isActiveStatus(effectiveStatus)) stopPolling(key);
    const previous = states.get(key);
    states.set(key, next);
    if (previous?.transcript !== next.transcript || previous?.status !== next.status) notify();
  } catch (error) {
    console.warn("[subagent-transcript] failed to load run", error);
  } finally {
    inflight.delete(key);
  }
}

function isActiveStatus(status: string) {
  // 只有 running 需要轮询；空状态（摘要还没取到或已被裁剪）不会自己变，别空转。
  return status === "running";
}

function stopPolling(key: string) {
  const timer = timers.get(key);
  if (timer === undefined) return;
  window.clearInterval(timer);
  timers.delete(key);
}

/** tab 挂载时调用：立刻取一次，运行中每秒刷新；关闭 tab 时 `untrack` 释放。 */
export function trackSubagentTranscript(params: {
  key: string;
  parentToolCallId: string;
  agentIndex: number;
  active: boolean;
}) {
  const { key, parentToolCallId, agentIndex, active } = params;
  if (!states.has(key)) {
    states.set(key, { ...EMPTY_STATE, loading: true });
    notify();
  }
  void loadTranscript({ key, parentToolCallId, agentIndex });
  stopPolling(key);
  if (!active) return;
  timers.set(
    key,
    window.setInterval(
      () => void loadTranscript({ key, parentToolCallId, agentIndex }),
      REFRESH_INTERVAL_MS,
    ),
  );
}

export function untrackSubagentTranscript(key: string) {
  stopPolling(key);
  if (states.delete(key)) notify();
}
