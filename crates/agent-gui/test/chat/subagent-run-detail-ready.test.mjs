import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const {
  getSubagentRunDetailState,
  setSubagentRunDetailSource,
  trackSubagentRunDetail,
  untrackSubagentRunDetail,
} = loader.loadModule("src/lib/subagents/liveRunDetail.ts");

function runSummary(overrides = {}) {
  return {
    id: "run-1",
    parentConversationId: "conv-1",
    parentToolCallId: "call-1",
    agentId: "scout-1",
    agentIndex: 0,
    agentTotal: 1,
    prompt: "查一下今天的科技新闻",
    mode: "readonly",
    status: "completed",
    providerId: "provider",
    model: "model",
    startedAt: 1_000,
    endedAt: 3_000,
    contextSchemaVersion: 2,
    activeSegmentIndex: 0,
    totalSegmentCount: 0,
    totalMessageCount: 0,
    roundCount: 2,
    toolCallCount: 3,
    ...overrides,
  };
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("run detail waits for the store to hydrate after a conversation switch", async () => {
  // 回归点：切会话会 dispose store；切回来拿到的是新建的空 store。
  // 摘要要等 ready() 之后才在 latestRunsByAgent() 里出现，之前直接读会永远读不到，
  // 卡片就停在「已派发」、工具次数与耗时也不再刷新。
  const runs = new Map();
  const store = {
    ready: async () => {
      await wait(5);
      runs.set("scout-1", runSummary());
    },
    latestRunsByAgent: () => new Map(runs),
    loadRunState: async () => ({ segments: [] }),
  };
  setSubagentRunDetailSource(() => store);
  trackSubagentRunDetail({
    agentId: "scout-1",
    parentToolCallId: "call-1",
    agentIndex: 0,
    active: false,
  });
  assert.equal(getSubagentRunDetailState("scout-1").detail, undefined);

  await wait(40);
  const state = getSubagentRunDetailState("scout-1");
  assert.ok(state.detail, "detail must load once hydrate finishes");
  assert.equal(state.detail.status, "completed");
  assert.equal(state.detail.rounds, 2);
  assert.equal(state.detail.toolCalls, 3);
  assert.equal(state.detail.durationMs, 2_000);
  assert.equal(state.loading, false);

  untrackSubagentRunDetail("scout-1");
  setSubagentRunDetailSource(null);
});

test("a missing run settles into an idle state instead of loading forever", async () => {
  const store = {
    ready: async () => {},
    latestRunsByAgent: () => new Map(),
    loadRunState: async () => null,
  };
  setSubagentRunDetailSource(() => store);
  trackSubagentRunDetail({
    agentId: "ghost",
    parentToolCallId: "call-missing",
    agentIndex: 0,
    active: false,
  });
  await wait(20);
  const state = getSubagentRunDetailState("ghost");
  assert.equal(state.detail, undefined);
  assert.equal(state.loading, false);
  setSubagentRunDetailSource(null);
});

test("the canvas treats a still-running batch as active even for snapshot cards", () => {
  // 历史卡片是 dispatched 快照：只看节点自身状态会判定「没在跑」，于是不轮询。
  // 画布必须用后台登记表的 parentToolCallId 集合恢复「执行中」。
  const canvas = readFileSync(
    new URL(
      "../../../agent-ui/src/components/chat/assistant-bubble/SubagentCanvas.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(canvas, /runningParentToolCallIds\.has\(group\.parentToolCallId\)/);
  assert.match(canvas, /backgroundRunning/);
  assert.match(canvas, /isRunningNode\(node\) \|\| backgroundRunning/);

  const adapter = readFileSync(
    new URL("../../src/agent-ui-adapters/assistantBubble.ts", import.meta.url),
    "utf8",
  );
  assert.match(adapter, /runningParentToolCallIds/);
  assert.match(adapter, /batch\.parentToolCallId/);

  // WebUI 没有运行态：必须给一个稳定的空集合，不能返回 undefined。
  const webAdapter = readFileSync(
    new URL("../../../agent-gateway/web/src/agent-ui-adapters/assistantBubble.ts", import.meta.url),
    "utf8",
  );
  assert.match(webAdapter, /runningParentToolCallIds/);
});
