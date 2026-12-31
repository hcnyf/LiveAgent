import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const {
  buildSubagentCanvasNodes,
  clampSubagentCanvasScale,
  collectSubagentCanvasGroups,
  collectSubagentCanvasGroupsFromBlocks,
  layoutSubagentCanvas,
  mergeSubagentCanvasGroups,
  orderedSubagentCanvasGroups,
  subagentCanvasStructureKey,
  withoutCanvasSubagentCards,
  SUBAGENT_CANVAS_METRICS,
  SUBAGENT_CANVAS_MAX_HEIGHT,
  SUBAGENT_CANVAS_MAX_SCALE,
  SUBAGENT_CANVAS_MIN_SCALE,
} = loader.loadModule("@liveagent/ui/lib/chat/subagentCanvas.ts");

function card(overrides) {
  return {
    toolCall: {
      id: overrides.id,
      name: "Agent",
      arguments: {
        subagent_card: true,
        parent_tool_call_id: overrides.parentToolCallId,
        index: overrides.index,
        total: overrides.total ?? 2,
        id: overrides.id,
        name: overrides.name ?? `agent-${overrides.index}`,
        prompt: overrides.prompt ?? "做点事",
      },
    },
    toolResult: overrides.result,
  };
}

test("layout stacks children and centres the parent on their middle", () => {
  const layout = layoutSubagentCanvas(3);
  const m = SUBAGENT_CANVAS_METRICS;

  assert.equal(layout.children.length, 3);
  assert.equal(layout.edges.length, 3);
  // 子节点等距、从 padding 开始。
  assert.equal(layout.children[0].y, m.padding);
  assert.equal(layout.children[1].y, m.padding + m.childHeight + m.gapY);
  assert.equal(layout.children[2].x, m.padding + m.parentWidth + m.gapX);
  // 父节点在子节点整体高度的中线上。
  const childrenMiddle =
    (layout.children[0].y + layout.children[2].y + layout.children[2].height) / 2;
  assert.equal(layout.parent.y + layout.parent.height / 2, childrenMiddle);
  // 画布尺寸包住所有节点。
  assert.equal(
    layout.width,
    m.padding * 2 + m.parentWidth + m.gapX + m.childWidth,
  );
  assert.ok(layout.height > layout.children[2].y);
});

test("layout handles zero and one child without negative geometry", () => {
  for (const count of [0, 1]) {
    const layout = layoutSubagentCanvas(count);
    assert.equal(layout.children.length, count);
    assert.ok(layout.width > 0);
    assert.ok(layout.height > 0);
    assert.ok(layout.parent.y >= SUBAGENT_CANVAS_METRICS.padding);
  }
});

test("scale clamps to the supported range", () => {
  assert.equal(clampSubagentCanvasScale(0.1), SUBAGENT_CANVAS_MIN_SCALE);
  assert.equal(clampSubagentCanvasScale(9), SUBAGENT_CANVAS_MAX_SCALE);
  // 浮点步进不攒尾差。
  assert.equal(clampSubagentCanvasScale(0.1 + 0.2 + 0.5), 0.8);
  assert.equal(clampSubagentCanvasScale(Number.NaN), 1);
});

test("nodes prefer the final report and fall back to streaming arguments", () => {
  const nodes = buildSubagentCanvasNodes([
    card({
      id: "b",
      parentToolCallId: "call-1",
      index: 2,
      name: "千千",
      prompt: "画精灵图",
      result: {
        details: {
          kind: "subagent_card",
          agent: {
            id: "agent-2",
            name: "千千",
            prompt: "画精灵图",
            status: "completed",
            rounds: 4,
            toolCalls: 9,
          },
        },
      },
    }),
    card({ id: "a", parentToolCallId: "call-1", index: 1, name: "Lexora", prompt: "先探路" }),
  ]);

  // 按 1 基 index 排序。
  assert.deepEqual(
    nodes.map((node) => [node.index, node.name]),
    [
      [1, "Lexora"],
      [2, "千千"],
    ],
  );
  assert.equal(nodes[0].status, "running");
  assert.equal(nodes[1].status, "completed");
  assert.equal(nodes[1].rounds, 4);
  assert.equal(nodes[1].toolCalls, 9);
  assert.equal(nodes[1].task, "画精灵图");
});

test("grouping marks only the first card of a parent call as the canvas host", () => {
  const lookup = collectSubagentCanvasGroups([
    {
      round: 1,
      blocks: [
        { kind: "tool", item: card({ id: "a", parentToolCallId: "call-1", index: 1 }) },
        { kind: "tool", item: card({ id: "b", parentToolCallId: "call-1", index: 2 }) },
        { kind: "text", text: "跑完了" },
        { kind: "tool", item: card({ id: "c", parentToolCallId: "call-2", index: 1 }) },
      ],
    },
  ]);

  assert.equal(lookup.size, 3);
  assert.equal(lookup.get("a").first, true);
  assert.equal(lookup.get("b").first, false);
  assert.equal(lookup.get("c").first, true);
  // 同一父调用的两张卡共享同一个 group 引用（画布只渲染一次）。
  assert.equal(lookup.get("a").group, lookup.get("b").group);
  assert.equal(lookup.get("a").group.nodes.length, 2);
});

test("cards without a parent id group per round segment instead of per card", () => {
  const lookup = collectSubagentCanvasGroups([
    {
      round: 7,
      blocks: [
        { kind: "tool", item: card({ id: "a", index: 1 }) },
        { kind: "tool", item: card({ id: "b", index: 2 }) },
        { kind: "text", text: "中间写了句话" },
        { kind: "tool", item: card({ id: "c", index: 1 }) },
      ],
    },
  ]);

  assert.equal(lookup.get("a").first, true);
  assert.equal(lookup.get("b").first, false);
  // 被正文打断后另起一组，避免把两次独立调用画进同一块画布。
  assert.equal(lookup.get("c").first, true);
  assert.notEqual(lookup.get("a").group, lookup.get("c").group);
});

test("structure key stays stable across streamed round rebuilds", () => {
  const round = () => ({
    round: 1,
    blocks: [
      { kind: "tool", item: card({ id: "a", parentToolCallId: "call-1", index: 1 }) },
      { kind: "tool", item: card({ id: "b", parentToolCallId: "call-1", index: 2 }) },
    ],
  });
  const first = subagentCanvasStructureKey([round()]);
  // 流式每帧都会重建数组/对象，但卡片结构没变 → 签名必须相同（否则上下文每帧换引用）。
  assert.equal(subagentCanvasStructureKey([round()]), first);

  const withResult = round();
  withResult.blocks[0].item = card({
    id: "a",
    parentToolCallId: "call-1",
    index: 1,
    result: { details: { kind: "subagent_card", agent: { id: "agent-1", status: "completed" } } },
  });
  assert.notEqual(subagentCanvasStructureKey([withResult]), first);
});

test("structure key is empty without subagent cards", () => {
  assert.equal(
    subagentCanvasStructureKey([{ round: 1, blocks: [{ kind: "text", text: "hi" }] }]),
    "",
  );
});

test("grouping also accepts already-grouped work-trace blocks", () => {
  // 桌面端转录（AssistantBubbleUnit）拿到的是 GroupedRoundBlock，不经过 UiRound，
  // 这条入口必须与 rounds 版本给出同样的分组。
  const lookup = collectSubagentCanvasGroupsFromBlocks([
    [
      { kind: "tool", key: "tool-a", item: card({ id: "a", parentToolCallId: "call-1", index: 1 }) },
      { kind: "tool", key: "tool-b", item: card({ id: "b", parentToolCallId: "call-1", index: 2 }) },
    ],
  ]);
  assert.equal(lookup.get("a").first, true);
  assert.equal(lookup.get("b").first, false);
  assert.equal(lookup.get("a").group.nodes.length, 2);
});

test("desktop transcript bubble provides the canvas lookup", () => {
  // 回归点：桌面端不走 agent-ui 的 AssistantTurnContent，如果这里忘了包 provider，
  // 子代理区会静默退回旧的父子树（1.3.77 首版就是这个症状）。
  const source = readFileSync(
    new URL("../../src/pages/chat/components/AssistantBubble.tsx", import.meta.url),
    "utf8",
  );
  assert.match(source, /SubagentCanvasLookupProvider/);
  assert.match(source, /useSubagentCanvasLookupFromBlocks/);
});

test("the canvas renders in its own stable row below the reply body and outside the work trace", () => {
  // 回归点：画布曾经挂在 work trace 里面（过程收起后入口消失）；后来又先后被放进
  // work-trace 行 / footer 行（运行中↔收尾切换时卸载重挂、随正文流式布局上下跳动）。
  // 现在桌面端是独立的 canvas 行：运行中与收尾后同一个 key，正文始终在它上方。
  const bubble = readFileSync(
    new URL("../../src/pages/chat/components/AssistantBubble.tsx", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(bubble, /<SubagentCanvas\b/);
  assert.match(bubble, /withoutCanvasSubagentCards\(/);

  const rowModel = readFileSync(
    new URL("../../src/pages/chat/transcript/rowModel.ts", import.meta.url),
    "utf8",
  );
  assert.match(rowModel, /key: `\$\{replyKey\}:subagent-canvas`/);
  assert.match(rowModel, /kind: "canvas"/);
  // 画布行必须排在 answer 区块之后、footer 之前（live 时 answer 为空，则排在过程区之后）。
  const canvasPush = rowModel.indexOf("if (canvasRow) rows.push(canvasRow)");
  assert.ok(canvasPush > 0, "live canvas row is appended after content rows");

  const renderUnit = readFileSync(
    new URL("../../src/pages/chat/transcript/AssistantRenderUnit.tsx", import.meta.url),
    "utf8",
  );
  assert.match(renderUnit, /row\.unit\.kind === "canvas"/);
  assert.match(renderUnit, /useSubagentCanvasLookupFromRounds\(props\.unit\.rounds\)/);

  const round = readFileSync(
    new URL(
      "../../../agent-ui/src/components/chat/assistant-bubble/RoundContent.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  const answer = round.indexOf("layout.answer.map");
  const sharedCanvas = round.search(/<SubagentCanvas\s+key=/);
  assert.ok(answer > 0 && sharedCanvas > answer, "shared canvas must render after the answer");
});

test("ordered groups dedupe by parent call and keep first-seen order", () => {
  const lookup = collectSubagentCanvasGroups([
    {
      round: 1,
      blocks: [
        { kind: "tool", item: card({ id: "a", parentToolCallId: "call-1", index: 1 }) },
        { kind: "tool", item: card({ id: "b", parentToolCallId: "call-1", index: 2 }) },
        { kind: "tool", item: card({ id: "c", parentToolCallId: "call-2", index: 1 }) },
      ],
    },
  ]);
  const groups = orderedSubagentCanvasGroups(lookup);
  assert.deepEqual(
    groups.map((group) => group.parentToolCallId),
    ["call-1", "call-2"],
  );
  assert.deepEqual(orderedSubagentCanvasGroups(null), []);
});

test("canvas dedupes duplicate cards of the same parent and index and keeps merged-away ids in lookup", () => {
  const lookup = collectSubagentCanvasGroupsFromBlocks([
    [
      { kind: "tool", item: card({ id: ":agent:1", parentToolCallId: "call-1", index: 1 }) },
      {
        kind: "tool",
        item: card({
          id: "call-1:agent:1",
          parentToolCallId: "call-1",
          index: 1,
          result: { details: { kind: "subagent_card", agent: { id: "a1", status: "completed" } } },
        }),
      },
    ],
  ]);
  const groups = orderedSubagentCanvasGroups(lookup);
  assert.equal(groups.length, 1);
  assert.equal(groups[0].nodes.length, 1, "same batch index must not produce two nodes");
  assert.equal(groups[0].nodes[0].status, "completed", "entry with toolResult wins");
  // 被合并掉的 id 也在 lookup 中：上层据此把 work trace 里的重复父子树卡一并过滤掉
  assert.ok(lookup.has(":agent:1"));
  assert.ok(lookup.has("call-1:agent:1"));
});

test("merging multiple batches yields one canvas with sequential labels and original detail keys", () => {
  const lookup = collectSubagentCanvasGroups([
    {
      round: 1,
      blocks: [
        { kind: "tool", item: card({ id: "b1", parentToolCallId: "call-1", index: 1, name: "前端" }) },
        { kind: "tool", item: card({ id: "b2", parentToolCallId: "call-2", index: 1, name: "后端" }) },
      ],
    },
  ]);
  const merged = mergeSubagentCanvasGroups(orderedSubagentCanvasGroups(lookup));
  assert.ok(merged);
  assert.deepEqual(merged.parentToolCallIds, ["call-1", "call-2"]);
  assert.equal(merged.nodes.length, 2);
  assert.deepEqual(merged.nodes.map((node) => node.labelIndex), [1, 2]);
  // 查详情仍用原 parentToolCallId + index（不能因为合并成画布而指错批次）
  assert.deepEqual(
    merged.nodes.map((node) => [node.parentToolCallId, node.index]),
    [["call-1", 1], ["call-2", 1]],
  );
  assert.equal(new Set(merged.nodes.map((node) => node.key)).size, 2, "node keys stay unique");
  assert.equal(mergeSubagentCanvasGroups([]), null);
});

test("withoutCanvasSubagentCards hides taken-over cards only when the canvas is available", () => {
  const itemA = card({ id: "a", parentToolCallId: "call-1", index: 1 });
  const itemOther = {
    toolCall: { id: "bash-1", name: "Bash", arguments: {} },
  };
  const entries = [
    { key: "e1", block: { kind: "tool", item: itemA } },
    { key: "e2", block: { kind: "tool", item: itemOther } },
  ];
  const lookup = collectSubagentCanvasGroups([
    { round: 1, blocks: [{ kind: "tool", item: itemA }] },
  ]);
  // 画布可交互（有 lookup）→ 已接管的卡被过滤，普通工具保留
  assert.deepEqual(withoutCanvasSubagentCards(entries, lookup).map((entry) => entry.key), ["e2"]);
  // 画布不可用（lookup 为 null，如无 openDetail 宿主）→ 保留原卡片，不丢查看入口
  assert.deepEqual(withoutCanvasSubagentCards(entries, null).map((entry) => entry.key), ["e1", "e2"]);
});

test("subagent canvas can collapse into one compact bar while keeping stop and count visible", () => {
  const source = readFileSync(
    new URL(
      "../../../agent-ui/src/components/chat/assistant-bubble/SubagentCanvas.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(source, /data-subagent-canvas-toggle/);
  assert.match(source, /collapsed \? null : \(/);
  assert.match(source, /aria-expanded=\{!collapsed\}/);
  // 折叠态仍保留「停止后台」按钮与数量计数（不会收起后无法停止后台任务）。
  const toggleIndex = source.indexOf("data-subagent-canvas-toggle");
  const stopIndex = source.indexOf("chat.tool.subagentBackgroundStop");
  const countIndex = source.indexOf("chat.tool.subagentGroupCount");
  assert.ok(countIndex > 0 && countIndex < toggleIndex, "count stays in header");
  assert.ok(stopIndex > 0 && stopIndex < toggleIndex, "stop button stays in header");
  // 重新展开后 Ctrl/Cmd+滚轮缩放监听仍然重新绑定。
  assert.match(source, /\}, \[collapsed\]\);/);
});

test("canvas max height caps the scroll area to two child rows plus padding", () => {
  // 上限沿用原公式（childHeight * N + 内边距），N 从 3 降到 2，不写死像素。
  assert.equal(SUBAGENT_CANVAS_MAX_HEIGHT, SUBAGENT_CANVAS_METRICS.childHeight * 2 + 60);
  const source = readFileSync(
    new URL(
      "../../../agent-ui/src/components/chat/assistant-bubble/SubagentCanvas.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(source, /style=\{\{ maxHeight: SUBAGENT_CANVAS_MAX_HEIGHT \}\}/);
  assert.doesNotMatch(source, /childHeight \* 3 \+ 40/);
});
