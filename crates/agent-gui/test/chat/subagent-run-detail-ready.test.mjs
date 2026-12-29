import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const {
  getSubagentRunDetailState,
  refreshSubagentRunDetail,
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
    findRunSummary: (parentToolCallId, agentIndex) =>
      [...runs.values()].find(
        (run) => run.parentToolCallId === parentToolCallId && run.agentIndex === agentIndex,
      ),
    loadRunState: async () => ({ segments: [] }),
  };
  setSubagentRunDetailSource(() => store);
  trackSubagentRunDetail({
    agentId: "scout-1",
    parentToolCallId: "call-1",
    agentIndex: 0,
    active: false,
  });
  assert.equal(getSubagentRunDetailState("call-1", 0).detail, undefined);

  await wait(40);
  const state = getSubagentRunDetailState("call-1", 0);
  assert.ok(state.detail, "detail must load once hydrate finishes");
  assert.equal(state.detail.status, "completed");
  assert.equal(state.detail.rounds, 2);
  assert.equal(state.detail.toolCalls, 3);
  assert.equal(state.detail.durationMs, 2_000);
  assert.equal(state.loading, false);

  untrackSubagentRunDetail("call-1", 0);
  setSubagentRunDetailSource(null);
});

test("a missing run settles into an idle state instead of loading forever", async () => {
  const store = {
    ready: async () => {},
    latestRunsByAgent: () => new Map(),
    findRunSummary: () => undefined,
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
  const state = getSubagentRunDetailState("call-missing", 0);
  assert.equal(state.detail, undefined);
  assert.equal(state.loading, false);
  setSubagentRunDetailSource(null);
});

test("run detail polling survives multiple subscribers", () => {
  // 画布节点、委派卡片、过程面板会同时订阅同一个 agentId。轮询必须按订阅计数，
  // 否则任意一个卸载就会清掉共享定时器，其余订阅者从此不再刷新。
  const intervals = new Set();
  let nextId = 1;
  globalThis.window = {
    setInterval: () => {
      const id = nextId;
      nextId += 1;
      intervals.add(id);
      return id;
    },
    clearInterval: (id) => {
      intervals.delete(id);
    },
  };
  const store = {
    ready: async () => {},
    latestRunsByAgent: () =>
      new Map([["scout-1", runSummary({ status: "running", endedAt: undefined })]]),
    findRunSummary: () => runSummary({ status: "running", endedAt: undefined }),
    loadRunState: async () => ({ segments: [] }),
  };
  setSubagentRunDetailSource(() => store);
  // 画布与卡片在批次运行时都会订阅（active=true）；只挂一个定时器。
  trackSubagentRunDetail({
    agentId: "scout-1",
    parentToolCallId: "call-1",
    agentIndex: 0,
    active: true,
  });
  trackSubagentRunDetail({
    agentId: "scout-1",
    parentToolCallId: "call-1",
    agentIndex: 0,
    active: true,
  });
  assert.equal(intervals.size, 1);

  untrackSubagentRunDetail("call-1", 0, true);
  assert.equal(intervals.size, 1, "a remaining subscriber must keep polling alive");

  untrackSubagentRunDetail("call-1", 0, true);
  assert.equal(intervals.size, 0);

  setSubagentRunDetailSource(null);
  delete globalThis.window;
});

test("run detail carries the failure reason", () => {
  const { buildSubagentRunDetail } = loader.loadModule("@liveagent/ui/lib/subagents/runDetail.ts");
  const detail = buildSubagentRunDetail([], {
    status: "failed",
    error: "Interrupted: the app exited before this subagent finished",
  });
  assert.equal(detail.status, "failed");
  assert.equal(detail.error, "Interrupted: the app exited before this subagent finished");
  // 没有 error 时不硬塞字段，避免卡片出现空的 error 行。
  assert.equal(buildSubagentRunDetail([], { status: "completed" }).error, undefined);
});

test("an interrupted run shows its reason in the card and the process panel", () => {
  const card = readFileSync(
    new URL(
      "../../../agent-ui/src/components/chat/assistant-bubble/SubagentCardMetaTags.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(card, /detail\?\.error/);
  assert.match(card, /label: "error"/);

  const process = readFileSync(
    new URL(
      "../../../agent-ui/src/components/chat/assistant-bubble/SubagentRunProcess.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(process, /detail\?\.error/);
});

test("a cached running detail is refreshed once the batch settles", async () => {
  // 回归点：批次结算时 active 从 true 翻成 false，track 会带 skipWhenCached=true。
  // 如果「有缓存就跳过」不看状态，卡片会永远停在 running，直到切会话重挂载。
  const intervals = new Set();
  let nextId = 1;
  globalThis.window = {
    setInterval: () => {
      const id = nextId;
      nextId += 1;
      intervals.add(id);
      return id;
    },
    clearInterval: (id) => {
      intervals.delete(id);
    },
  };
  const runs = new Map([["scout-1", runSummary({ status: "running", endedAt: undefined })]]);
  const store = {
    ready: async () => {},
    latestRunsByAgent: () => new Map(runs),
    findRunSummary: () => runs.get("scout-1"),
    loadRunState: async () => ({ segments: [] }),
  };
  setSubagentRunDetailSource(() => store);

  trackSubagentRunDetail({
    agentId: "scout-1",
    parentToolCallId: "call-1",
    agentIndex: 0,
    active: true,
  });
  await wait(20);
  assert.equal(getSubagentRunDetailState("call-1", 0).detail?.status, "running");

  runs.set("scout-1", runSummary({ status: "completed" }));
  trackSubagentRunDetail({
    agentId: "scout-1",
    parentToolCallId: "call-1",
    agentIndex: 0,
    active: false,
  });
  await wait(20);
  assert.equal(getSubagentRunDetailState("call-1", 0).detail?.status, "completed");

  untrackSubagentRunDetail("call-1", 0, true);
  untrackSubagentRunDetail("call-1", 0, false);
  setSubagentRunDetailSource(null);
  delete globalThis.window;
});

test("a finished agent refreshes immediately instead of waiting for the next poll", async () => {
  // 回归点：同批另一个 agent 还在跑时，先完成的那个不能一直显示执行中。
  const intervals = new Set();
  let nextId = 1;
  globalThis.window = {
    setInterval: () => {
      const id = nextId;
      nextId += 1;
      intervals.add(id);
      return id;
    },
    clearInterval: (id) => {
      intervals.delete(id);
    },
  };
  const run = runSummary({ status: "running", endedAt: undefined });
  const store = {
    ready: async () => {},
    latestRunsByAgent: () => new Map([["scout-1", run]]),
    findRunSummary: () => run,
    loadRunState: async () => ({ segments: [] }),
  };
  setSubagentRunDetailSource(() => store);
  trackSubagentRunDetail({
    agentId: "scout-1",
    parentToolCallId: "call-1",
    agentIndex: 0,
    active: true,
  });
  await wait(20);
  assert.equal(getSubagentRunDetailState("call-1", 0).detail?.status, "running");

  // 这个 agent 结束：store 摘要变成 completed，宿主在 run 结束时主动刷新。
  run.status = "completed";
  refreshSubagentRunDetail("call-1", 0);
  await wait(20);
  assert.equal(getSubagentRunDetailState("call-1", 0).detail?.status, "completed");

  untrackSubagentRunDetail("call-1", 0, true);
  setSubagentRunDetailSource(null);
  delete globalThis.window;
});

test("a terminal snapshot wins over a stale running detail", () => {
  const card = readFileSync(
    new URL(
      "../../../agent-ui/src/components/chat/assistant-bubble/SubagentCardMetaTags.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(card, /isTerminalStatus\(detailStatus\)/);
  assert.match(card, /isTerminalStatus\(snapshotStatus\)/);

  const canvas = readFileSync(
    new URL(
      "../../../agent-ui/src/components/chat/assistant-bubble/SubagentCanvas.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(canvas, /detailStatus === "completed"/);
  assert.match(canvas, /nodeStatus === "completed"/);
});

test("background results are delivered one at a time, never dropped", () => {
  const page = readFileSync(new URL("../../src/pages/ChatPage.tsx", import.meta.url), "utf8");
  const delivery = readFileSync(
    new URL("../../src/lib/subagents/resultDelivery.ts", import.meta.url),
    "utf8",
  );
  // 宿主把事件交给常驻的串行投递器；投递器内部保证串行、重试、总线兜底与幂等。
  assert.match(page, /subagentResultDelivery\.enqueue\(event\)/);
  assert.match(page, /createSubagentResultDelivery\(\{/);
  assert.match(delivery, /for \(let attempt = 0; attempt < SEND_RETRY_ATTEMPTS && !sent/);
  assert.match(delivery, /if \(!sent\) await deps\.deliverViaBus\(deliverable\)/);
  // 主会话本轮结束后，同会话积压的多批结果合并成一条结果回传。
  assert.match(delivery, /takeQueuedSameConversation\(current\)/);
  assert.match(delivery, /while \(\s*deps\.isConversationRunning\(current\.conversationId\)/);
  // 子代理已通过 SendMessage 发给 parent 且主会话已消费的结果不再补发回传。
  assert.match(delivery, /withoutConsumedReports\(/);
  assert.match(page, /getConsumedReportIds:/);
  assert.match(delivery, /SUBAGENT_RESULT_TURN_WAIT_MS/);
  // 批次 runId 幂等：重复事件绝不二次投递。
  assert.match(delivery, /if \(deliveredKeys\.has\(key\)\) return/);
  // 旧契约「先写总线再挂起 deferred，切回/完成后重新入队 send」会把同一结果投递两次，已彻底删除。
  assert.doesNotMatch(delivery, /\.deferred\.(get|set)\(/);
  assert.doesNotMatch(page, /state\.deferred|backgroundResultsRef/);
});

test("two dispatches of the same agent keep separate run details", async () => {
  // 回归点：store 以前只按 agentId 留最新一次运行，同一个角色被派两次时，
  // 旧卡片会显示成最新那次的状态、耗时与工具次数。
  const runs = new Map([
    [
      "run-a",
      runSummary({
        id: "run-a",
        parentToolCallId: "call-a",
        status: "completed",
        roundCount: 1,
        toolCallCount: 2,
      }),
    ],
    [
      "run-b",
      runSummary({
        id: "run-b",
        parentToolCallId: "call-b",
        status: "failed",
        roundCount: 3,
        toolCallCount: 4,
        error: "boom",
      }),
    ],
  ]);
  const store = {
    ready: async () => {},
    latestRunsByAgent: () => new Map(),
    findRunSummary: (parentToolCallId, agentIndex) =>
      [...runs.values()].find(
        (run) => run.parentToolCallId === parentToolCallId && run.agentIndex === agentIndex,
      ),
    loadRunState: async () => ({ segments: [] }),
  };
  setSubagentRunDetailSource(() => store);
  trackSubagentRunDetail({
    agentId: "scout-1",
    parentToolCallId: "call-a",
    agentIndex: 0,
    active: false,
  });
  trackSubagentRunDetail({
    agentId: "scout-1",
    parentToolCallId: "call-b",
    agentIndex: 0,
    active: false,
  });
  await wait(30);

  const first = getSubagentRunDetailState("call-a", 0).detail;
  const second = getSubagentRunDetailState("call-b", 0).detail;
  assert.equal(first?.status, "completed");
  assert.equal(first?.rounds, 1);
  assert.equal(first?.toolCalls, 2);
  assert.equal(second?.status, "failed");
  assert.equal(second?.rounds, 3);
  assert.equal(second?.toolCalls, 4);
  assert.equal(second?.error, "boom");

  untrackSubagentRunDetail("call-a", 0);
  untrackSubagentRunDetail("call-b", 0);
  setSubagentRunDetailSource(null);
});

test("the delegation card overlays live status on its snapshot", () => {
  const card = readFileSync(
    new URL(
      "../../../agent-ui/src/components/chat/assistant-bubble/SubagentCardMetaTags.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  // 快照只做兜底：状态/轮次/工具次数/耗时都以运行态为准。
  // 状态用「终态优先」合成：详情过期时由卡片快照兜底。
  assert.match(card, /isTerminalStatus\(detailStatus\)/);
  assert.match(card, /isTerminalStatus\(snapshotStatus\)/);
  assert.match(card, /detail\?\.rounds \?\? agent\.rounds/);
  assert.match(card, /detail\?\.toolCalls \?\? agent\.toolCalls/);
  assert.match(card, /detail\?\.durationMs \?\? agent\.durationMs/);
  assert.match(card, /runningParentToolCallIds\.has\(details\.parentToolCallId\)/);

  const display = readFileSync(
    new URL(
      "../../../agent-ui/src/components/chat/assistant-bubble/ToolResultDisplay.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(display, /<SubagentCardMetaTags agent=\{agent\} details=\{details\} \/>/);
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
  assert.match(canvas, /anyParentBackgroundRunning/);
  assert.match(canvas, /runningParentToolCallIds\.has\(\s*node\.parentToolCallId,?\s*\)/);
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
