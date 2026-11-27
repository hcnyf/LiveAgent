import type { AskUserQuestionAnswer } from "@liveagent/ui/lib/chat/askUserQuestion";
import { readAskUserQuestionDeadlineAt } from "@liveagent/ui/lib/chat/askUserQuestion";
import type { PlanDecisionAnswer } from "@liveagent/ui/lib/chat/planMode";
import { readPlanApprovedMarker, readPlanPendingMarker } from "@liveagent/ui/lib/chat/planMode";
import { readToolApprovalPending } from "@liveagent/ui/lib/chat/toolApprovalArgs";
import type { BackgroundSubagentTask } from "@liveagent/ui/lib/subagents/backgroundTasks";
import type { SubagentDetailTarget } from "@liveagent/ui/lib/subagents/detailTarget";
import type { SubagentRunDetail } from "@liveagent/ui/lib/subagents/runDetail";
import {
  EMPTY_SUBAGENT_TRANSCRIPT_VIEW,
  type SubagentTranscriptView,
} from "@liveagent/ui/lib/subagents/transcript";
import { useSyncExternalStore } from "react";
import { submitAskUserQuestionAnswer } from "../lib/chat/askUserQuestionBridge";
import {
  getPlanDecisionOverlayVersion,
  readPlanDecisionOverlay,
  submitPlanDecision as submitPlanDecisionViaGateway,
  subscribePlanDecisionOverlay,
} from "../lib/chat/planModeBridge";

export const deferLargeToolImages = true;
export const retainRunningToolContent = false;

export function usePendingToolApproval(
  _toolCallId: string,
  toolArguments: Record<string, unknown>,
) {
  return readToolApprovalPending(toolArguments);
}

export function readAskUserQuestionDeadline(
  _toolCallId: string,
  toolArguments: Record<string, unknown>,
) {
  return readAskUserQuestionDeadlineAt(toolArguments) ?? undefined;
}

export function submitAskUserQuestionAnswers(toolCallId: string, answers: AskUserQuestionAnswer[]) {
  return submitAskUserQuestionAnswer(toolCallId, answers);
}

export function usePlanDecisionState(toolCallId: string, toolArguments: Record<string, unknown>) {
  // 参数标记只随桌面端补发的事件/快照更新,而审批发生在规划 run 终止之后——
  // 没有后续事件翻转标记。本端 overlay 记录已知的落定事实(批准/退回/已失效),
  // 与标记合并:overlay 一旦落定,pending 立即熄灭,卡片不再保持可点的假象。
  useSyncExternalStore(
    subscribePlanDecisionOverlay,
    getPlanDecisionOverlayVersion,
    getPlanDecisionOverlayVersion,
  );
  const overlay = readPlanDecisionOverlay(toolCallId);
  return {
    pending: overlay === undefined && readPlanPendingMarker(toolArguments),
    approved: overlay === "approved" || readPlanApprovedMarker(toolArguments),
  };
}

export function submitPlanDecision(toolCallId: string, answer: PlanDecisionAnswer) {
  return submitPlanDecisionViaGateway(toolCallId, answer);
}

/**
 * WebUI 侧拿不到子代理的私有运行态（`subagent_run_load` 是桌面端 command），返回空，
 * 卡片照旧只显示终态报告。
 */
export function useSubagentRunDetail(_params: {
  agentId: string;
  parentToolCallId: string;
  agentIndex: number;
  active: boolean;
}): { detail: SubagentRunDetail | undefined; loading: boolean } {
  return { detail: undefined, loading: false };
}

/**
 * WebUI 侧没有进程级终态登记表（子代理都在桌面端跑），恒为 undefined：
 * 卡片照旧只显示已落定的报告。
 */
export function useSubagentRunOutcome(_params: {
  parentToolCallId: string;
  agentIndex: number;
}): undefined {
  return undefined;
}

/**
 * WebUI 侧没有 shell 会话通道（`shell_session_wait` 是桌面端 command），所以拿不到
 * 运行中的实时输出——返回 undefined，卡片照旧只显示「运行中」，不退化也不报错。
 */
export function useLiveToolOutput(_toolCallId: string): string | undefined {
  return undefined;
}

/**
 * WebUI 没有右侧 dock（宿主是浏览器页面），画布据此退回会话内父子树，
 * 也不会出现点不动的节点。
 */
export function useSubagentDetailOpener(): ((target: SubagentDetailTarget) => void) | undefined {
  return undefined;
}

/** WebUI 没有后台子代理运行态（派发与执行都在桌面端），恒为空。 */
const EMPTY_RUNNING_PARENT_CALL_IDS: ReadonlySet<string> = new Set();

export function useBackgroundSubagents() {
  return {
    running: 0,
    runningParentToolCallIds: EMPTY_RUNNING_PARENT_CALL_IDS,
    stopAll: () => {},
  };
}

const EMPTY_BACKGROUND_SUBAGENT_TASKS: BackgroundSubagentTask[] = [];

/** WebUI 拿不到子代理运行态：后台任务列表保持空，但类型与桌面端一致。 */
export function useBackgroundSubagentTasks(): BackgroundSubagentTask[] {
  return EMPTY_BACKGROUND_SUBAGENT_TASKS;
}

export function useSubagentDetailTabs() {
  return EMPTY_SUBAGENT_DETAIL_TABS;
}

export const subagentDetailActions = {
  activate: (_id: string) => {},
  close: (_id: string) => {},
  reset: () => {},
  open: (_target: SubagentDetailTarget) => {},
};

const EMPTY_SUBAGENT_DETAIL_TABS = { tabs: [], activeId: null } as const;

/** WebUI 拿不到子代理运行态，详情页只会出现在桌面 dock 上，这里保持空态。 */
export function useSubagentTranscript(_params: {
  key: string;
  parentToolCallId: string;
  agentIndex: number;
  active: boolean;
}): SubagentTranscriptView {
  return EMPTY_SUBAGENT_TRANSCRIPT_VIEW;
}
