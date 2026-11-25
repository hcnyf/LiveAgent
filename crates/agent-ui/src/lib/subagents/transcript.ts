/**
 * 子代理「完整会话」的展示数据：把 `messages_json` 的原始消息压成可直接渲染的步骤。
 *
 * 与 `runDetail.ts` 的区别：那边是给会话内卡片扫一眼的过程摘要（截断 240 字、丢掉工具
 * 结果）；这里是右侧 dock 详情页，要能读到完整正文与工具返回，所以不截断、结果也保留。
 *
 * 入参不受信任：字段缺失、类型不对都只跳过，不抛错。
 */

export type SubagentTranscriptTool = {
  id: string;
  name: string;
  /** 工具参数（原样，交给折叠区做 JSON 预览）。 */
  args: unknown;
  /** 工具返回的纯文本；仍在跑或没有结果时为空。 */
  result: string;
  isError: boolean;
};

export type SubagentTranscriptStep = {
  key: string;
  /** 这一轮的思考正文（不截断）。 */
  thinking: string;
  /** 这一轮的正文（Markdown）。 */
  text: string;
  tools: SubagentTranscriptTool[];
};

export type SubagentTranscriptUsage = {
  input: number;
  output: number;
};

export type SubagentTranscript = {
  steps: SubagentTranscriptStep[];
  usage?: SubagentTranscriptUsage;
};

/**
 * 详情 tab 的展示态（宿主适配器返回）。定义在共享层，GUI/WebUI 两个适配器
 * 各返回自己的实现，组件只认这个形状。
 */
export type SubagentTranscriptView = {
  transcript: SubagentTranscript | undefined;
  status: string;
  prompt: string;
  model: string;
  mode: string;
  rounds: number;
  toolCalls: number;
  startedAt?: number;
  durationMs?: number;
  /** 终态失败原因（重启中断、worktree 降级等），面板直接展示。 */
  error?: string;
  loading: boolean;
};

export const EMPTY_SUBAGENT_TRANSCRIPT_VIEW: SubagentTranscriptView = {
  transcript: undefined,
  // 空串 = 未知。绝不能写 "running"：取不到运行态（被裁剪/会话刚切过来）时
  // 侧边栏会显示「执行中」并一直转圈，哪怕这次运行其实早就失败了。
  status: "",
  prompt: "",
  model: "",
  mode: "",
  rounds: 0,
  toolCalls: 0,
  loading: false,
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function textOfBlocks(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (!isRecord(block)) continue;
    if (block.type === "text" && typeof block.text === "string") parts.push(block.text);
  }
  return parts.join("\n");
}

function argsOf(value: unknown): unknown {
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return undefined;
    try {
      return JSON.parse(trimmed);
    } catch {
      return trimmed;
    }
  }
  return value;
}

function usageOf(value: unknown): SubagentTranscriptUsage | undefined {
  if (!isRecord(value)) return undefined;
  const input = typeof value.input === "number" ? value.input : 0;
  const output = typeof value.output === "number" ? value.output : 0;
  if (input <= 0 && output <= 0) return undefined;
  return { input, output };
}

export function buildSubagentTranscript(messages: unknown): SubagentTranscript {
  if (!Array.isArray(messages)) return { steps: [] };
  const steps: SubagentTranscriptStep[] = [];
  const toolsById = new Map<string, SubagentTranscriptTool>();
  let usage: SubagentTranscriptUsage | undefined;

  for (const message of messages) {
    if (!isRecord(message)) continue;

    if (message.role === "toolResult") {
      const callId = typeof message.toolCallId === "string" ? message.toolCallId : "";
      const tool = toolsById.get(callId);
      if (tool === undefined) continue;
      tool.result = textOfBlocks(message.content).trim();
      tool.isError = message.isError === true;
      continue;
    }

    if (message.role !== "assistant") continue;

    const step: SubagentTranscriptStep = {
      key: typeof message.messageId === "string" ? message.messageId : `step-${steps.length + 1}`,
      thinking: "",
      text: "",
      tools: [],
    };
    const content = Array.isArray(message.content) ? message.content : [];
    const thinking: string[] = [];
    const text: string[] = [];
    for (const block of content) {
      if (!isRecord(block)) continue;
      if (block.type === "thinking" && typeof block.thinking === "string") {
        thinking.push(block.thinking);
        continue;
      }
      if (block.type === "text" && typeof block.text === "string") {
        text.push(block.text);
        continue;
      }
      if (block.type === "toolCall") {
        const name = typeof block.name === "string" ? block.name.trim() : "";
        if (!name) continue;
        const id =
          typeof block.id === "string" && block.id !== ""
            ? block.id
            : `${step.key}-tool-${step.tools.length + 1}`;
        const tool: SubagentTranscriptTool = {
          id,
          name,
          args: argsOf(block.arguments),
          result: "",
          isError: false,
        };
        step.tools.push(tool);
        toolsById.set(id, tool);
      }
    }
    step.thinking = thinking.join("\n").trim();
    step.text = text.join("\n").trim();
    if (typeof message.usage !== "undefined") {
      usage = usageOf(message.usage) ?? usage;
    }
    if (!step.thinking && !step.text && step.tools.length === 0) continue;
    steps.push(step);
  }

  return { steps, usage };
}
