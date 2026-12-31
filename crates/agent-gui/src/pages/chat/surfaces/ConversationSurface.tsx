import { CHAT_TRANSCRIPT_WIDTH_CSS_VAR } from "@liveagent/ui/pages/chat/transcript/TranscriptWidthControls";
import type { CSSProperties, ReactNode } from "react";
import type {
  ConversationSurfaceController,
  ConversationSurfaceSnapshot,
} from "../conversations/conversationControllerTypes";
import { useConversationSurfaceSnapshot } from "../conversations/useConversationSurfaceSnapshot";

type ConversationSurfaceContent = {
  transcript: ReactNode;
  composer: ReactNode;
};

type ConversationSurfaceProps = {
  paneId: string;
  contentWidth: number;
  controller: ConversationSurfaceController;
  renderContent(snapshot: ConversationSurfaceSnapshot): ConversationSurfaceContent;
};

export function ConversationSurface(props: ConversationSurfaceProps) {
  const { paneId, contentWidth, controller, renderContent } = props;
  const snapshot = useConversationSurfaceSnapshot(controller);
  const { transcript, composer } = renderContent(snapshot);

  // 原生文件拖入的会话级投放区：拖到该会话面板任意位置（正文或输入区）都按
  // 这个会话导入附件。输入框卡片上的标记保留（WebUI/HTML5 仍用），这里补上
  // 外层区域，避免拖到正文区时被静默忽略。
  return (
    <div
      data-workbench-pane-id={paneId}
      data-workbench-surface="conversation"
      data-workbench-surface-id={`conversation:${snapshot.conversationId}`}
      data-chat-width-owner=""
      data-conversation-compaction-phase={snapshot.compaction.phase}
      data-conversation-approval-count={snapshot.approvals.length}
      data-file-upload-drop-zone=""
      data-file-upload-conversation-id={snapshot.conversationId}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
      style={
        {
          [CHAT_TRANSCRIPT_WIDTH_CSS_VAR]: `${contentWidth}px`,
        } as CSSProperties
      }
    >
      <div data-conversation-transcript="" className="contents">
        {transcript}
      </div>
      <div data-conversation-composer="" className="contents">
        {composer}
      </div>
    </div>
  );
}
