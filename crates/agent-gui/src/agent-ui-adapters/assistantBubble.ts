import type { AskUserQuestionAnswer } from "@liveagent/ui/lib/chat/askUserQuestion";
import type { PlanDecisionAnswer } from "@liveagent/ui/lib/chat/planMode";
import type { BackgroundSubagentTask } from "@liveagent/ui/lib/subagents/backgroundTasks";
import type { SubagentDetailTarget } from "@liveagent/ui/lib/subagents/detailTarget";
import type { SubagentRunDetail } from "@liveagent/ui/lib/subagents/runDetail";
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import {
  cancelBackgroundRuns,
  getBackgroundRunningCount,
  getBackgroundRunsSnapshot,
  subscribeBackgroundRuns,
} from "../lib/subagents/backgroundRuns";
import {
  activateSubagentDetailTab,
  closeSubagentDetailTab,
  getSubagentDetailTabsSnapshot,
  openSubagentDetailTab,
  resetSubagentDetailTabs,
  subscribeSubagentDetailTabs,
} from "../lib/subagents/detailPanel";
import type { SubagentTranscriptState } from "../lib/subagents/detailTranscript";
import {
  getSubagentTranscriptState,
  subscribeSubagentTranscript,
  trackSubagentTranscript,
  untrackSubagentTranscript,
} from "../lib/subagents/detailTranscript";
import {
  getSubagentRunDetailState,
  getSubagentRunStore,
  subscribeSubagentRunDetail,
  trackSubagentRunDetail,
  untrackSubagentRunDetail,
} from "../lib/subagents/liveRunDetail";
import {
  mergeSubagentRunOutcome,
  readSubagentRunOutcome,
  type SubagentRunOutcome,
  subscribeSubagentRunOutcomes,
} from "../lib/subagents/runOutcomeRegistry";
import {
  answerAskUserQuestion,
  getAskUserQuestionDeadlineAt,
} from "../lib/tools/askUserQuestionTools";
import { getLiveToolOutput, subscribeLiveToolOutput } from "../lib/tools/liveShellOutput";
import {
  answerPlanDecision,
  getPlanDecisionVersion,
  isPlanApprovalToolCall,
  isPlanDecisionPending,
  subscribePlanDecisions,
} from "../lib/tools/planModeTools";
import {
  getPendingToolApproval,
  getToolApprovalVersion,
  subscribeToolApprovals,
} from "../lib/tools/toolApproval";

export const deferLargeToolImages = false;
export const retainRunningToolContent = true;

/** 没有过程数据时的稳定空快照（`useMemo` 依赖它，必须是模块级常量）。 */
const EMPTY_RUN_DETAIL: SubagentRunDetail = { steps: [] };

export function usePendingToolApproval(
  toolCallId: string,
  _toolArguments: Record<string, unknown>,
) {
  useSyncExternalStore(subscribeToolApprovals, getToolApprovalVersion, getToolApprovalVersion);
  return Boolean(getPendingToolApproval(toolCallId));
}

export function readAskUserQuestionDeadline(
  toolCallId: string,
  _toolArguments: Record<string, unknown>,
) {
  return getAskUserQuestionDeadlineAt(toolCallId) ?? undefined;
}

export function submitAskUserQuestionAnswers(toolCallId: string, answers: AskUserQuestionAnswer[]) {
  return Promise.resolve(answerAskUserQuestion(toolCallId, answers));
}

export function usePlanDecisionState(toolCallId: string, _toolArguments: Record<string, unknown>) {
  useSyncExternalStore(subscribePlanDecisions, getPlanDecisionVersion, getPlanDecisionVersion);
  return {
    pending: isPlanDecisionPending(toolCallId),
    approved: isPlanApprovalToolCall(toolCallId),
  };
}

export function submitPlanDecision(toolCallId: string, answer: PlanDecisionAnswer) {
  return Promise.resolve(answerPlanDecision(toolCallId, answer));
}

/**
 * 子代理的运行过程（它每一轮的思考 / 正文 / 工具调用）。父会话只拿到终态报告，过程要
 * 从子代理运行态里取——桌面端取得到，WebUI 没有这个数据源。
 */
export function useSubagentRunDetail(params: {
  agentId: string;
  parentToolCallId: string;
  agentIndex: number;
  active: boolean;
}): { detail: SubagentRunDetail | undefined; loading: boolean } {
  const { agentId, parentToolCallId, agentIndex, active } = params;
  useEffect(() => {
    trackSubagentRunDetail({ agentId, parentToolCallId, agentIndex, active });
    return () => untrackSubagentRunDetail(parentToolCallId, agentIndex, active);
  }, [agentId, active, agentIndex, parentToolCallId]);
  const subscribe = useCallback((listener: () => void) => subscribeSubagentRunDetail(listener), []);
  // 快照按「父调用 + 序号」取：同一个 agent 被复用也各看各的运行。
  const getSnapshot = useCallback(
    () => getSubagentRunDetailState(parentToolCallId, agentIndex),
    [agentIndex, parentToolCallId],
  );
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  // 终态是事件，不等下一次轮询：run 一结束就同步叠到展示快照上。
  const outcome = useSubagentRunOutcome({ parentToolCallId, agentIndex });
  return useMemo(() => {
    const detail = mergeSubagentRunOutcome(state.detail, outcome, EMPTY_RUN_DETAIL);
    return detail === state.detail ? state : { detail, loading: state.loading };
  }, [outcome, state]);
}

/**
 * 某个子代理运行的进程级终态（已完成/失败/取消）。
 *
 * 只用于展示层「停下来」：状态、轮次、工具次数、耗时、失败原因。拿不到（运行还没结束、
 * WebUI 没有这个数据源）时返回 undefined，调用方照旧用 store 的实时数据。
 */
export function useSubagentRunOutcome(params: {
  parentToolCallId: string;
  agentIndex: number;
}): SubagentRunOutcome | undefined {
  const { parentToolCallId, agentIndex } = params;
  const subscribe = useCallback(
    (listener: () => void) => subscribeSubagentRunOutcomes(listener),
    [],
  );
  const getSnapshot = useCallback(
    () => readSubagentRunOutcome(parentToolCallId, agentIndex),
    [agentIndex, parentToolCallId],
  );
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * 运行中的 Bash 会话实时输出。命令跑着而工具还没返回时，界面本来只能显示「运行中」；
 * 桌面端能拿到会话的增量输出，就在这一小段时间里把它显示出来。
 */
export function useLiveToolOutput(toolCallId: string): string | undefined {
  const subscribe = useCallback((listener: () => void) => subscribeLiveToolOutput(listener), []);
  const getSnapshot = useCallback(() => getLiveToolOutput(toolCallId), [toolCallId]);
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}

/**
 * 点画布节点 → 在右侧 dock 开一个子代理详情 tab。
 *
 * 返回稳定的模块级函数（不是每次渲染新建闭包），宿主在没有 dock 的场合（WebUI）返回
 * undefined，画布据此退回旧的会话内父子树，不出现点不动的入口。
 */
export function useSubagentDetailOpener(): ((target: SubagentDetailTarget) => void) | undefined {
  return openSubagentDetailTab;
}

export function useSubagentDetailTabs() {
  return useSyncExternalStore(
    subscribeSubagentDetailTabs,
    getSubagentDetailTabsSnapshot,
    getSubagentDetailTabsSnapshot,
  );
}

export const subagentDetailActions = {
  activate: activateSubagentDetailTab,
  close: closeSubagentDetailTab,
  reset: resetSubagentDetailTabs,
  open: (target: SubagentDetailTarget) => openSubagentDetailTab(target),
};

/** dock 详情页的完整会话数据；tab 打开时挂载、关闭时释放轮询。 */
export function useSubagentTranscript(params: {
  key: string;
  parentToolCallId: string;
  agentIndex: number;
  active: boolean;
}): SubagentTranscriptState {
  const { key, parentToolCallId, agentIndex, active } = params;
  useEffect(() => {
    trackSubagentTranscript({ key, parentToolCallId, agentIndex, active });
    return () => untrackSubagentTranscript(key);
  }, [key, active, agentIndex, parentToolCallId]);
  const subscribe = useCallback(
    (listener: () => void) => subscribeSubagentTranscript(listener),
    [],
  );
  const getSnapshot = useCallback(() => getSubagentTranscriptState(key), [key]);
  const state = useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  // 同上：终态优先，避免侧栏详情停在「执行中」等下一次轮询（轮询可能已经停了）。
  const outcome = useSubagentRunOutcome({ parentToolCallId, agentIndex });
  return useMemo(() => {
    if (!outcome) return state;
    return {
      ...state,
      status: outcome.status,
      rounds: outcome.rounds,
      toolCalls: outcome.toolCalls,
      startedAt: outcome.startedAt ?? state.startedAt,
      durationMs: outcome.durationMs ?? state.durationMs,
      error: outcome.error ?? state.error,
    };
  }, [outcome, state]);
}

/**
 * 后台子代理的展示态与「停止全部」。
 *
 * 画布用它显示「后台 N 个运行中」并给一个中断入口：后台 run 不挂在轮次上，
 * 轮次的停止按钮够不到它们，必须单独提供。
 */
export function useBackgroundSubagents() {
  const batches = useSyncExternalStore(
    subscribeBackgroundRuns,
    getBackgroundRunsSnapshot,
    getBackgroundRunsSnapshot,
  );
  // 切回一个正在跑后台批次的会话时，历史卡片是「已派发」快照（持久化里没有运行态），
  // 画布只能靠这份登记表知道父调用还在跑，进而恢复轮询与「执行中」状态。
  const runningParentToolCallIds = useMemo(
    () => new Set(batches.map((batch) => batch.parentToolCallId)),
    [batches],
  );
  return {
    running: getBackgroundRunningCount(),
    runningParentToolCallIds,
    stopAll: () => cancelBackgroundRuns(),
  };
}

/**
 * 「后台任务」面板的可点击列表：正在跑的后台子代理（名字/角色/任务）。
 *
 * 批次登记表只记数量；具体是谁在跑在子代理 store 里（每轮边界落盘）。store 是
 * 内存态且 hydrate 可能晚于首次渲染，所以批次存在时每秒重算一次，成本可忽略。
 */
export function useBackgroundSubagentTasks(): BackgroundSubagentTask[] {
  const batches = useSyncExternalStore(
    subscribeBackgroundRuns,
    getBackgroundRunsSnapshot,
    getBackgroundRunsSnapshot,
  );
  const [tasks, setTasks] = useState<BackgroundSubagentTask[]>([]);
  useEffect(() => {
    const compute = () => {
      if (batches.length === 0) {
        setTasks((current) => (current.length === 0 ? current : []));
        return;
      }
      const store = getSubagentRunStore();
      if (!store) return;
      const activeCalls = new Set(batches.map((batch) => batch.parentToolCallId));
      const next: BackgroundSubagentTask[] = [];
      for (const run of store.latestRunsByAgent().values()) {
        if (!activeCalls.has(run.parentToolCallId) || run.status !== "running") continue;
        // store 的摘要按回合边界落盘，可能比真实终态旧；进程级终态已经登记过就跳过，
        // 否则列表里会留着一条「已完成但仍在跑」的幽灵任务（点了详情也是已完成）。
        if (readSubagentRunOutcome(run.parentToolCallId, run.agentIndex)) continue;
        const identity = store.getIdentity(run.agentId);
        next.push({
          parentToolCallId: run.parentToolCallId,
          agentIndex: run.agentIndex,
          index: run.agentIndex + 1,
          agentId: run.agentId,
          name: identity?.name?.trim() || run.agentId,
          role: identity?.role?.trim() || undefined,
          prompt: run.prompt,
          startedAt: run.startedAt,
        });
      }
      next.sort(
        (a, b) =>
          (a.startedAt ?? 0) - (b.startedAt ?? 0) ||
          a.parentToolCallId.localeCompare(b.parentToolCallId) ||
          a.agentIndex - b.agentIndex,
      );
      setTasks((current) => (sameTasks(current, next) ? current : next));
    };
    compute();
    if (batches.length === 0) return;
    const timer = window.setInterval(compute, 1_000);
    return () => window.clearInterval(timer);
  }, [batches]);
  return tasks;
}

function sameTasks(a: readonly BackgroundSubagentTask[], b: readonly BackgroundSubagentTask[]) {
  if (a.length !== b.length) return false;
  return a.every((task, index) => {
    const other = b[index];
    return (
      other &&
      task.parentToolCallId === other.parentToolCallId &&
      task.agentIndex === other.agentIndex &&
      task.name === other.name &&
      task.role === other.role &&
      task.prompt === other.prompt &&
      task.startedAt === other.startedAt
    );
  });
}
