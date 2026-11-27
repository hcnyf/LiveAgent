import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

/**
 * 回归点：结果已经回传，卡片与侧栏详情却还挂在「执行中」，切一次会话才恢复。
 *
 * 根因是状态来源的时序：store 的摘要在回合边界落盘、切会话还会被 dispose 重建，
 * 轮询有概率落在「运行已结束、摘要还是旧的」窗口里；一旦批次结算，轮询还会停掉，
 * 于是那条过期的 running 就再也没人纠正。
 *
 * 修法是给终态一条不依赖 store 的直推通道（进程级登记表 + 订阅），这里把三条路径
 * 都钉住：卡片摘要（liveRunDetail）、侧栏详情（detailTranscript）、以及「读取撞上
 * inflight 时刷新被丢掉」的竞态。
 */

const loader = createTsModuleLoader();
const registry = loader.loadModule("src/lib/subagents/runOutcomeRegistry.ts");
const live = loader.loadModule("src/lib/subagents/liveRunDetail.ts");
const transcript = loader.loadModule("src/lib/subagents/detailTranscript.ts");
const settings = loader.loadModule("@liveagent/ui/lib/settings/index.ts");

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
    status: "running",
    providerId: "provider",
    model: "model",
    startedAt: 1_000,
    contextSchemaVersion: 2,
    activeSegmentIndex: 0,
    totalSegmentCount: 0,
    totalMessageCount: 0,
    roundCount: 0,
    toolCallCount: 0,
    ...overrides,
  };
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function readSource(relative) {
  return readFileSync(new URL(relative, import.meta.url), "utf8");
}

test("a published outcome notifies subscribers and overrides stale fields", () => {
  registry.resetSubagentRunOutcomesForTests();
  let notified = 0;
  const unsubscribe = registry.subscribeSubagentRunOutcomes(() => {
    notified += 1;
  });
  registry.publishSubagentRunOutcome("call-out", 0, {
    status: "completed",
    rounds: 3,
    toolCalls: 7,
    startedAt: 1_000,
    durationMs: 2_000,
  });
  assert.equal(notified, 1, "登记即广播：展示层不该等下一次轮询");

  const outcome = registry.readSubagentRunOutcome("call-out", 0);
  assert.equal(outcome.status, "completed");

  const merged = registry.mergeSubagentRunOutcome(
    { status: "running", rounds: 0, toolCalls: 1, steps: [] },
    outcome,
    { steps: [] },
  );
  assert.equal(merged.status, "completed");
  assert.equal(merged.rounds, 3);
  assert.equal(merged.toolCalls, 7);
  assert.equal(merged.durationMs, 2_000);

  // 没有终态时原样返回：引用稳定，不给 useMemo/useSyncExternalStore 添新对象。
  const base = { status: "running", steps: [] };
  assert.equal(registry.mergeSubagentRunOutcome(base, undefined, { steps: [] }), base);

  // 连过程数据都还没读到，也要能直接给出终态快照（卡片不再空等）。
  const empty = registry.mergeSubagentRunOutcome(undefined, outcome, { steps: [] });
  assert.equal(empty.status, "completed");
  assert.deepEqual(empty.steps, []);

  unsubscribe();
  registry.resetSubagentRunOutcomesForTests();
});

test("the live run detail prefers a published outcome over a stale summary", async () => {
  registry.resetSubagentRunOutcomesForTests();
  const store = {
    ready: async () => {},
    latestRunsByAgent: () => new Map(),
    // store 摘要落后：运行其实已经结束了，摘要还写着 running。
    findRunSummary: () => runSummary({ status: "running", endedAt: undefined }),
    loadRunState: async () => ({ segments: [] }),
  };
  live.setSubagentRunDetailSource(() => store);
  live.trackSubagentRunDetail({
    agentId: "scout-1",
    parentToolCallId: "call-out",
    agentIndex: 0,
    active: false,
  });
  await wait(20);
  assert.equal(live.getSubagentRunDetailState("call-out", 0).detail.status, "running");

  registry.publishSubagentRunOutcome("call-out", 0, {
    status: "completed",
    rounds: 2,
    toolCalls: 4,
    startedAt: 1_000,
    durationMs: 3_000,
  });
  live.refreshSubagentRunDetail("call-out", 0);
  await wait(20);

  const detail = live.getSubagentRunDetailState("call-out", 0).detail;
  assert.equal(detail.status, "completed");
  assert.equal(detail.rounds, 2);
  assert.equal(detail.toolCalls, 4);
  assert.equal(detail.durationMs, 3_000);

  live.untrackSubagentRunDetail("call-out", 0);
  live.setSubagentRunDetailSource(null);
  registry.resetSubagentRunOutcomesForTests();
});

test("a refresh requested while a load is in flight is not dropped", async () => {
  registry.resetSubagentRunOutcomesForTests();
  let release = () => {};
  const gate = new Promise((resolve) => {
    release = resolve;
  });
  const store = {
    ready: async () => {},
    latestRunsByAgent: () => new Map(),
    findRunSummary: () => runSummary({ status: "running", endedAt: undefined }),
    loadRunState: async () => {
      await gate;
      return { segments: [] };
    },
  };
  live.setSubagentRunDetailSource(() => store);
  live.trackSubagentRunDetail({
    agentId: "scout-1",
    parentToolCallId: "call-race",
    agentIndex: 0,
    active: false,
  });
  // 第一次读取正卡在 loadRunState 里（这是子代理每个回合边界落盘时的常态）。
  await wait(10);
  registry.publishSubagentRunOutcome("call-race", 0, {
    status: "completed",
    rounds: 1,
    toolCalls: 2,
    durationMs: 1_000,
  });
  live.refreshSubagentRunDetail("call-race", 0);
  release();
  await wait(40);

  const detail = live.getSubagentRunDetailState("call-race", 0).detail;
  assert.equal(detail.status, "completed", "撞上 inflight 的刷新必须补跑，不能被丢掉");
  assert.equal(detail.toolCalls, 2);

  live.untrackSubagentRunDetail("call-race", 0);
  live.setSubagentRunDetailSource(null);
  registry.resetSubagentRunOutcomesForTests();
});

test("the dock transcript converges to the terminal state even when the record is unreadable", async () => {
  registry.resetSubagentRunOutcomesForTests();
  const store = {
    ready: async () => {},
    latestRunsByAgent: () => new Map(),
    findRunSummary: () => runSummary({ status: "running", endedAt: undefined }),
    loadRunState: async () => {
      throw new Error("run record not written yet");
    },
  };
  live.setSubagentRunDetailSource(() => store);
  registry.publishSubagentRunOutcome("call-dock", 0, {
    status: "completed",
    rounds: 2,
    toolCalls: 5,
    durationMs: 1_500,
  });
  transcript.trackSubagentTranscript({
    key: "call-dock#0",
    parentToolCallId: "call-dock",
    agentIndex: 0,
    active: false,
  });
  await wait(20);

  const state = transcript.getSubagentTranscriptState("call-dock#0");
  assert.equal(state.status, "completed");
  assert.equal(state.rounds, 2);
  assert.equal(state.toolCalls, 5);
  assert.equal(state.durationMs, 1_500);
  assert.equal(state.loading, false);

  transcript.untrackSubagentTranscript("call-dock#0");
  live.setSubagentRunDetailSource(null);
  registry.resetSubagentRunOutcomesForTests();
});

test("the adapters read the outcome registry directly instead of waiting for a poll", () => {
  const adapter = readSource("../../src/agent-ui-adapters/assistantBubble.ts");
  assert.match(adapter, /export function useSubagentRunOutcome\(/);
  assert.match(adapter, /mergeSubagentRunOutcome\(state\.detail, outcome, EMPTY_RUN_DETAIL\)/);
  assert.match(adapter, /status: outcome\.status/);
  // 后台任务列表不能再列出「终态已登记、摘要还是 running」的幽灵任务。
  assert.match(
    adapter,
    /if \(readSubagentRunOutcome\(run\.parentToolCallId, run\.agentIndex\)\) continue;/,
  );

  const web = readSource("../../../agent-gateway/web/src/agent-ui-adapters/assistantBubble.ts");
  assert.match(web, /export function useSubagentRunOutcome\(/);
});

test("the right dock collapses after its last tab closes, gated by the setting", () => {
  const panel = readSource(
    "../../../agent-ui/src/components/project-tools/RightDockPanel.tsx",
  );
  assert.match(panel, /onAllTabsClosed\?: \(\) => void;/);
  // 只在「原来有 → 现在没有」这一跳回调：空 dock 是新建面板的入口，不能自己关掉。
  assert.match(panel, /const hadDockTabsRef = useRef\(false\);/);
  assert.match(panel, /if \(!hadDockTabsRef\.current\) return;/);
  assert.match(panel, /if \(isOpen\) onAllTabsClosed\?\.\(\);/);

  const chat = readSource("../../src/pages/ChatPage.tsx");
  assert.match(chat, /onAllTabsClosed=\{\(\) => \{/);
  assert.match(chat, /if \(settings\.system\.autoCollapseRightDock === false\) return;/);
});

test("autoCollapseRightDock defaults on and survives a saved false", () => {
  assert.equal(settings.normalizeSettings({}).system.autoCollapseRightDock, true);
  assert.equal(
    settings.normalizeSettings({ system: { autoCollapseRightDock: false } }).system
      .autoCollapseRightDock,
    false,
  );
  // 手改/旧版本留下的脏值向默认值收敛（默认开）。
  assert.equal(
    settings.normalizeSettings({ system: { autoCollapseRightDock: "no" } }).system
      .autoCollapseRightDock,
    true,
  );
});
