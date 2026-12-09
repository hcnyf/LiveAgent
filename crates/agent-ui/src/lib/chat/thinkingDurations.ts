// Reasoning blocks carry no timing metadata from providers, so "思考了 Xs" is
// measured client-side while a segment streams. State lives at module scope,
// keyed by the transcript entry key, so it survives virtualization unmounts
// mid-run; after an app reload the header simply falls back to the untimed
// "思考过程" label. Both maps are idempotent per key, which lets renderers
// call resolveThinkingDurationMs during render (StrictMode double-render safe).
//
// 两个真实故障驱动了下面的 activity/stale 逻辑：
// 1. `active` 指的是「这一段是当前工作项」，并不是「推理还在出字」。工具执行、
//    等待审批期间它依然为真，于是把整轮时长都算进思考（23/43 分钟那种）。
//    传入 `activity`（推理文本长度）后，只有文本还在增长才算活跃，结算时间取
//    **最后一次活跃**而不是结算那一刻。
// 2. 组件被虚拟化卸载后，可能在很久之后才以 inactive 身份重新挂载；旧实现用
//    「此刻」减起点，同样得到几十分钟。取最后活跃时间后这个偏差消失。
//
// 3. 键会跨代复用（见下面的 STALE_RUN_GAP_MS 注释）。宿主应当给键加回合前缀
//    （RoundContent 的 traceKeyPrefix）；这里的判定是给「拿不到回合唯一键」的
//    调用方的兜底，保证旧一代的状态不会冒充新一代的用时。

const MAX_TRACKED_SEGMENTS = 512;

/** 键上次活跃超过这个时长又被激活 = 新的一轮复用了同一个键，重新起表。 */
const STALE_RUN_GAP_MS = 45_000;

/**
 * 「文本变长但仍算换代」的间隔门槛：同一段推理在工具执行后继续出字只隔几十秒，
 * 而换代的键至少来自上一回合，间隔远大于此。取 5 分钟避免把长停顿误判成换代。
 */
const REUSE_GROWTH_GAP_MS = 5 * 60_000;

/** 已结算的用时 + 结算时的文本长度（用来确认读的还是同一段推理）。 */
type SettledDuration = { ms: number; activity?: number };

const startedAt = new Map<string, number>();
const lastActivityAt = new Map<string, number>();
const lastActivityValue = new Map<string, number>();
const settledDurations = new Map<string, SettledDuration>();

function trimOldest<V>(map: Map<string, V>) {
  while (map.size > MAX_TRACKED_SEGMENTS) {
    const oldest = map.keys().next().value;
    if (oldest === undefined) return;
    map.delete(oldest);
  }
}

/**
 * Reads the settled duration for a reasoning segment, advancing the tracker
 * as a side effect: an active segment starts (or keeps) its clock and reports
 * null; an inactive segment settles a pending clock exactly once. A segment
 * that was never observed streaming (history reload) always reports null.
 *
 * `activity` 是"这一段还在出字"的证据（调用方传推理文本长度）。给了它，结算
 * 时间取最后一次活跃；不给则维持旧行为（结算时刻减起点）。
 */
export function resolveThinkingDurationMs(
  key: string,
  active: boolean,
  now = Date.now(),
  activity?: number,
): number | null {
  if (active) {
    // 键会被**跨代复用**：回合键按轮计数，于是每一轮的第一段思考都叫同一个名字
    // （如 `r1:thinking-1`）。若该键上一代已经结算过，必须先丢掉那个陈旧值再重新
    // 起表——否则这一代的首次思考不会重新计时，结算时会直接把上一代测出来的用时
    // 当成这一代的（表现为每轮首次思考固定显示同一个错误时长）。
    settledDurations.delete(key);

    const started = startedAt.get(key);
    const last = lastActivityAt.get(key);
    const lastValue = lastActivityValue.get(key);
    const staleGap = last !== undefined && now - last > STALE_RUN_GAP_MS;
    const growthGap = last !== undefined && now - last > REUSE_GROWTH_GAP_MS;
    // 同键的上一代若被虚拟化卸载、从未结算，这里必须重新起表，否则会把上一代的
    // 起点算进来（23/43 分钟那种）。两种证据：
    // - 文本变短了：推理文本在一段里只增长，变短只可能是新一代（首块更短）；
    // - 文本变长但中间隔了很久（>5 分钟）：新一代的首块恰好比上一代长。正在流式
    //   出字的同一段不会隔这么久，所以不会被打断。
    // 不带 activity 的旧调用退回时间间隔判断。
    const restartedRun =
      activity !== undefined
        ? lastValue !== undefined && (activity < lastValue || (activity > lastValue && growthGap))
        : started !== undefined && staleGap;
    if (started === undefined || restartedRun) {
      startedAt.set(key, now);
      trimOldest(startedAt);
      lastActivityAt.set(key, now);
      trimOldest(lastActivityAt);
      if (activity !== undefined) {
        lastActivityValue.set(key, activity);
        trimOldest(lastActivityValue);
      }
      return null;
    }

    if (activity === undefined) {
      lastActivityAt.set(key, now);
      trimOldest(lastActivityAt);
      return null;
    }
    // 文本继续增长才算活跃；工具执行/等待期间不推进活动时间。
    if (lastActivityValue.get(key) !== activity) {
      lastActivityValue.set(key, activity);
      trimOldest(lastActivityValue);
      lastActivityAt.set(key, now);
      trimOldest(lastActivityAt);
    }
    return null;
  }

  const start = startedAt.get(key);
  if (start !== undefined) {
    const endedAt = activity === undefined ? now : (lastActivityAt.get(key) ?? now);
    startedAt.delete(key);
    lastActivityAt.delete(key);
    lastActivityValue.delete(key);
    settledDurations.set(key, { ms: Math.max(0, endedAt - start), activity });
    trimOldest(settledDurations);
  }
  const settled = settledDurations.get(key);
  if (!settled) return null;
  // 键复用的第二种表现：新一代只以 inactive 身份出现（根本没被观测到出字）。
  // 旧结算值属于上一代，不能被当成这一代的用时（否则一个刚出现的思考块会直接
  // 顶着上一代测出来的 10/19 分钟）。文本长度是结算那一刻的快照，同一段反复
  // 重读时它不会变，于是拿它当身份校验：长度不符 = 不是同一段。
  if (activity === undefined) return settled.ms;
  return settled.activity === activity ? settled.ms : null;
}
