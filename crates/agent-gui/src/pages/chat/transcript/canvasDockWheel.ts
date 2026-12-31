// Helpers for wheel gestures over nested scrollers in the transcript (code
// blocks, thinking/tool output windows) and over the docked subagent-canvas
// band outside the scroll viewport. The dock sits outside the viewport, so
// native wheel events never reach the transcript scroller; ChatTranscript's
// wheel listener uses these helpers to decide when the card handles the wheel
// itself and when the transcript should scroll.

/**
 * 该元素是否是纵向可滚动容器（overflow 允许滚动且内容确实溢出）。
 * 只有 `overflow-y: auto/scroll/overlay` 才算，`hidden` 不算。
 */
export function isVerticalScrollRegion(
  overflowY: string,
  clientHeight: number,
  scrollHeight: number,
): boolean {
  if (overflowY !== "auto" && overflowY !== "scroll" && overflowY !== "overlay") return false;
  return scrollHeight - clientHeight > 1;
}

/**
 * 嵌套滚动区域在当前滚轮方向还能继续滚动时返回 true（让内层先自行滚动）。
 * 只认纵向滚动；滚到边界后由调用方决定是否转发。
 */
export function nestedScrollerCanConsumeWheel(
  overflowY: string,
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
  deltaY: number,
): boolean {
  if (!isVerticalScrollRegion(overflowY, clientHeight, scrollHeight)) return false;
  if (deltaY < 0) return scrollTop > 0;
  if (deltaY > 0) return scrollTop + clientHeight < scrollHeight - 1;
  return false;
}

/** 把 wheel 事件的 deltaY 换算成滚动像素（deltaMode: 0 像素 / 1 行 / 2 页）。 */
export function wheelDeltaToPx(deltaY: number, deltaMode: number, viewportHeight: number): number {
  if (deltaMode === 1) return deltaY * 16;
  if (deltaMode === 2) return deltaY * Math.max(0, viewportHeight);
  return deltaY;
}
