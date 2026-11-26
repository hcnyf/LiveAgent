import type { Tool, ToolCall, ToolResultMessage } from "@earendil-works/pi-ai";

import type { SubagentScheduler } from "../subagents/scheduler";

export * from "@liveagent/ui/contracts/builtinTools";
export type {
  TaskItem,
  TaskListResultDetails,
  TaskListState,
  TaskStatus,
} from "@liveagent/ui/contracts/task";

import type { BuiltinToolBundleShape } from "@liveagent/ui/contracts/builtinTools";

export type BuiltinToolExecutionContext = {
  parentToolCall: ToolCall;
  subagentScheduler?: SubagentScheduler;
  /**
   * 编排器内部波次：批次登记表照常计进度、画布照常出卡片，但结算事件不外发
   * （不写消息总线、不触发自动续跑），由编排器自己拿结果决定下一波。
   */
  internalSubagentBatch?: boolean;
  emitToolCall?: (toolCall: ToolCall) => void;
  emitToolExecutionStart?: (toolCall: ToolCall) => void;
  emitToolResult?: (toolCall: ToolCall, toolResult: ToolResultMessage) => void;
  emitToolStatus?: (status: string | null) => void;
};

export type BuiltinToolExecutor = (
  toolCall: ToolCall,
  signal?: AbortSignal,
  context?: BuiltinToolExecutionContext,
) => Promise<ToolResultMessage>;

export type BuiltinToolBundle<TExtra extends object = object> = BuiltinToolBundleShape<
  Tool,
  BuiltinToolExecutor,
  TExtra
>;
