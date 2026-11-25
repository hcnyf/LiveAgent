/**
 * 自动续跑消息的标记。
 *
 * 后台子代理跑完后，宿主会替用户发一条「结果回传」消息来开启新一轮。它必须是一条
 * 真实消息（要持久化、要进入模型上下文），但**不应该渲染成用户气泡**——用户没说过
 * 这句话。这里用一个不可见标记前缀把它和用户输入区分开，由转录层改渲染成结果卡片。
 */
export const SUBAGENT_RESULTS_MARKER = "[[liveagent:subagent-results]]";

export function withSubagentResultsMarker(text: string): string {
  return `${SUBAGENT_RESULTS_MARKER}\n${text}`;
}

/** 读回结果正文；不是结果消息时返回 null。 */
export function readSubagentResultsText(text: string): string | null {
  const trimmed = text.trimStart();
  if (!trimmed.startsWith(SUBAGENT_RESULTS_MARKER)) return null;
  return trimmed.slice(SUBAGENT_RESULTS_MARKER.length).replace(/^[ \t]*\r?\n/, "");
}
