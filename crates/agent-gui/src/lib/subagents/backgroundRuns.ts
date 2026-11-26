import type { SubagentReportDetails } from "@liveagent/ui/lib/subagents/protocol";

/**
 * 后台子代理运行登记表。
 *
 * 同步派发时 `Agent` 工具 await 全部 run；后台派发则把 run 交给这里托管：
 * - 每个批次一个独立 AbortController（只有「停止全部」/用户停止本会话时才取消）；
 * - 批次没跑完就跨过了本轮结束，所以控制器不能挂在轮次上；
 * - 跑完把报告汇总后广播一次，宿主据此写消息总线并决定要不要自动续跑。
 *
 * 只活在当前窗口进程里：应用退出即丢（重启恢复是独立的一档，见后续阶段）。
 */

export type BackgroundBatchView = {
  conversationId: string;
  parentToolCallId: string;
  total: number;
  completed: number;
  /** 编排器内部波次：进度可见，但结算不外发。 */
  internal: boolean;
};

export type BackgroundBatchSettledEvent = {
  conversationId: string;
  parentToolCallId: string;
  reports: SubagentReportDetails[];
  cancelled: boolean;
  /** 编排器内部波次：ChatPage 的自动续跑/总线投递必须跳过。 */
  internal: boolean;
};

type BackgroundBatch = {
  view: BackgroundBatchView;
  controller: AbortController;
  reports: SubagentReportDetails[];
  cancelled: boolean;
};

const batches = new Map<string, BackgroundBatch>();
const listeners = new Set<() => void>();
const settledListeners = new Set<(event: BackgroundBatchSettledEvent) => void>();

let currentConversationId: string | null = null;
let snapshot: readonly BackgroundBatchView[] = [];

function keyOf(conversationId: string, parentToolCallId: string) {
  return `${conversationId}\u0000${parentToolCallId}`;
}

function rebuild() {
  snapshot = [...batches.values()]
    .filter((batch) => batch.view.conversationId === currentConversationId)
    .map((batch) => batch.view);
  for (const listener of listeners) listener();
}

/** 宿主在切换会话时告诉登记表「当前是谁」，画布据此只显示本会话的后台批次。 */
export function setBackgroundRunsConversation(conversationId: string | null) {
  if (currentConversationId === conversationId) return;
  currentConversationId = conversationId;
  rebuild();
}

export function subscribeBackgroundRuns(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 当前会话的后台批次快照；引用稳定，可直接给 useSyncExternalStore。 */
export function getBackgroundRunsSnapshot(): readonly BackgroundBatchView[] {
  return snapshot;
}

export function getBackgroundRunningCount(): number {
  return snapshot.reduce((total, batch) => total + (batch.total - batch.completed), 0);
}

/** 订阅「批次结束」：宿主用它写结果消息并触发自动续跑。 */
export function onBackgroundBatchSettled(listener: (event: BackgroundBatchSettledEvent) => void) {
  settledListeners.add(listener);
  return () => {
    settledListeners.delete(listener);
  };
}

/**
 * 登记一个后台批次。`total` 为 0 时返回 null（没有可跑的 run，不必留空批次）。
 */
export function startBackgroundBatch(params: {
  conversationId: string;
  parentToolCallId: string;
  total: number;
  internal?: boolean;
}) {
  if (params.total <= 0) return null;
  const controller = new AbortController();
  const batch: BackgroundBatch = {
    view: {
      conversationId: params.conversationId,
      parentToolCallId: params.parentToolCallId,
      total: params.total,
      completed: 0,
      internal: params.internal === true,
    },
    controller,
    reports: [],
    cancelled: false,
  };
  batches.set(keyOf(params.conversationId, params.parentToolCallId), batch);
  rebuild();

  const settle = (report: SubagentReportDetails) => {
    const key = keyOf(params.conversationId, params.parentToolCallId);
    const live = batches.get(key);
    if (!live) return;
    live.reports.push(report);
    live.view = { ...live.view, completed: live.view.completed + 1 };
    if (live.view.completed >= live.view.total) {
      batches.delete(key);
      rebuild();
      const event: BackgroundBatchSettledEvent = {
        conversationId: live.view.conversationId,
        parentToolCallId: live.view.parentToolCallId,
        reports: live.reports,
        cancelled: live.cancelled || controller.signal.aborted,
        internal: live.view.internal,
      };
      for (const listener of settledListeners) listener(event);
    } else {
      rebuild();
    }
  };

  return { controller, settle };
}

/** 停止后台批次：不传 conversationId 时停全部（切换账号/退出前的兜底）。 */
export function cancelBackgroundRuns(conversationId?: string) {
  for (const batch of batches.values()) {
    if (conversationId && batch.view.conversationId !== conversationId) continue;
    batch.cancelled = true;
    batch.controller.abort();
  }
}

/** 测试用：清空登记表（不触发 settled 事件）。 */
export function resetBackgroundRunsForTests() {
  batches.clear();
  currentConversationId = null;
  snapshot = [];
}
