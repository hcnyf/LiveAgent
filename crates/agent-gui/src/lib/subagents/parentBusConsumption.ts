/**
 * 主会话已消费的消息总线游标（按会话记录）。
 *
 * 后台子代理常主动用 SendMessage 把结果发给 parent：主会话运行中会经 bus delta
 * 读到并处理。此时子代理批次结算后，投递器不能再补发一条「结果回传」消息
 * （否则主会话停下来后会再次被同一结果唤醒）。投递器靠这里的游标判断某条
 * 发给 parent 的总线消息是否已经被主会话读过。
 */
const consumedSeqByConversation = new Map<string, number>();
const MAX_TRACKED_CONVERSATIONS = 500;

export function noteParentBusConsumed(conversationId: string | undefined, seq: number) {
  const id = conversationId?.trim();
  if (!id || !Number.isFinite(seq) || seq <= 0) return;
  const previous = consumedSeqByConversation.get(id) ?? 0;
  if (seq <= previous) return;
  consumedSeqByConversation.set(id, Math.floor(seq));
  if (consumedSeqByConversation.size > MAX_TRACKED_CONVERSATIONS) {
    const oldest = consumedSeqByConversation.keys().next().value;
    if (oldest !== undefined) consumedSeqByConversation.delete(oldest);
  }
}

export function getParentBusConsumedSeq(conversationId: string | undefined): number {
  const id = conversationId?.trim();
  if (!id) return 0;
  return consumedSeqByConversation.get(id) ?? 0;
}

/** 仅测试用：清空跨会话游标。 */
export function resetParentBusConsumedSeqForTests() {
  consumedSeqByConversation.clear();
}
