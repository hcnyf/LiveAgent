// crates/agent-ui/src/components/chat/clarify/clarifyTypes.ts
/** 补全小对话的消息。与 pi-ai Context 的 messages 同构，但独立于会话运行时。 */
export type ClarifyMessage = {
  role: "user" | "assistant" | "system";
  content: string;
};

/** 轻量工作区信息：只喂路径/分支，不含文件内容（见设计文档「上下文感知」）。 */
export type ClarifyContext = {
  workdir: string;
  gitBranch?: string;
};

/**
 * 一条输入补全候选。text 是补全后的完整可发送文本：有草稿时以草稿原文逐字开头、
 * 后接续写；空草稿（根据上一轮对话）模式下就是完整的一句新消息。
 */
export type ClarifyCompletion = {
  text: string;
};

/**
 * 执行一次补全调用。messages 含 system；返回完整回复文本（已由宿主拼装）。
 * onTextDelta 用于面板流式上屏；signal 由状态机贯穿取消。
 */
export type RunClarifyTurn = (
  messages: ClarifyMessage[],
  signal: AbortSignal,
  onTextDelta?: (delta: string) => void,
) => Promise<string>;
