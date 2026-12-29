import type { BackgroundBatchSettledEvent } from "./backgroundRuns";

export const SUBAGENT_RESULT_TURN_WAIT_MS = 10 * 60_000;

const MAX_AUTO_CONTINUE_CHAIN = 3;
const SEND_RETRY_ATTEMPTS = 3;
const SEND_RETRY_DELAY_MS = 300;
const TURN_POLL_INTERVAL_MS = 500;
const MAX_DELIVERED_KEYS = 2_000;

export type SubagentResultDeliveryDeps = {
  getCurrentConversationId: () => string;
  isConversationRunning: (conversationId: string) => boolean;
  isAutoContinueEnabled: () => boolean;
  /** 把结果写进消息总线（写完不再发结果回传消息）。 */
  deliverViaBus: (event: BackgroundBatchSettledEvent) => Promise<void>;
  /** 发一条「结果回传」用户消息开启自动续跑；true 表示已提交并开始回合。 */
  sendResultsMessage: (event: BackgroundBatchSettledEvent) => Promise<boolean>;
  /**
   * 返回已被父会话通过消息总线消费过的报告（runId 或 id）。子代理自己用 SendMessage
   * 把结果发给 parent 且主会话已经读到并处理过时，不再补发「结果回传」消息，避免重复触发。
   */
  getConsumedReportIds?: (event: BackgroundBatchSettledEvent) => Promise<ReadonlySet<string>>;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
};

/**
 * 一个后台批次的稳定去重键：以批次内全部子代理 runId 为准（没有 runId 时退回父调用 id）。
 * 同一批结果即使结算事件被广播/入队多次，也只会命中同一个键。
 */
export function subagentResultBatchKey(
  event: Pick<BackgroundBatchSettledEvent, "conversationId" | "parentToolCallId" | "reports">,
): string {
  const runIds = event.reports
    .map((report) => (report.runId || report.id || "").trim())
    .filter(Boolean)
    .sort();
  const identity = runIds.length > 0 ? runIds.join(",") : event.parentToolCallId;
  return `${event.conversationId}:${identity}`;
}

/**
 * 后台子代理结果的串行投递器。
 *
 * 设计原则（对应「主会话进行中已处理结果，主会话完成后又收到一次」的修复）：
 * 1. **互斥单通道**：写总线与发「结果回传」消息二选一，绝不双写；旧版「先写总线再挂起
 *    deferred，切回时再入队 send」会让同一份结果被模型消费两次，已彻底移除。
 * 2. **幂等**：按批次去重键登记已投递集合，重复入队/重复回调直接忽略（工程层强制）。
 * 3. **不打断在跑回合**：同一会话且允许自动续跑时，主会话在跑就等它本轮真正结束，
 *    只投一次结果回传；非当前会话则写一次总线（后台运行中的主会话经总线增量实时读到，
 *    空闲主会话下次发言时从总线快照读到），不挂起补发。
 */
export function createSubagentResultDelivery(deps: SubagentResultDeliveryDeps) {
  const queue: BackgroundBatchSettledEvent[] = [];
  const deliveredKeys = new Set<string>();
  const now = deps.now ?? (() => Date.now());
  const sleep =
    deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)));
  let draining = false;
  let autoContinueChain = 0;

  const rememberDelivered = (key: string) => {
    deliveredKeys.add(key);
    if (deliveredKeys.size > MAX_DELIVERED_KEYS) {
      const oldest = deliveredKeys.values().next().value;
      if (oldest !== undefined) deliveredKeys.delete(oldest);
    }
  };

  /**
   * 主会话本轮结束后，把队列里同一会话、同一时刻都在等待投递的其它批次并进来：
   * 多个子代理批次几乎同时结束时，只发一条「结果回传」给主会话（不是每批一条）。
   * 被合并的事件同样登记为已投递（幂等），之后绝不会再单独投一次。
   */
  const takeQueuedSameConversation = (
    base: BackgroundBatchSettledEvent,
  ): BackgroundBatchSettledEvent => {
    const merged: BackgroundBatchSettledEvent[] = [];
    for (let index = 0; index < queue.length; ) {
      const candidate = queue[index];
      if (
        candidate &&
        !candidate.internal &&
        candidate.conversationId === base.conversationId &&
        !deliveredKeys.has(subagentResultBatchKey(candidate))
      ) {
        merged.push(candidate);
        queue.splice(index, 1);
      } else {
        index += 1;
      }
    }
    if (merged.length === 0) return base;
    for (const other of merged) rememberDelivered(subagentResultBatchKey(other));
    const seen = new Set<string>();
    const reports = [...base.reports, ...merged.flatMap((entry) => entry.reports)].filter(
      (report) => {
        const identity = (report.runId || report.id || "").trim();
        if (!identity) return true;
        if (seen.has(identity)) return false;
        seen.add(identity);
        return true;
      },
    );
    return {
      conversationId: base.conversationId,
      parentToolCallId: base.parentToolCallId,
      reports,
      cancelled: base.cancelled || merged.some((entry) => entry.cancelled),
      internal: false,
    };
  };

  /**
   * 过滤掉已经被父会话经消息总线消费过的报告。全部都被消费过时返回 null（整批不再回传）。
   */
  const withoutConsumedReports = async (
    event: BackgroundBatchSettledEvent,
  ): Promise<BackgroundBatchSettledEvent | null> => {
    if (!deps.getConsumedReportIds) return event;
    let consumed: ReadonlySet<string>;
    try {
      consumed = await deps.getConsumedReportIds(event);
    } catch {
      return event;
    }
    if (consumed.size === 0) return event;
    const remaining = event.reports.filter((report) => {
      const runId = (report.runId || "").trim();
      const id = (report.id || "").trim();
      return !(runId && consumed.has(runId)) && !(id && consumed.has(id));
    });
    if (remaining.length === 0) return null;
    if (remaining.length === event.reports.length) return event;
    return { ...event, reports: remaining };
  };

  const deliverOne = async (event: BackgroundBatchSettledEvent) => {
    // 编排器的中间波次只给编排器自己用：进度照常显示，但不写总线、不续跑。
    if (event.internal) return;
    const key = subagentResultBatchKey(event);
    if (deliveredKeys.has(key)) return;
    rememberDelivered(key);

    // 子代理已通过 SendMessage 把结果发给 parent，且主会话已经读到并处理过：
    // 不再补发结果回传（否则主会话停下后会再被同一结果唤醒一次）。
    const current = await withoutConsumedReports(event);
    if (!current) return;

    if (!deps.isAutoContinueEnabled()) {
      await deps.deliverViaBus(current);
      return;
    }
    if (current.conversationId !== deps.getCurrentConversationId()) {
      await deps.deliverViaBus(current);
      return;
    }

    // 上一轮还没收尾就等着，直到本轮真正结束；只有用户切走或撞到硬上限才退回总线。
    const deadline = now() + SUBAGENT_RESULT_TURN_WAIT_MS;
    while (
      deps.isConversationRunning(current.conversationId) &&
      deps.getCurrentConversationId() === current.conversationId &&
      now() < deadline
    ) {
      await sleep(TURN_POLL_INTERVAL_MS);
    }

    if (deps.getCurrentConversationId() !== current.conversationId) {
      // 用户切走：只写一次总线（不挂起补发），杜绝回来后同一份结果再投一次。
      await deps.deliverViaBus(current);
      return;
    }
    if (
      deps.isConversationRunning(current.conversationId) ||
      autoContinueChain >= MAX_AUTO_CONTINUE_CHAIN
    ) {
      await deps.deliverViaBus(current);
      return;
    }

    const coalesced = takeQueuedSameConversation(current);
    // 合并进来的其它批次也可能已经被主会话经总线消费过，发送前再过滤一次。
    const deliverable = await withoutConsumedReports(coalesced);
    if (!deliverable) return;
    autoContinueChain += 1;
    // 上一轮刚结束的一瞬间，发送链路可能还没释放 isSending：重试几次再退回总线。
    // send 返回 false 只发生在消息未落库/回合未启动之前，因此重试不会重复开轮。
    let sent = false;
    for (let attempt = 0; attempt < SEND_RETRY_ATTEMPTS && !sent; attempt += 1) {
      if (attempt > 0) await sleep(SEND_RETRY_DELAY_MS);
      sent = await deps.sendResultsMessage(deliverable);
    }
    if (!sent) await deps.deliverViaBus(deliverable);
  };

  const drain = async () => {
    if (draining) return;
    draining = true;
    try {
      while (queue.length > 0) {
        const next = queue.shift();
        if (!next) break;
        await deliverOne(next);
      }
    } finally {
      draining = false;
      if (queue.length > 0) void drain();
    }
  };

  return {
    enqueue(event: BackgroundBatchSettledEvent) {
      queue.push(event);
      void drain();
    },
    /** 用户亲自发言或切换会话时，连续自动续跑计数从头开始。 */
    resetAutoContinueChain() {
      autoContinueChain = 0;
    },
  };
}
