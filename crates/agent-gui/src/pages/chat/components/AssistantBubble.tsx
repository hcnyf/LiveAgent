import { LiveAssistantStatus } from "@liveagent/ui/components/chat/AssistantStatus";
import { AssistantWorkTrace } from "@liveagent/ui/components/chat/AssistantWorkTrace";
import type { AssistantTurnLayoutEntry } from "@liveagent/ui/components/chat/assistant-bubble/assistantBubbleUtils";
import {
  countWorkEntries,
  formatWorkCountsLabel,
  type GroupedRoundBlock,
  resolveActiveThinkingEntryKey,
  resolveActiveWorkEntry,
  resolveActiveWorkTailKeys,
  resolveCurrentWorkEntryKey,
  resolveInterstitialWorkTextKeys,
  segmentWorkEntries,
} from "@liveagent/ui/components/chat/assistant-bubble/assistantBubbleUtils";
import { RoundBlockContent } from "@liveagent/ui/components/chat/assistant-bubble/RoundContent";
import {
  SubagentCanvas,
  SubagentCanvasLookupProvider,
  useSubagentCanvasLookupFromBlocks,
} from "@liveagent/ui/components/chat/assistant-bubble/SubagentCanvas";
import { RetryDetailsBlock } from "@liveagent/ui/components/chat/RetryDetailsBlock";
import { WorkProcessOlderEntries } from "@liveagent/ui/components/chat/WorkProcessOlderEntries";
import { WorkProcessRow } from "@liveagent/ui/components/chat/WorkProcessRow";
import { useLocale } from "@liveagent/ui/i18n/index";
import type { ChatFileLink } from "@liveagent/ui/lib/chat/chatFileLinks";
import {
  mergeSubagentCanvasGroups,
  orderedSubagentCanvasGroups,
  withoutCanvasSubagentCards,
} from "@liveagent/ui/lib/chat/subagentCanvas";
import { Fragment, memo, useMemo } from "react";
import type { RetryAttemptRecord } from "../../../lib/chat/conversation/liveTranscriptStore";
import type { AssistantUnitRow } from "../transcript/rowModel";

/** 稳定空引用：非活回合没有「尾巴」，不必每次渲染都建一个空 Set。 */
const EMPTY_WORK_TAIL_KEYS: ReadonlySet<string> = new Set();

/** 稳定空引用：footer 行没有块，不必每次渲染都建一个空数组。 */
const EMPTY_CANVAS_BLOCK_LISTS: readonly (readonly GroupedRoundBlock[])[] = [];

export const AssistantBubbleUnit = memo(function AssistantBubbleUnit(props: {
  row: AssistantUnitRow;
  isCompactionRunning: boolean;
  awaitingDecision?: boolean;
  toolStatus: string | null;
  retryAttempts?: RetryAttemptRecord[];
  workdir?: string;
  onOpenFileLink?: (link: ChatFileLink) => void;
}) {
  const {
    row,
    isCompactionRunning,
    awaitingDecision = false,
    toolStatus,
    retryAttempts,
    workdir,
    onOpenFileLink,
  } = props;
  // hook 必须在下面 `footer` 的提前 return 之前调用。
  const { locale, t } = useLocale();
  const { unit } = row;
  // 子代理画布的查表必须在提前 return 之前算（Hook 不能条件调用）。
  // 桌面端转录拿的是已经分组好的块，不走 `UiRound`，所以要单独喂给画布上下文，
  // 否则只会渲染旧的会话内父子树。
  const canvasBlockLists: readonly (readonly GroupedRoundBlock[])[] =
    unit.kind === "work-trace"
      ? [unit.entries.map((entry) => entry.block)]
      : unit.kind === "block"
        ? [[unit.block]]
        : EMPTY_CANVAS_BLOCK_LISTS;
  const subagentCanvasLookup = useSubagentCanvasLookupFromBlocks(canvasBlockLists);
  // 画布在 work trace 之外渲染：过程收起后后台任务的入口/停止按钮仍然可见。
  // 同一回复里多批子代理合并成一块画布（左侧一个主会话父节点），不再按批叠成多块画布。
  const mergedSubagentGroup = useMemo(
    () => mergeSubagentCanvasGroups(orderedSubagentCanvasGroups(subagentCanvasLookup)),
    [subagentCanvasLookup],
  );
  if (unit.kind === "footer") return null;

  // 已被画布接管的子代理卡不再在 work trace 里重复渲染一份父子树卡：
  // 否则主会话正在进行、过程展开时，同一子代理会同时出现「树卡 + 画布节点」两张卡。
  const workEntries =
    unit.kind === "work-trace"
      ? withoutCanvasSubagentCards(unit.entries, subagentCanvasLookup)
      : [];
  const activeThinkingKey =
    unit.kind === "work-trace" && row.live ? resolveActiveThinkingEntryKey(workEntries) : null;
  const collapsedTailEntry =
    unit.kind === "work-trace" && row.live ? resolveActiveWorkEntry(workEntries) : null;
  // 工具批次与思考同一口径：这段之后模型还没输出就算「还在进行」，默认展开。
  const activeWorkTailKeys =
    unit.kind === "work-trace" && row.live
      ? resolveActiveWorkTailKeys(workEntries)
      : EMPTY_WORK_TAIL_KEYS;
  // 尾巴里最新的一条 = 「当前进行中的那一步」，工具行/搜索行/子代理卡片据此自动展开。
  const currentWorkEntryKey =
    unit.kind === "work-trace" && row.live
      ? resolveCurrentWorkEntryKey(workEntries, activeWorkTailKeys)
      : null;
  // 处理过程中的正文（后面还有别的 entry 的 text）：包限高滚动窗口。
  const interstitialWorkTextKeys = resolveInterstitialWorkTextKeys(workEntries);
  // 两次输出之间的过程收成概括条；正文与压缩里程碑留在条外可见。
  const workSegments = segmentWorkEntries(workEntries, {
    activeKey: collapsedTailEntry?.key ?? null,
  });

  const renderWorkEntry = (entry: AssistantTurnLayoutEntry) => (
    <RoundBlockContent
      key={entry.key}
      block={entry.block}
      isLive={row.live}
      renderMode={row.renderMode}
      runningToolCallIds={entry.runningToolCallIds}
      thinkingOpen={row.live ? entry.thinkingOpen : false}
      isLatestThinking={entry.key === activeThinkingKey}
      traceKey={entry.key}
      // entry.key 里的轮序号每条回复都从 r1 重新数，光靠它会跨回合/跨会话撞键，
      // 把上一轮遗留的计时起点算进这一段思考。行键含回答唯一前缀，用它做命名空间。
      traceKeyPrefix={row.key}
      showTurnStatus={
        row.live && unit.kind === "work-trace" && entry.key === unit.latestToolGroupKey
      }
      activeWorkTail={activeWorkTailKeys.has(entry.key)}
      isCurrentWorkEntry={entry.key === currentWorkEntryKey}
      isInterstitialWorkText={interstitialWorkTextKeys.has(entry.key)}
      workdir={workdir}
      onOpenFileLink={onOpenFileLink}
    />
  );

  return (
    <SubagentCanvasLookupProvider value={subagentCanvasLookup}>
      <div className="w-full max-w-full">
        <div className="min-w-0 space-y-2">
          {row.mutable && retryAttempts && retryAttempts.length > 0 ? (
            <RetryDetailsBlock attempts={retryAttempts} />
          ) : null}
          {unit.kind === "block" ? (
            <RoundBlockContent
              block={unit.block}
              isLive={row.live}
              renderMode={row.renderMode}
              runningToolCallIds={unit.runningToolCallIds}
              thinkingOpen={unit.thinkingOpen}
              isLatestThinking={unit.isLatestThinking}
              traceKey={row.key}
              workdir={workdir}
              onOpenFileLink={onOpenFileLink}
            />
          ) : null}
          {unit.kind === "work-trace" ? (
            <AssistantWorkTrace
              className="mt-0"
              awaitingDecision={awaitingDecision}
              collapseAfterAnswer={unit.hasAnswer}
              collapsedTail={collapsedTailEntry ? renderWorkEntry(collapsedTailEntry) : null}
              durationMs={unit.durationMs}
              hasDetails={workEntries.length > 0 || isCompactionRunning}
              running={row.live}
              startedAtMs={unit.startedAtMs}
              trackKey={row.key}
            >
              {workSegments.map((segment) =>
                segment.kind === "process" ? (
                  <WorkProcessRow
                    key={segment.key}
                    label={formatWorkCountsLabel(countWorkEntries(segment.entries), t, locale)}
                    running={segment.running}
                    hasOutputAfter={segment.hasOutputAfter}
                  >
                    {segment.hiddenEntries.length > 0 ? (
                      <WorkProcessOlderEntries count={segment.hiddenEntries.length}>
                        {() => segment.hiddenEntries.map((entry) => renderWorkEntry(entry))}
                      </WorkProcessOlderEntries>
                    ) : null}
                    {segment.visibleEntries.map((entry) => renderWorkEntry(entry))}
                  </WorkProcessRow>
                ) : (
                  <Fragment key={segment.key}>{renderWorkEntry(segment.entry)}</Fragment>
                ),
              )}
              {isCompactionRunning ? (
                <LiveAssistantStatus status={toolStatus} isCompaction className="w-full py-1.5" />
              ) : null}
            </AssistantWorkTrace>
          ) : null}
          {/* 运行中：画布跟在过程区之后（流式正文在过程区里，位于画布上方），停在会话底部；
              收尾后由 footer 行在正文之后渲染画布，正文始终在画布上方，不会跨过画布跳动。 */}
          {unit.kind === "work-trace" && row.live && mergedSubagentGroup ? (
            <SubagentCanvas
              key={mergedSubagentGroup.parentToolCallId}
              group={mergedSubagentGroup}
            />
          ) : null}
        </div>
      </div>
    </SubagentCanvasLookupProvider>
  );
});
