// crates/agent-gui/test/chat/subagent-canvas-dock.test.mjs
// 最新回复的子代理画布从正文滚动流里抽出，停靠在正文视口下方（输入区上方）：
// 正文视口随停靠区缩短，消息滚动/流式增长不再把卡片往上顶再回落。
import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const { createTranscriptRowModel } = loader.loadModule("src/pages/chat/transcript/rowModel.ts");

const idleLive = {
  isSending: false,
  draftAssistantText: "",
  toolStatus: null,
  liveRounds: [],
  retryAttempts: [],
  isSettled: false,
};

function userItem(key, text = "prompt") {
  return {
    kind: "user",
    key,
    segmentIndex: 0,
    text,
    attachments: [],
    timestamp: 1,
    isFromCompactedSegment: false,
  };
}

function assistantItem(key, rounds) {
  return {
    kind: "assistant",
    key,
    segmentIndex: 0,
    rounds,
    timestamp: 2,
    isFromCompactedSegment: false,
  };
}

function textBlock(id, text) {
  return { kind: "text", id, text };
}

/** 子代理派发卡片（Agent 工具的 subagent_card 结果块）。 */
function subagentCardBlock(id, parentToolCallId, index) {
  return {
    kind: "tool",
    item: {
      toolCall: {
        type: "toolCall",
        id,
        name: "Agent",
        arguments: {
          subagent_card: true,
          parent_tool_call_id: parentToolCallId,
          index,
          total: 1,
          id: "agent-1",
          name: "HAC",
          prompt: "查一下",
        },
      },
      toolResult: {
        role: "toolResult",
        toolCallId: id,
        isError: false,
        content: [],
      },
    },
  };
}

function replyRound(blocks) {
  return { round: 1, key: "r1", blocks, runningToolCallIds: [], thinkingOpen: false };
}

function allUnitRows(snapshot) {
  return snapshot.rows.flatMap((row) => {
    if (row.kind === "assistant-activity") return row.units;
    if (row.kind === "assistant-unit") return [row];
    return [];
  });
}

test("the last history reply's canvas is lifted out of the rows and docked", () => {
  const model = createTranscriptRowModel();
  const history = [
    userItem("u1"),
    assistantItem("a1", [
      replyRound([subagentCardBlock("card-1", "call-1", 1), textBlock("t1", "查完了")]),
    ]),
  ];

  const snapshot = model.build(history, idleLive);

  assert.ok(snapshot.canvasDock, "last reply's canvas must be docked");
  assert.equal(snapshot.canvasDock.replyKey, "a1");
  assert.equal(snapshot.canvasDock.unit.kind, "canvas");
  // 正文行里不再保留画布行；正文视口因此不会把画布当成滚动内容。
  assert.ok(
    allUnitRows(snapshot).every((row) => row.unit.kind !== "canvas"),
    "docked canvas must not remain in the scroll-flow rows",
  );
  // 画布行原本承担回复与下一条消息之间的 24px 间距，抽出后由前一行接手。
  assert.equal(snapshot.rows.at(-1).gapAfter, 24);
});

test("an earlier reply keeps its canvas inline when a newer reply has no cards", () => {
  const model = createTranscriptRowModel();
  const history = [
    userItem("u1"),
    assistantItem("a1", [replyRound([subagentCardBlock("card-1", "call-1", 1)])]),
    userItem("u2"),
    assistantItem("a2", [replyRound([textBlock("t2", "普通回答")])]),
  ];

  const snapshot = model.build(history, idleLive);

  assert.equal(snapshot.canvasDock, null);
  assert.ok(
    allUnitRows(snapshot).some(
      (row) => row.unit.kind === "canvas" && row.key.startsWith("a1:subagent-canvas"),
    ),
    "older reply's canvas must stay inline as history",
  );
});

test("a live turn docks its canvas and keeps the same docked reply while streaming", () => {
  const model = createTranscriptRowModel();
  const card = subagentCardBlock("card-1", "call-1", 1);

  const live = model.build([userItem("u1")], {
    ...idleLive,
    isSending: true,
    liveRounds: [replyRound([card])],
  });

  assert.ok(live.canvasDock, "live turn canvas must be docked");
  assert.match(live.canvasDock.replyKey, /^live-turn-/);
  const activity = live.rows.at(-1);
  assert.equal(activity.kind, "assistant-activity");
  assert.ok(activity.units.every((unit) => unit.unit.kind !== "canvas"));
  // 流式正文增长只改变正文行，停靠画布仍是同一个回复。
  const grown = model.build([userItem("u1")], {
    ...idleLive,
    isSending: true,
    liveRounds: [
      replyRound([card, textBlock("t1", "第一段输出"), textBlock("t2", "第二段输出")]),
    ],
  });
  assert.equal(grown.canvasDock.replyKey, live.canvasDock.replyKey);
  assert.ok(grown.rows.at(-1).units.every((unit) => unit.unit.kind !== "canvas"));
});

test("the docked canvas survives settlement into the persisted twin", () => {
  const model = createTranscriptRowModel();
  const card = subagentCardBlock("card-1", "call-1", 1);
  const blocks = [card, textBlock("t1", "查完了")];

  const live = model.build([userItem("u1")], {
    ...idleLive,
    isSending: true,
    liveRounds: [replyRound(blocks)],
  });
  assert.ok(live.canvasDock);

  const settled = model.build([userItem("u1"), assistantItem("a1", [replyRound(blocks)])], idleLive);

  assert.equal(settled.liveStartIndex, -1);
  assert.ok(settled.canvasDock, "canvas stays docked after the turn settles");
  assert.equal(settled.canvasDock.replyKey, live.canvasDock.replyKey);
  assert.ok(
    allUnitRows(settled).every((row) => row.unit.kind !== "canvas"),
    "settled activity row must not keep the canvas inline",
  );
});

test("ChatTranscript reserves a separate dock band outside the scroll viewport", () => {
  const transcript = fs.readFileSync(
    new URL("../../src/pages/chat/transcript/ChatTranscript.tsx", import.meta.url),
    "utf8",
  );
  const list = fs.readFileSync(
    new URL("../../src/pages/chat/transcript/TranscriptList.tsx", import.meta.url),
    "utf8",
  );
  const renderUnit = fs.readFileSync(
    new URL("../../src/pages/chat/transcript/AssistantRenderUnit.tsx", import.meta.url),
    "utf8",
  );

  // 根容器改为纵向 flex：滚动视口 flex-1 + 画布停靠区 + 输入区让位，停靠区出现时
  // 正文视口整体缩短（“输出整体框往上偏移”）。
  assert.match(transcript, /className="@container relative flex min-h-0 flex-1 flex-col"/);
  assert.match(transcript, /className="chat-transcript-scrollbar mx-1\.5 min-h-0 flex-1 overflow-y-auto/);
  assert.match(transcript, /ref=\{setCanvasDockEl\}[^>]*className="mx-1\.5 shrink-0 empty:hidden"/);
  assert.match(transcript, /\{hasCanvasDock \? \(\s*<div aria-hidden="true" className="shrink-0" style=\{\{ height: composerSpacerPx \}\} \/>/);
  assert.match(transcript, /const transcriptBottomReservePx = shouldReserveTranscriptBottomSpace\s*\?\s*hasCanvasDock\s*\?\s*16\s*:/);
  assert.match(transcript, /canvasDockTarget=\{canvasDockEl\}/);

  // 画布通过 portal 渲染进停靠区，输出区不再因消息增长推动它。
  assert.match(list, /createPortal\(/);
  assert.match(list, /<DockedSubagentCanvas key=\{canvasDock\.replyKey\} unit=\{canvasDock\.unit\} \/>/);
  assert.match(list, /canvasDock && canvasDockTarget/);

  // 停靠画布与内联画布共用同一套 lookup / 合并逻辑，只是渲染位置不同。
  assert.match(renderUnit, /data-subagent-canvas-dock=""/);
  assert.match(renderUnit, /export const DockedSubagentCanvas/);
  assert.match(renderUnit, /useSubagentCanvasLookupFromRounds\(props\.unit\.rounds\)/);
  assert.match(renderUnit, /mergeSubagentCanvasGroups\(orderedSubagentCanvasGroups\(subagentCanvasLookup\)\)/);
});
