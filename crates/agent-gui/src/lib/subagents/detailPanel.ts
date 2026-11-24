/**
 * 子代理详情面板的会话内状态：右侧 dock 上每个子代理一个 tab。
 *
 * 为什么不落设置：子代理运行是会话内的一次性产物，跨会话/跨重启保留一个空洞的 tab
 * 没有意义。这里只活在当前窗口进程里，切走会话后自然清空（由宿主在切换时 reset）。
 */

export type SubagentDetailTab = {
  /** 稳定 id：同一父调用 + 同一 agent 序号 = 同一个 tab。 */
  id: string;
  agentId: string;
  parentToolCallId: string;
  /** 0 基，与运行态对齐（`#1` 是 index + 1）。 */
  agentIndex: number;
  /** 1 基展示序号。 */
  index: number;
  name: string;
  prompt: string;
};

export type SubagentDetailState = {
  tabs: readonly SubagentDetailTab[];
  activeId: string | null;
};

let tabs: SubagentDetailTab[] = [];
let activeId: string | null = null;
let snapshot: SubagentDetailState = { tabs, activeId };
const listeners = new Set<() => void>();

function rebuild() {
  snapshot = { tabs, activeId };
  for (const listener of listeners) listener();
}

export function subscribeSubagentDetailTabs(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** 快照对象必须引用稳定，否则 useSyncExternalStore 会无限重渲染。 */
export function getSubagentDetailTabsSnapshot(): SubagentDetailState {
  return snapshot;
}

export function tabIdFor(parentToolCallId: string, agentIndex: number) {
  return `subagent:${parentToolCallId.trim()}#${agentIndex}`;
}

/** 点节点 → 开 tab（已存在则聚焦），并让它成为 dock 的当前 tab。 */
export function openSubagentDetailTab(target: {
  agentId: string;
  parentToolCallId: string;
  agentIndex: number;
  index: number;
  name: string;
  prompt: string;
}) {
  const id = tabIdFor(target.parentToolCallId, target.agentIndex);
  const existing = tabs.find((tab) => tab.id === id);
  // 重复点同一个节点：不改任何东西，避免无谓的快照重建（dock 整块重渲染）。
  if (
    existing &&
    activeId === id &&
    existing.name === target.name &&
    existing.prompt === target.prompt
  ) {
    return;
  }
  if (existing) {
    // 名字/任务可能在补全后才稳定，已存在的 tab 只更新展示字段，不动顺序。
    if (existing.name !== target.name || existing.prompt !== target.prompt) {
      tabs = tabs.map((tab) =>
        tab.id === id ? { ...tab, name: target.name, prompt: target.prompt } : tab,
      );
    }
  } else {
    tabs = [...tabs, { ...target, id }];
  }
  activeId = id;
  rebuild();
}

export function activateSubagentDetailTab(id: string) {
  if (!tabs.some((tab) => tab.id === id) || activeId === id) return;
  activeId = id;
  rebuild();
}

/** 用户切到别的 dock tab：只取消选中，tab 仍留在条上，点回来即恢复。 */
export function clearSubagentDetailActive() {
  if (activeId === null) return;
  activeId = null;
  rebuild();
}

export function closeSubagentDetailTab(id: string) {
  const index = tabs.findIndex((tab) => tab.id === id);
  if (index === -1) return;
  tabs = tabs.filter((tab) => tab.id !== id);
  if (activeId === id) {
    // 关掉当前 tab：优先落到右邻居，其次左邻居。
    activeId = tabs[index]?.id ?? tabs[index - 1]?.id ?? null;
  }
  rebuild();
}

/** 关闭 dock 或切会话时清空，避免把上一个会话的子代理带过来。 */
export function resetSubagentDetailTabs() {
  if (tabs.length === 0 && activeId === null) return;
  tabs = [];
  activeId = null;
  rebuild();
}

/** 当前是否有子代理 tab 处于激活态（dock 据此覆盖当前 tab 内容）。 */
export function getActiveSubagentDetailId(): string | null {
  return activeId;
}
