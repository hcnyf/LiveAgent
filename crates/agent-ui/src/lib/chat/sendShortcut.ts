/** 发送键为本机输入偏好，仅在消息编辑器中读取，不注册系统快捷键。 */
export type SendShortcut = "enter" | "ctrlEnter";
export const SEND_SHORTCUT_STORAGE_KEY = "liveagent.sendShortcut.v1";

export function readSendShortcut(): SendShortcut {
  try {
    return window.localStorage.getItem(SEND_SHORTCUT_STORAGE_KEY) === "ctrlEnter"
      ? "ctrlEnter"
      : "enter";
  } catch {
    return "enter";
  }
}

export function writeSendShortcut(shortcut: SendShortcut): void {
  window.localStorage.setItem(SEND_SHORTCUT_STORAGE_KEY, shortcut);
}

export function shouldSendOnEnter(
  event: { shiftKey: boolean; ctrlKey: boolean; metaKey: boolean; altKey: boolean },
  shortcut: SendShortcut,
): boolean {
  // Shift / Alt+Enter 一直是换行。
  if (event.shiftKey || event.altKey) return false;
  // Ctrl / Cmd+Enter 也是换行——除非用户把发送键改成了 Ctrl+Enter。
  // （旧实现里 "enter" 模式把 Ctrl+Enter 当发送，和「只按回车发送」的直觉冲突。）
  if (event.ctrlKey || event.metaKey) return shortcut === "ctrlEnter";
  return shortcut === "enter";
}
