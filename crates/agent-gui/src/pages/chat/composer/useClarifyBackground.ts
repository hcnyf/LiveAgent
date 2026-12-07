import { useCallback, useEffect, useRef } from "react";
import type {
  RenderAssistantGroup,
  RenderTimelineItem,
} from "../../../lib/chat/conversation/conversationState";

/** 喂给澄清模型的上下文上限：够看清「刚才聊到哪」，又不至于把整轮历史塞进 prompt。 */
const MAX_CLARIFY_BACKGROUND_CHARS = 4000;

/** 一条助手回合里最后一段正文（跳过思考与工具过程）。 */
function lastAnswerText(group: RenderAssistantGroup): string {
  for (let roundIndex = group.rounds.length - 1; roundIndex >= 0; roundIndex -= 1) {
    const blocks = group.rounds[roundIndex]?.blocks ?? [];
    const texts: string[] = [];
    for (const block of blocks) {
      if (block.kind === "text" && block.text.trim()) texts.push(block.text.trim());
    }
    if (texts.length > 0) return texts.join("\n\n");
  }
  return "";
}

/**
 * 取「上一轮对话」：最后一条用户消息 + 最后一段助手正文。
 *
 * 这是「输入框为空时用澄清」的输入源：没有草稿时，模型只能靠它推断用户下一步想做什么。
 * 只取最后一轮（而不是整段历史）——澄清要的是上下文，不是完整档案；太长反而稀释信号。
 */
export function readClarifyBackground(items: readonly RenderTimelineItem[]): string {
  let assistantText = "";
  let userText = "";
  for (let index = items.length - 1; index >= 0; index -= 1) {
    const item = items[index];
    if (!userText && item.kind === "user" && item.text.trim()) {
      userText = item.text.trim();
      continue;
    }
    if (!assistantText && item.kind === "assistant") {
      assistantText = lastAnswerText(item);
    }
    if (userText && assistantText) break;
  }
  if (!userText && !assistantText) return "";

  const parts: string[] = [];
  if (userText) parts.push(`<user>\n${userText}\n</user>`);
  if (assistantText) parts.push(`<assistant>\n${assistantText}\n</assistant>`);
  const joined = parts.join("\n\n");
  return joined.length > MAX_CLARIFY_BACKGROUND_CHARS
    ? joined.slice(-MAX_CLARIFY_BACKGROUND_CHARS)
    : joined;
}

/**
 * 稳定的「读上一轮对话」回调：转录每帧都在变，但澄清只在点击时取一次，
 * 所以用 ref 持有最新值，闭包身份保持不变（避免把 composer 的 memo 击穿）。
 */
export function useReadClarifyBackground(items: readonly RenderTimelineItem[]) {
  const itemsRef = useRef(items);
  useEffect(() => {
    itemsRef.current = items;
  }, [items]);
  return useCallback(() => readClarifyBackground(itemsRef.current), []);
}
