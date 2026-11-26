import type { AskUserQuestionAnswer } from "@liveagent/ui/lib/chat/askUserQuestion";
import type { PlanDecisionAnswer } from "@liveagent/ui/lib/chat/planMode";
import type { SubagentDetailTarget } from "@liveagent/ui/lib/subagents/detailTarget";
import type { SubagentRunDetail } from "@liveagent/ui/lib/subagents/runDetail";
import { useCallback, useEffect, useMemo, useSyncExternalStore } from "react";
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
  subscribeSubagentRunDetail,
  trackSubagentRunDetail,
  untrackSubagentRunDetail,
} from "../lib/subagents/liveRunDetail";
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
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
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
