import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const { buildUiMessages } = loader.loadModule("src/lib/chat/messages/uiMessages.ts");
const { buildSubagentDispatchReports } = loader.loadModule(
  "@liveagent/ui/lib/subagents/protocol.ts",
);

function backgroundDispatchMessages() {
  const assistant = {
    role: "assistant",
    content: [
      {
        type: "toolCall",
        id: "call-parent",
        name: "Agent",
        arguments: {
          concurrency: 2,
          agents: [
            {
              id: "scout-1",
              name: "档案管理员",
              role: "scout",
              prompt: "查一下今天的科技新闻",
              mode: "readonly",
            },
          ],
        },
      },
    ],
    timestamp: 1,
  };
  const toolResult = {
    role: "toolResult",
    toolCallId: "call-parent",
    toolName: "Agent",
    content: [{ type: "text", text: "Subagents always run in the background." }],
    details: {
      kind: "subagent_batch",
      status: "ok",
      agentCount: 1,
      concurrency: 2,
      totalDurationMs: 0,
      mode: "readonly",
      agents: [],
    },
    isError: false,
    timestamp: 2,
  };
  return [assistant, toolResult];
}

test("dispatch snapshots are rebuilt from the parent Agent call arguments", () => {
  const reports = buildSubagentDispatchReports({
    agents: [
      { id: "scout-1", name: "档案管理员", role: "scout", prompt: "查新闻" },
      { id: "scout-2", prompt: "查天气", mode: "worktree" },
      { id: "", name: "档案员", prompt: "缺少 id 的条目也要保留（省略 id 派发）" },
      { id: "", role: "HAC", prompt: "只有角色、没有名字" },
    ],
  });
  assert.equal(reports.length, 4);
  assert.equal(reports[0].id, "scout-1");
  assert.equal(reports[0].name, "档案管理员");
  assert.equal(reports[0].role, "scout");
  assert.equal(reports[0].status, "dispatched");
  assert.equal(reports[0].prompt, "查新闻");
  assert.equal(reports[1].role, undefined);
  assert.equal(reports[1].mode, "worktree");
  // 省略 id 的派发（1.5.4 起 id 可省略）以前会被丢弃，导致回合结束后历史卡片消失。
  assert.equal(reports[2].id, "档案员");
  assert.equal(reports[2].name, "档案员");
  assert.equal(reports[3].id, "HAC");
  assert.deepEqual(buildSubagentDispatchReports(undefined), []);
  assert.deepEqual(buildSubagentDispatchReports({ agents: "nope" }), []);
});

test("a background dispatch keeps its cards when history is rebuilt", () => {
  // 回归点：后台派发的 tool result 是回执（agents 为空），父调用默认被卡片取代。
  // 若不再从调用参数还原卡片，回合结束后整组委派记录会从历史里彻底消失。
  const [message] = buildUiMessages(backgroundDispatchMessages());
  assert.equal(message.role, "assistant");
  const blocks = message.rounds[0].blocks;
  const cards = blocks.filter(
    (block) => block.kind === "tool" && block.item.toolCall.arguments?.subagent_card === true,
  );
  assert.equal(cards.length, 1, JSON.stringify(blocks.map((block) => block.kind)));
  const card = cards[0];
  assert.equal(card.item.toolCall.arguments.parent_tool_call_id, "call-parent");
  assert.equal(card.item.toolCall.arguments.id, "scout-1");
  assert.equal(card.item.toolResult?.details.kind, "subagent_card");
  assert.equal(card.item.toolResult?.details.agent.status, "dispatched");
  // 快照不是失败：不能把这张卡片标红。
  assert.equal(card.item.toolResult?.isError, false);
  // 父调用仍然被卡片取代，不会重复一条原始 Agent 结果。
  assert.equal(
    blocks.some((block) => block.kind === "tool" && block.item.toolCall.id === "call-parent"),
    false,
  );
});

test("completed batches keep using their real reports", () => {
  const messages = backgroundDispatchMessages();
  messages[1].details.agents = [
    {
      id: "scout-1",
      runId: "run-1",
      name: "档案管理员",
      role: "scout",
      prompt: "查一下今天的科技新闻",
      mode: "readonly",
      status: "completed",
      summary: "三条新闻",
      durationMs: 1200,
      rounds: 2,
      toolCalls: 3,
    },
  ];
  const [message] = buildUiMessages(messages);
  const card = message.rounds[0].blocks.find(
    (block) => block.kind === "tool" && block.item.toolCall.arguments?.subagent_card === true,
  );
  assert.equal(card.item.toolResult?.details.agent.status, "completed");
  assert.equal(card.item.toolResult?.details.agent.summary, "三条新闻");
});

test("cards taken over by the canvas are not duplicated as tree cards in the work trace", () => {
  // 旧契约「父子树卡与画布并存」导致主会话进行中、过程展开时出现两张一样的子代理卡。
  // 新契约：两条渲染链都经 withoutCanvasSubagentCards 过滤已被画布接管的卡块；
  // 画布本身在独立的 canvas 行渲染（运行中/收尾后同一行），不随过程折叠消失。
  const roundSource = readFileSync(
    new URL("../../../agent-ui/src/components/chat/assistant-bubble/RoundContent.tsx", import.meta.url),
    "utf8",
  );
  assert.match(roundSource, /withoutCanvasSubagentCards\(/);
  assert.match(roundSource, /mergeSubagentCanvasGroups\(/);

  const bubbleSource = readFileSync(
    new URL("../../src/pages/chat/components/AssistantBubble.tsx", import.meta.url),
    "utf8",
  );
  assert.match(bubbleSource, /withoutCanvasSubagentCards\(/);

  const canvasRowSource = readFileSync(
    new URL("../../src/pages/chat/transcript/AssistantRenderUnit.tsx", import.meta.url),
    "utf8",
  );
  assert.match(canvasRowSource, /mergeSubagentCanvasGroups\(/);
});
