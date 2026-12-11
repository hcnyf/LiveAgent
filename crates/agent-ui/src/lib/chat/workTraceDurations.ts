/**
 * 「已处理」用时的实测缓存。
 *
 * 落定后 work trace 的用时有两个来源：
 * 1. **实测**：运行中从用户发消息起算的秒表。它覆盖思考、工具执行、最后一轮
 *    生成的全部时间，是我们看着这轮跑完时唯一可信的数字。
 * 2. **历史代理** `durationMs`：`最后一个 assistant 消息时间 − 用户消息时间`。
 *    消息时间戳是「该轮开始流式」的时刻，于是它只算到最后一轮开始为止——
 *    最后一轮（常常就是思考＋答案那一轮）的生成时间完全没进去。单轮思考的
 *    回合里，这个代理恰好≈思考时长，看起来就像"已处理时间变成了思考时间"。
 *
 * 组件实例在回合落定时不会重挂载（见 rowModel 的零 remount 约定），所以实测值
 * 能直接沿用；这个模块只负责让它在**虚拟化卸载后重新挂载**时也还能读到同一
 * 个数（否则会退回代理值）。键用宿主给的回合键（桌面端 row.key）。
 */

const MAX_TRACKED_TURNS = 256;

const measuredDurations = new Map<string, number>();

/** 记下某个回合的实测用时；重复写入按「最近使用」刷新位置。 */
export function rememberWorkTraceDurationMs(key: string, durationMs: number): void {
  const value = Math.max(0, Math.floor(durationMs));
  measuredDurations.delete(key);
  measuredDurations.set(key, value);
  while (measuredDurations.size > MAX_TRACKED_TURNS) {
    const oldest = measuredDurations.keys().next().value;
    if (oldest === undefined) return;
    measuredDurations.delete(oldest);
  }
}

/** 读回实测用时；没观察过这一轮（历史加载 / 应用重启）返回 undefined。 */
export function readWorkTraceDurationMs(key: string | undefined): number | undefined {
  return key === undefined ? undefined : measuredDurations.get(key);
}

/** 丢掉一条（不传则全部）实测记录：回合重跑、测试隔离用。 */
export function clearWorkTraceDurationMs(key?: string): void {
  if (key === undefined) measuredDurations.clear();
  else measuredDurations.delete(key);
}
