import type { ToolTraceItem, UiRound } from "@liveagent/ui/lib/chat/uiMessages";
import type { SubagentCardDetails } from "@liveagent/ui/lib/subagents/protocol";

/**
 * 子代理画布的纯数据 / 布局层。
 *
 * 图 1 的形态：父节点（主会话）在左，子代理节点在右、上下等距排开，用折线连接。
 * 这里只算坐标（可单测），缩放/交互在组件里，不碰 DOM。
 *
 * 视觉常量与组件里的尺寸必须一致：节点用绝对定位摆到这里给出的 rect 上。
 */
export const SUBAGENT_CANVAS_METRICS = {
  padding: 16,
  parentWidth: 208,
  parentHeight: 88,
  childWidth: 368,
  childHeight: 104,
  gapX: 64,
  gapY: 12,
} as const;

/**
 * 画布滚动区默认最大高度：沿用原「子节点高度 × 个数 + 内边距」的算法，
 * 子节点个数由 3 降到 2，避免多子代理时卡片在底部占掉过多会话空间。
 */
export const SUBAGENT_CANVAS_MAX_HEIGHT = SUBAGENT_CANVAS_METRICS.childHeight * 2 + 40;

export const SUBAGENT_CANVAS_MIN_SCALE = 0.6;
export const SUBAGENT_CANVAS_MAX_SCALE = 1.4;
export const SUBAGENT_CANVAS_SCALE_STEP = 0.1;

export type SubagentCanvasStatus = "dispatched" | "running" | "completed" | "failed" | "cancelled";

/** 画布上的一枚子代理节点（与 `toolCall.arguments` / 终态报告对齐后的展示态）。 */
export type SubagentCanvasNode = {
  /** 渲染 key：优先工具调用 id。 */
  key: string;
  /** 1 基序号（批次内序号，查详情用它，不用 labelIndex 替代）。 */
  index: number;
  /** 合并画布上的连续展示序号（只影响 `#n` 显示，缺省显示 index）。 */
  labelIndex?: number;
  total: number;
  name: string;
  task: string;
  agentId: string;
  parentToolCallId: string;
  status: SubagentCanvasStatus;
  rounds: number;
  toolCalls: number;
};

export type SubagentCanvasGroup = {
  /** 同一次 Agent 调用 fan-out 出来的全部卡片（合并画布时为首个批次 id）。 */
  parentToolCallId: string;
  /** 本画布覆盖的全部批次父调用 id（单批次与 parentToolCallId 相同）。 */
  parentToolCallIds?: readonly string[];
  items: ToolTraceItem[];
  nodes: SubagentCanvasNode[];
};

export type SubagentCanvasLookupEntry = {
  group: SubagentCanvasGroup;
  /** 组内第一张卡片负责渲染整块画布，其余渲染 null。 */
  first: boolean;
};

export type SubagentCanvasRect = {
  x: number;
  y: number;
  width: number;
  height: number;
};

export type SubagentCanvasLayout = {
  width: number;
  height: number;
  parent: SubagentCanvasRect;
  children: SubagentCanvasRect[];
  edges: string[];
};

/**
 * 画布只关心「工具块」这一种形态，但两端的块类型不同：
 * - 会话轮：`UiRoundContentBlock`
 * - 桌面转录：`GroupedRoundBlock`
 * 两种块的 `item` 类型不一样（hostedSearch 也带 item），所以这里只收 `kind`，
 * 取工具项统一走 [`toolItemOf`]。
 */
export type SubagentCanvasBlock = { kind: string };
export type SubagentCanvasBlockList = readonly SubagentCanvasBlock[];

/** 从任意块里取工具项；不是工具块就返回 undefined。 */
function toolItemOf(block: SubagentCanvasBlock): ToolTraceItem | undefined {
  if (block.kind !== "tool") return undefined;
  const item = (block as { item?: ToolTraceItem }).item;
  return item && typeof item === "object" ? item : undefined;
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function positiveInteger(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) && value > 0
    ? Math.floor(value)
    : fallback;
}

function normalizeStatus(value: unknown, hasResult: boolean): SubagentCanvasStatus {
  switch (value) {
    case "completed":
    case "complete":
    case "succeeded":
      return "completed";
    case "failed":
    case "error":
      return "failed";
    case "cancelled":
    case "canceled":
    case "aborted":
      return "cancelled";
    case "dispatched":
      // 后台派发的历史快照：已派出、结果未知。不能退化成 completed（会撒谎），
      // 也不该显示成 running（永远转圈）。
      return "dispatched";
    default:
      return hasResult ? "completed" : "running";
  }
}

/** 工具调用 + 终态报告 → 画布节点。缺字段一律走兜底，不抛错。 */
export function buildSubagentCanvasNodes(items: readonly ToolTraceItem[]): SubagentCanvasNode[] {
  const nodes = items.map((item, position) => {
    const args = item.toolCall.arguments ?? {};
    const details = item.toolResult?.details as Partial<SubagentCardDetails> | undefined;
    const agent = details?.kind === "subagent_card" ? details.agent : undefined;
    const name = text(agent?.name) || text(args.name) || text(args.id);
    const task = text(agent?.prompt) || text(args.prompt);
    return {
      key: item.toolCall.id || `subagent-${position}`,
      index: positiveInteger(args.index, position + 1),
      total: positiveInteger(args.total, items.length),
      name,
      task,
      agentId: text(agent?.id) || text(args.id),
      parentToolCallId: text(args.parent_tool_call_id),
      status: normalizeStatus(agent?.status, Boolean(item.toolResult)),
      rounds: positiveInteger(agent?.rounds, 0),
      toolCalls: positiveInteger(agent?.toolCalls, 0),
      position,
    };
  });

  return nodes
    .sort((a, b) => (a.index === b.index ? a.position - b.position : a.index - b.index))
    .map(({ position: _position, ...node }) => node);
}

/**
 * 父节点在子节点整体高度的中线；子节点从顶部等距排开。
 *
 * 没有任何子节点时仍给出一个可渲染的画布（父节点 + 空高度），调用方决定是否显示。
 */
export function layoutSubagentCanvas(count: number): SubagentCanvasLayout {
  const m = SUBAGENT_CANVAS_METRICS;
  const childCount = Math.max(count, 0);
  const childrenHeight =
    childCount === 0 ? 0 : childCount * m.childHeight + (childCount - 1) * m.gapY;
  const contentHeight = Math.max(childrenHeight, m.parentHeight);
  const width = m.padding * 2 + m.parentWidth + m.gapX + m.childWidth;
  const height = m.padding * 2 + contentHeight;

  const parentX = m.padding;
  const parentY = m.padding + (contentHeight - m.parentHeight) / 2;
  const parent: SubagentCanvasRect = {
    x: parentX,
    y: parentY,
    width: m.parentWidth,
    height: m.parentHeight,
  };

  const childX = m.padding + m.parentWidth + m.gapX;
  const children: SubagentCanvasRect[] = Array.from({ length: childCount }, (_, index) => ({
    x: childX,
    y: m.padding + index * (m.childHeight + m.gapY),
    width: m.childWidth,
    height: m.childHeight,
  }));

  const midX = parentX + m.parentWidth + m.gapX / 2;
  const parentCenterY = parent.y + parent.height / 2;
  const edges = children.map((rect) => {
    const centerY = rect.y + rect.height / 2;
    return [
      `M ${parentX + m.parentWidth} ${parentCenterY}`,
      `L ${midX} ${parentCenterY}`,
      `L ${midX} ${centerY}`,
      `L ${rect.x} ${centerY}`,
    ].join(" ");
  });

  return { width, height, parent, children, edges };
}

export function clampSubagentCanvasScale(scale: number): number {
  if (!Number.isFinite(scale)) return 1;
  const clamped = Math.min(SUBAGENT_CANVAS_MAX_SCALE, Math.max(SUBAGENT_CANVAS_MIN_SCALE, scale));
  // 浮点步进会攒出 0.7000000000000001 这类值，统一收敛到两位小数。
  return Math.round(clamped * 100) / 100;
}

/**
 * 子代理卡片的「结构签名」：只要卡片集合、序号、名字、任务长度与是否已有结果没变，
 * 签名就不变。
 *
 * 用途：流式输出时每一帧都会产出新的数组，如果直接拿它当 memo 依赖，分组 Map 每帧都
 * 换引用 → 上下文一变，整轮被 memo 住的工具行全部重渲染。用这个签名当依赖，画布回调
 * 只会在子代理卡片真的变化时才重建。
 */
export function subagentCanvasStructureKeyFromBlocks(
  blockLists: readonly SubagentCanvasBlockList[],
): string {
  const parts: string[] = [];
  for (const blockList of blockLists) {
    for (const block of blockList) {
      const item = toolItemOf(block);
      if (!item) continue;
      const args = item.toolCall.arguments;
      if (!args || args.subagent_card !== true) continue;
      const prompt = typeof args.prompt === "string" ? args.prompt.length : 0;
      parts.push(
        [
          item.toolCall.id,
          String(args.index ?? ""),
          String(args.total ?? ""),
          String(args.name ?? ""),
          String(args.id ?? ""),
          String(args.parent_tool_call_id ?? ""),
          String(prompt),
          item.toolResult ? "1" : "0",
        ].join("|"),
      );
    }
  }
  return parts.join("\n");
}

export function subagentCanvasStructureKey(rounds: readonly UiRound[]): string {
  return subagentCanvasStructureKeyFromBlocks(rounds.map((round) => round.blocks));
}

/**
 * 把子代理卡片按父调用聚合。
 *
 * 同一 `parent_tool_call_id` 的卡片必须渲染成**一块**画布：只让组内第一张卡片出画布，
 * 其余卡片渲染 null，否则并行 fan-out 会刷出 N 个父节点。
 * 缺 `parent_tool_call_id` 时按同一段内连续出现兜底成组。
 *
 * 入参是「若干段块」：会话里是每轮一组，桌面端转录里是每个 work trace 一组。
 */
export function collectSubagentCanvasGroupsFromBlocks(
  blockLists: readonly SubagentCanvasBlockList[],
): Map<string, SubagentCanvasLookupEntry> {
  const lookup = new Map<string, SubagentCanvasLookupEntry>();
  const groups = new Map<string, ToolTraceItem[]>();
  const idsByGroup = new Map<string, string[]>();
  const order: string[] = [];
  // 无 parent id 时用「段号 + 段内序号」兜底；被别的块打断就另起一组。
  let syntheticSeq = 0;

  blockLists.forEach((blockList, listIndex) => {
    let syntheticKey: string | null = null;
    for (const block of blockList) {
      const item = toolItemOf(block);
      if (!item || !isSubagentCard(item)) {
        syntheticKey = null;
        continue;
      }
      const explicit = text(item.toolCall.arguments?.parent_tool_call_id);
      const key: string = explicit || (syntheticKey ?? `canvas-${listIndex}-${syntheticSeq++}`);
      if (!explicit) syntheticKey = key;
      const allIds = idsByGroup.get(key) ?? [];
      if (item.toolCall.id && !allIds.includes(item.toolCall.id)) allIds.push(item.toolCall.id);
      idsByGroup.set(key, allIds);
      const existing = groups.get(key);
      if (existing) {
        // 组内去重：同一 toolCall.id 或同一批次内序号 index 只保留一张卡（历史快照
        // 卡与实时结果卡并存时不能变成画布上两个一模一样的节点）。优先保留带结果的版本。
        const itemId = item.toolCall.id;
        const itemIndex = positiveInteger(item.toolCall.arguments?.index, -1);
        const dupIdx = existing.findIndex((candidate) => {
          if (itemId && candidate.toolCall.id === itemId) return true;
          if (!explicit || itemIndex <= 0) return false;
          return positiveInteger(candidate.toolCall.arguments?.index, -2) === itemIndex;
        });
        if (dupIdx >= 0) {
          if (!existing[dupIdx]?.toolResult && item.toolResult) existing[dupIdx] = item;
        } else {
          existing.push(item);
        }
      } else {
        groups.set(key, [item]);
        order.push(key);
      }
    }
  });

  for (const key of order) {
    const items = groups.get(key);
    if (!items || items.length === 0) continue;
    const group: SubagentCanvasGroup = {
      parentToolCallId: key,
      parentToolCallIds: [key],
      items,
      nodes: buildSubagentCanvasNodes(items),
    };
    // lookup 覆盖所有进入过本组的卡片 id（含被去重合并掉的重复卡 id），这样上层
    // 过滤 work trace 里的父子树卡时不会漏掉任何一张已归画布接管的卡片。
    const firstId = items[0]?.toolCall.id;
    for (const toolCallId of idsByGroup.get(key) ?? []) {
      lookup.set(toolCallId, { group, first: Boolean(firstId) && toolCallId === firstId });
    }
  }

  return lookup;
}

export function collectSubagentCanvasGroups(
  rounds: readonly UiRound[],
): Map<string, SubagentCanvasLookupEntry> {
  return collectSubagentCanvasGroupsFromBlocks(rounds.map((round) => round.blocks));
}

/** 查表 → 有序去重的画布组列表（每个父调用一块画布，按首次出现排序）。 */
export function orderedSubagentCanvasGroups(
  lookup: ReadonlyMap<string, SubagentCanvasLookupEntry> | null,
): SubagentCanvasGroup[] {
  if (!lookup) return [];
  const seen = new Set<string>();
  const groups: SubagentCanvasGroup[] = [];
  for (const entry of lookup.values()) {
    const key = entry.group.parentToolCallId;
    if (seen.has(key)) continue;
    seen.add(key);
    groups.push(entry.group);
  }
  return groups;
}

/**
 * 同一回复里的多个批次（多次 Agent 调用）合并成**一块**画布：左侧仍是一个主会话
 * 父节点，右侧全部子代理节点按批次先后顺序上下排开。节点保留各自的 `parentToolCallId`
 * 与批次内 `index`（查详情/开 tab 精确对回原 run），仅展示序号 `labelIndex` 连续编号。
 * 这样避免 N 个批次在回复里叠出 N 块画布墙。
 */
export function mergeSubagentCanvasGroups(
  groups: readonly SubagentCanvasGroup[],
): SubagentCanvasGroup | null {
  if (groups.length === 0) return null;
  if (groups.length === 1) return groups[0] ?? null;
  const nodes: SubagentCanvasNode[] = [];
  const items: ToolTraceItem[] = [];
  for (const group of groups) {
    for (const item of group.items) items.push(item);
    for (const node of group.nodes) {
      nodes.push({
        ...node,
        key: `${node.parentToolCallId || group.parentToolCallId}:${node.key}`,
        labelIndex: nodes.length + 1,
      });
    }
  }
  return {
    parentToolCallId: groups[0]?.parentToolCallId ?? "",
    parentToolCallIds: groups.map((group) => group.parentToolCallId),
    items,
    nodes,
  };
}

/**
 * work trace 里的子代理卡过滤：凡已被画布接管（lookup 中有映射，即画布可交互开详情）
 * 的卡片块都不再单独渲染父子树卡，避免「卡片 + 画布」同时出现两张相同卡片。
 * 画布不可用（如无 openDetail 宿主）时原样保留卡片。
 */
export function withoutCanvasSubagentCards<T extends { block: { kind: string } }>(
  entries: readonly T[],
  lookup: ReadonlyMap<string, SubagentCanvasLookupEntry> | null,
): T[] {
  if (!lookup || entries.length === 0) return entries.slice();
  const filtered = entries.filter((entry) => {
    const item = toolItemOf(entry.block);
    if (!item || !isSubagentCard(item)) return true;
    const id = item.toolCall.id;
    return !id || !lookup.has(id);
  });
  return filtered;
}

function isSubagentCard(item: ToolTraceItem): boolean {
  return item.toolCall.name === "Agent" && item.toolCall.arguments?.subagent_card === true;
}
