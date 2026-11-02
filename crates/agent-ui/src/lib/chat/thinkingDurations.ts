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

const MAX_TRACKED_SEGMENTS = 512;

/** 键上次活跃超过这个时长又被激活 = 新的一轮复用了同一个键，重新起表。 */
const STALE_RUN_GAP_MS = 45_000;

const startedAt = new Map<string, number>();
const lastActivityAt = new Map<string, number>();
const lastActivityValue = new Map<string, number>();
const settledDurations = new Map<string, number>();

function trimOldest(map: Map<string, number>) {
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
    // 键会被**跨轮复用**：回合键按轮计数，于是每一轮的第一段思考都叫同一个名字
    // （如 `r1:thinking-1`）。若该键上一轮已经结算过，必须先丢掉那个陈旧值再重新
    // 起表——否则这一轮的首次思考不会重新计时，结算时会直接把上一轮测出来的用时
    // 当成这一轮的（表现为每轮首次思考固定显示同一个错误时长）。
    settledDurations.delete(key);

    const started = startedAt.get(key);
    const last = lastActivityAt.get(key);
    const lastValue = lastActivityValue.get(key);
    // 同键的上一轮若被虚拟化卸载、从未结算，这里必须重新起表，否则会把上一轮的
    // 起点算进来（23/43 分钟那种）。带 activity 时用「文本变短了」判断新的一轮
    // ——推理文本在单轮里只增长；不带 activity 的旧调用退回时间间隔判断。
    const restartedRun =
      activity !== undefined
        ? lastValue !== undefined && activity < lastValue
        : started !== undefined && last !== undefined && now - last > STALE_RUN_GAP_MS;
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
    settledDurations.set(key, Math.max(0, endedAt - start));
    trimOldest(settledDurations);
  }
  return settledDurations.get(key) ?? null;
}
