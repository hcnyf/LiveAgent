import { useBackgroundSubagents, useSubagentRunDetail } from "@liveagent/adapters/assistantBubble";
import { formatElapsedTime } from "@liveagent/ui/components/chat/AssistantWorkTrace";
import { type MetaTag, MetaTags } from "@liveagent/ui/components/chat/ToolSurfaces";
import type {
  SubagentCardDetails,
  SubagentReportDetails,
} from "@liveagent/ui/lib/subagents/protocol";
import { useEffect, useState } from "react";
import {
  shouldShowSubagentApplyStatus,
  shouldShowSubagentCleanupStatus,
} from "./assistantBubbleUtils";

/** 运行中的耗时每秒跳一次；结束时停表。 */
function useTicker(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

/**
 * 委派卡片的状态行。
 *
 * 卡片的 tool result 是一份快照（后台派发时是 `dispatched`，已完成的是最后一轮报告）。
 * 运行态（当前状态、轮次、工具次数、耗时）在子代理 store 里，且随运行推进变化，
 * 所以这里叠一层实时数据：有运行态就用运行态，没有才退回快照——否则后台跑着的时候
 * 卡片上的状态与统计永远是派发那一刻的值。
 */
const TERMINAL_STATUSES = new Set(["completed", "failed", "cancelled"]);

function isTerminalStatus(status: string | undefined): status is string {
  return Boolean(status && TERMINAL_STATUSES.has(status));
}

export function SubagentCardMetaTags(props: {
  agent: SubagentReportDetails;
  details: SubagentCardDetails;
}) {
  const { agent, details } = props;
  const background = useBackgroundSubagents();
  // 批次还在跑时保持订阅；批次结束、取到终态后自动停表。
  const batchRunning = background.runningParentToolCallIds.has(details.parentToolCallId);
  const { detail } = useSubagentRunDetail({
    agentId: agent.id,
    parentToolCallId: details.parentToolCallId,
    agentIndex: details.index,
    active: batchRunning,
  });

  // 终态优先：卡片快照（emitToolResult）一旦落定，就别让过期的 running 详情盖住它。
  const detailStatus = detail?.status;
  const snapshotStatus = agent.status;
  const status = isTerminalStatus(detailStatus)
    ? detailStatus
    : isTerminalStatus(snapshotStatus)
      ? snapshotStatus
      : (detailStatus ?? snapshotStatus);
  const running = status === "running";
  const now = useTicker(running);
  const rounds = detail?.rounds ?? agent.rounds;
  const toolCalls = detail?.toolCalls ?? agent.toolCalls;
  const durationMs = running
    ? detail?.startedAt !== undefined
      ? Math.max(0, now - detail.startedAt)
      : undefined
    : (detail?.durationMs ?? agent.durationMs);

  const tags: MetaTag[] = [
    { label: "agent", value: `${details.index + 1}/${details.total}` },
    { label: "status", value: status },
  ];
  // 0 / undefined 说明这次运行没留下耗时（例如历史里的派发快照），宁可不显示
  // 也别写成「1s」。
  if (durationMs !== undefined && Number.isFinite(durationMs) && durationMs > 0) {
    tags.push({ label: "took", value: formatElapsedTime(durationMs) });
  }
  if (Number.isFinite(rounds)) tags.push({ label: "rounds", value: String(rounds) });
  if (Number.isFinite(toolCalls)) tags.push({ label: "tools", value: String(toolCalls) });
  // 失败原因（尤其「宿主重启中断」）必须能直接看到，别只给一个 failed。
  const error = detail?.error?.trim();
  if (status === "failed" && error) {
    tags.push({
      label: "error",
      value: error.length > 80 ? `${error.slice(0, 80)}…` : error,
    });
  }
  if (agent.mode === "worktree") tags.push({ label: "mode", value: agent.mode });
  if (shouldShowSubagentApplyStatus(agent) && agent.applyStatus) {
    tags.push({ label: "apply", value: agent.applyStatus });
  }
  if (shouldShowSubagentCleanupStatus(agent) && agent.worktreeCleanupStatus) {
    tags.push({ label: "cleanup", value: agent.worktreeCleanupStatus });
  }

  return <MetaTags tags={tags} />;
}
