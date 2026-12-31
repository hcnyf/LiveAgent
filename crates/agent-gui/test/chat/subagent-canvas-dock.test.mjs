// crates/agent-gui/test/chat/subagent-canvas-dock.test.mjs
// 会话级子代理画布：所有回复的子代理卡片从正文滚动流抽出，汇总进底部同一张
// 停靠卡片（一个主节点连接全部子代理）；正文视口随停靠区缩短，不被消息顶动。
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

  assert.ok(snapshot.canvasDock, "canvas must be docked");
  assert.equal(snapshot.canvasDock.entries.length, 1);
  assert.equal(snapshot.canvasDock.entries[0].replyKey, "a1");
  assert.equal(snapshot.canvasDock.entries[0].unit.kind, "canvas");
  // 正文行里不再保留画布行；正文视口因此不会把画布当成滚动内容。
  assert.ok(
    allUnitRows(snapshot).every((row) => row.unit.kind !== "canvas"),
    "docked canvas must not remain in the scroll-flow rows",
  );
  // 画布行原本承担回复与下一条消息之间的 24px 间距，抽出后由前一行接手。
  assert.equal(snapshot.rows.at(-1).gapAfter, 24);
});

test("canvases from every reply join the same dock instead of separate inline cards", () => {
  const model = createTranscriptRowModel();
  // 用户连续多轮分别派发任务：每条回复各带一个子代理卡片。
  const history = [
    userItem("u1"),
    assistantItem("a1", [replyRound([subagentCardBlock("card-1", "call-1", 1)])]),
    userItem("u2"),
    assistantItem("a2", [replyRound([textBlock("t2", "普通回答")])]),
    userItem("u3"),
    assistantItem("a3", [replyRound([subagentCardBlock("card-2", "call-2", 1)])]),
    userItem("u4"),
    assistantItem("a4", [replyRound([subagentCardBlock("card-3", "call-3", 1)])]),
  ];

  const snapshot = model.build(history, idleLive);

  // 三次派发全部汇总到同一张停靠卡片，按时间顺序保留各自回复来源。
  assert.ok(snapshot.canvasDock, "dispatches from all replies must share one canvas");
  assert.deepEqual(
    snapshot.canvasDock.entries.map((entry) => entry.replyKey),
    ["a1", "a3", "a4"],
  );
  assert.ok(
    allUnitRows(snapshot).every((row) => row.unit.kind !== "canvas"),
    "no reply should keep an inline canvas card when the dock is active",
  );
});

test("a live turn joins older docked canvases in chronological order", () => {
  const model = createTranscriptRowModel();
  const older = [userItem("u1"), assistantItem("a1", [replyRound([subagentCardBlock("old-card", "call-old", 1)])])];

  const live = model.build([...older, userItem("u2")], {
    ...idleLive,
    isSending: true,
    liveRounds: [replyRound([subagentCardBlock("new-card", "call-new", 1)])],
  });

  assert.ok(live.canvasDock);
  assert.equal(live.canvasDock.entries.length, 2);
  assert.equal(live.canvasDock.entries[0].replyKey, "a1");
  assert.match(live.canvasDock.entries[1].replyKey, /^live-turn-/);
  const activity = live.rows.at(-1);
  assert.equal(activity.kind, "assistant-activity");
  assert.ok(activity.units.every((unit) => unit.unit.kind !== "canvas"));

  // 流式正文增长只改变正文行；停靠条目与回复归属保持稳定。
  const grown = model.build([...older, userItem("u2")], {
    ...idleLive,
    isSending: true,
    liveRounds: [
      replyRound([
        subagentCardBlock("new-card", "call-new", 1),
        textBlock("t1", "第一段输出"),
        textBlock("t2", "第二段输出"),
      ]),
    ],
  });
  assert.deepEqual(
    grown.canvasDock.entries.map((entry) => entry.replyKey),
    live.canvasDock.entries.map((entry) => entry.replyKey),
  );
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
  assert.equal(settled.canvasDock.entries.length, 1);
  assert.equal(settled.canvasDock.entries[0].replyKey, live.canvasDock.entries[0].replyKey);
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

  // 画布通过 portal 渲染进停靠区，输出区不再因消息增长推动它；所有条目汇入
  // 同一个 DockedSubagentCanvas（不是每个回复各一张卡片）。
  assert.match(list, /createPortal\(/);
  assert.match(
    list,
    /<DockedSubagentCanvas units=\{canvasDock\.entries\.map\(\(entry\) => entry\.unit\)\} \/>/,
  );
  assert.match(list, /canvasDock && canvasDockTarget/);

  // 停靠画布把各回复的 rounds 拍平后统一 lookup / 合并成一张画布（单主节点 + 多子代理）。
  assert.match(renderUnit, /data-subagent-canvas-dock=""/);
  assert.match(renderUnit, /export const DockedSubagentCanvas/);
  assert.match(renderUnit, /props\.units\.flatMap\(\(unit\) => unit\.rounds\)/);
  assert.match(renderUnit, /mergeSubagentCanvasGroups\(orderedSubagentCanvasGroups\(subagentCanvasLookup\)\)/);
  const dockedSource = renderUnit.slice(renderUnit.indexOf("export const DockedSubagentCanvas"));
  assert.equal(
    (dockedSource.match(/<SubagentCanvas\b/g) ?? []).length,
    1,
    "the dock renders one merged canvas for every dispatched task",
  );
});

test("dock wheel helpers convert deltas and respect nested canvas scroll", () => {
  const wheel = loader.loadModule("src/pages/chat/transcript/canvasDockWheel.ts");
  assert.equal(wheel.wheelDeltaToPx(120, 0, 800), 120);
  assert.equal(wheel.wheelDeltaToPx(-3, 1, 800), -48);
  assert.equal(wheel.wheelDeltaToPx(1, 2, 800), 800);
  // 非滚动容器 / 内容未溢出：不消费，交回正文。
  assert.equal(wheel.nestedScrollerCanConsumeWheel("visible", 0, 100, 400, -100), false);
  assert.equal(wheel.nestedScrollerCanConsumeWheel("auto", 0, 100, 100, -100), false);
  // 画布内部可滚动：对应方向还有余量才由画布自己消费；到边后是否转发由调用方决定。
  assert.equal(wheel.nestedScrollerCanConsumeWheel("auto", 20, 100, 400, -100), true);
  assert.equal(wheel.nestedScrollerCanConsumeWheel("auto", 0, 100, 400, -100), false);
  assert.equal(wheel.nestedScrollerCanConsumeWheel("auto", 0, 100, 400, 100), true);
  assert.equal(wheel.nestedScrollerCanConsumeWheel("auto", 300, 100, 400, 100), false);
  // 纵向滚动容器判定：overflow-y 允许滚动且确实有溢出。
  assert.equal(wheel.isVerticalScrollRegion("auto", 100, 400), true);
  assert.equal(wheel.isVerticalScrollRegion("scroll", 100, 400), true);
  assert.equal(wheel.isVerticalScrollRegion("hidden", 100, 400), false);
  assert.equal(wheel.isVerticalScrollRegion("auto", 100, 100), false);
});

test("nested scrollers inside the transcript hand the wheel to the outer transcript at the edge", () => {
  const transcript = fs.readFileSync(
    new URL("../../src/pages/chat/transcript/ChatTranscript.tsx", import.meta.url),
    "utf8",
  );

  assert.match(
    transcript,
    /import \{\s*isVerticalScrollRegion,\s*nestedScrollerCanConsumeWheel,\s*wheelDeltaToPx,\s*\} from "\.\/canvasDockWheel"/,
  );
  // 正文视口内：代码块/思考/工具输出等嵌套滚动区先自己滚；到边界后显式把滚轮
  // 滚给外层正文（不等内核链式滚动），并且不派发合成 wheel（原生事件已冒泡过视口监听）。
  const viewportStart = transcript.indexOf("if (target && scrollViewport.contains(target)) {");
  const firstLoop = transcript.indexOf("let node: Element | null = target;", viewportStart);
  const viewportBranch = transcript.slice(
    viewportStart,
    transcript.indexOf("let node: Element | null = target;", firstLoop + 1),
  );
  assert.match(viewportBranch, /let insideNestedScroller = false;/);
  assert.match(viewportBranch, /isVerticalScrollRegion\(style\.overflowY, node\.clientHeight, node\.scrollHeight\)/);
  assert.match(viewportBranch, /nestedScrollerCanConsumeWheel\(/);
  assert.match(viewportBranch, /insideNestedScroller = true;/);
  assert.match(viewportBranch, /if \(!insideNestedScroller\) return;/);
  assert.match(viewportBranch, /event\.preventDefault\(\);\s*scrollViewport\.scrollTop \+= deltaPx;\s*return;/);
  assert.doesNotMatch(viewportBranch, /dispatchEvent/);
});

test("wheel over the canvas dock band scrolls the transcript viewport", () => {
  const transcript = fs.readFileSync(
    new URL("../../src/pages/chat/transcript/ChatTranscript.tsx", import.meta.url),
    "utf8",
  );

  assert.match(transcript, /from "\.\/canvasDockWheel"/);
  // 停靠区在滚动视口之外：在转录根挂非 passive 的 wheel 监听，把视口外的滚轮
  // 转成正文滚动；视口内的嵌套滚动区到边界后滚外层正文（见上一条测试）。
  assert.match(
    transcript,
    /root\.addEventListener\("wheel", handleTranscriptWheel, \{ passive: false \}\)/,
  );
  assert.match(transcript, /if \(target && scrollViewport\.contains\(target\)\) \{/);
  // Ctrl/⌘+滚轮留给画布缩放，不拦截。
  assert.match(
    transcript,
    /if \(event\.defaultPrevented \|\| event\.ctrlKey \|\| event\.metaKey\) return;/,
  );
  // 卡片内部还能滚的区域先自己滚；滚到边界后也不再转发正文。
  assert.match(transcript, /nestedScrollerCanConsumeWheel\(/);
  assert.match(transcript, /if \(target\?\.closest\("\[data-subagent-canvas\]"\)\) \{/);
  assert.match(transcript, /event\.preventDefault\(\);\s*return;\s*\}\s*const deltaPx/);
  assert.match(transcript, /scrollViewport\.dispatchEvent\(\s*new WheelEvent\("wheel",/);
  assert.match(transcript, /scrollViewport\.scrollTop \+= deltaPx/);
});
