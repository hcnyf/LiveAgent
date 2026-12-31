// Pure helpers for forwarding wheel gestures from the docked subagent-canvas
// band to the transcript viewport. The dock sits outside the scroll viewport,
// so native wheel events never reach the transcript scroller; ChatTranscript's
// dock listener uses these helpers to decide when to forward.

/**
 * 嵌套滚动区域在当前滚轮方向还能继续滚动时返回 true（让卡片内部先自行滚动）。
 * 只认纵向滚动；滚到边界后由调用方决定是否转发，卡片内一律不转发正文。
 */
export function nestedScrollerCanConsumeWheel(
  overflowY: string,
  scrollTop: number,
  clientHeight: number,
  scrollHeight: number,
  deltaY: number,
): boolean {
  if (overflowY !== "auto" && overflowY !== "scroll" && overflowY !== "overlay") return false;
  if (scrollHeight - clientHeight <= 1) return false;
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
