import {
  collectWorkPreviewItems,
  resolveAssistantTurnLayout,
} from "@liveagent/ui/components/chat/assistant-bubble/assistantBubbleUtils";
import {
  SubagentCanvas,
  SubagentCanvasLookupProvider,
  useSubagentCanvasLookupFromRounds,
} from "@liveagent/ui/components/chat/assistant-bubble/SubagentCanvas";
import { ChangedFilesCard } from "@liveagent/ui/components/chat/ChangedFilesCard";
import { PreviewArtifactsRow } from "@liveagent/ui/components/chat/PreviewArtifactsRow";
import { collectChangedFiles } from "@liveagent/ui/lib/chat/changedFiles";
import type { ChatFileLink } from "@liveagent/ui/lib/chat/chatFileLinks";
import type { ConversationMentionReference } from "@liveagent/ui/lib/chat/mentionReferences";
import {
  mergeSubagentCanvasGroups,
  orderedSubagentCanvasGroups,
} from "@liveagent/ui/lib/chat/subagentCanvas";
import type { PendingUploadedFile } from "@liveagent/ui/lib/chat/uploadedFiles";
import { cn } from "@liveagent/ui/lib/shared/utils";
import { memo, useMemo } from "react";
import type { HistoryMessageRef } from "../../../lib/chat/conversation/conversationState";
import type { RetryAttemptRecord } from "../../../lib/chat/conversation/liveTranscriptStore";
import { AssistantBubbleUnit } from "../components/AssistantBubble";
import { AssistantRowFooter } from "./RowActions";
import { useReplyHovered } from "./rowInteraction";
import type { AssistantFooterRenderUnit, AssistantUnitRow } from "./rowModel";

export type AssistantRenderUnitProps = {
  row: AssistantUnitRow;
  showUsage?: boolean;
  usageContextWindow?: number;
  isCompactionRunning: boolean;
  awaitingDecision?: boolean;
  toolStatus: string | null;
  retryAttempts?: RetryAttemptRecord[];
  workdir?: string;
  onOpenFileLink?: (link: ChatFileLink) => void;
  onResendFromEdit: (
    messageRef: HistoryMessageRef,
    text: string,
    attachments: PendingUploadedFile[],
    referencedConversations: ConversationMentionReference[],
  ) => void;
  onBranchConversation?: (messageRef: HistoryMessageRef) => void;
};

const AssistantFooterUnit = memo(function AssistantFooterUnit(props: {
  unit: AssistantFooterRenderUnit;
  replyKey: string;
  compacted: boolean;
  showUsage?: boolean;
  usageContextWindow?: number;
  onResendFromEdit: AssistantRenderUnitProps["onResendFromEdit"];
  onBranchConversation?: AssistantRenderUnitProps["onBranchConversation"];
}) {
  const { unit, compacted, showUsage, usageContextWindow, onResendFromEdit, onBranchConversation } =
    props;
  const actionsVisible = useReplyHovered(props.replyKey);
  const changedFiles = useMemo(
    () => (unit.hasChangedFilesCandidate ? collectChangedFiles(unit.rounds) : null),
    [unit.hasChangedFilesCandidate, unit.rounds],
  );
  // 回合落定后思考过程照旧收起；可预览产物（display_image）在答案下方另起一行，
  // 与共享面（RoundContent）同序：产物预览在前、文件改动卡在后。
  const previewArtifacts = useMemo(() => {
    if (!unit.hasPreviewableArtifactCandidate) return [];
    const layout = resolveAssistantTurnLayout(unit.rounds, { live: false });
    return collectWorkPreviewItems(layout.work, layout.answer);
  }, [unit.hasPreviewableArtifactCandidate, unit.rounds]);
  const usageEntries = useMemo(
    () =>
      showUsage
        ? unit.rounds.flatMap((round) =>
            round.meta?.usage ? [{ key: round.key, usage: round.meta.usage }] : [],
          )
        : undefined,
    [showUsage, unit.rounds],
  );
  // 收尾后的子代理画布：放在 footer 行（正文之后、产物预览/操作栏之前），
  // 让画布始终留在回复底部；运行中的画布由 AssistantBubbleUnit 的 work-trace 行渲染。
  const subagentCanvasLookup = useSubagentCanvasLookupFromRounds(unit.rounds);
  const mergedSubagentGroup = useMemo(
    () => mergeSubagentCanvasGroups(orderedSubagentCanvasGroups(subagentCanvasLookup)),
    [subagentCanvasLookup],
  );

  return (
    <div
      data-actions-visible={actionsVisible ? "true" : undefined}
      data-assistant-row
      className={cn("group/assistant w-full max-w-full", compacted && "opacity-70")}
    >
      {mergedSubagentGroup && subagentCanvasLookup ? (
        <div className="mb-2 w-full max-w-full">
          <div className="min-w-0">
            <SubagentCanvasLookupProvider value={subagentCanvasLookup}>
              <SubagentCanvas
                key={mergedSubagentGroup.parentToolCallId}
                group={mergedSubagentGroup}
              />
            </SubagentCanvasLookupProvider>
          </div>
        </div>
      ) : null}
      {previewArtifacts.length > 0 ? (
        <div className="mb-2 w-full max-w-full">
          <div className="min-w-0">
            <PreviewArtifactsRow items={previewArtifacts} />
          </div>
        </div>
      ) : null}
      {changedFiles ? (
        <div className="w-full max-w-full">
          <div className="min-w-0">
            <ChangedFilesCard summary={changedFiles} />
          </div>
        </div>
      ) : null}
      <AssistantRowFooter
        timestamp={unit.timestamp}
        replyText={unit.replyText}
        usageEntries={usageEntries}
        usageContextWindow={showUsage ? usageContextWindow : undefined}
        retryTarget={unit.retryTarget}
        onResendFromEdit={onResendFromEdit}
        onBranchConversation={onBranchConversation}
      />
    </div>
  );
});

export const AssistantRenderUnit = memo(function AssistantRenderUnit(
  props: AssistantRenderUnitProps,
) {
  const {
    row,
    showUsage,
    usageContextWindow,
    isCompactionRunning,
    awaitingDecision,
    toolStatus,
    retryAttempts,
    workdir,
    onOpenFileLink,
    onResendFromEdit,
    onBranchConversation,
  } = props;
  const compactedClass = row.compacted ? "opacity-70" : "";

  if (row.unit.kind === "footer") {
    return (
      <AssistantFooterUnit
        unit={row.unit}
        compacted={row.compacted}
        showUsage={showUsage}
        usageContextWindow={usageContextWindow}
        replyKey={row.replyKey}
        onResendFromEdit={onResendFromEdit}
        onBranchConversation={onBranchConversation}
      />
    );
  }

  return (
    <div className={cn("group/assistant w-full max-w-full", compactedClass)} data-assistant-row>
      <AssistantBubbleUnit
        row={row}
        isCompactionRunning={isCompactionRunning}
        awaitingDecision={awaitingDecision}
        toolStatus={toolStatus}
        retryAttempts={retryAttempts}
        workdir={workdir}
        onOpenFileLink={onOpenFileLink}
      />
    </div>
  );
});
