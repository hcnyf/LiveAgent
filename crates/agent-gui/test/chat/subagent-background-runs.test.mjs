import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const {
  cancelBackgroundRuns,
  getBackgroundRunningCount,
  getBackgroundRunsSnapshot,
  onBackgroundBatchSettled,
  resetBackgroundRunsForTests,
  setBackgroundRunsConversation,
  startBackgroundBatch,
  subscribeBackgroundRuns,
} = loader.loadModule("src/lib/subagents/backgroundRuns.ts");
const { buildSubagentCompletionMessage } = loader.loadModule(
  "src/lib/subagents/backgroundMessage.ts",
);
const { readSubagentResultsText, withSubagentResultsMarker } = loader.loadModule(
  "@liveagent/ui/lib/subagents/resultsMarker.ts",
);
const { parseSubagentBatch } = loader.loadModule("src/lib/subagents/validate.ts");
const {
  activateSubagentDetailTab,
  closeSubagentDetailTab,
  getSubagentDetailTabsSnapshot,
  openSubagentDetailTab,
  resetSubagentDetailTabs,
} = loader.loadModule("src/lib/subagents/detailPanel.ts");

function report(id, overrides = {}) {
  return {
    id,
    runId: `run-${id}`,
    name: overrides.name ?? `agent-${id}`,
    role: overrides.role ?? "worker",
    prompt: "do work",
    mode: "readonly",
    status: overrides.status ?? "completed",
    summary: overrides.summary ?? "done",
    durationMs: 1,
    rounds: 1,
    toolCalls: 1,
  };
}

test("a background batch reports progress and settles once", () => {
  resetBackgroundRunsForTests();
  setBackgroundRunsConversation("conv-1");
  const batch = startBackgroundBatch({
    conversationId: "conv-1",
    parentToolCallId: "call-1",
    total: 2,
  });
  assert.ok(batch);
  assert.equal(getBackgroundRunningCount(), 2);
  assert.equal(getBackgroundRunsSnapshot().length, 1);

  const settled = [];
  const off = onBackgroundBatchSettled((event) => settled.push(event));
  let notified = 0;
  const unsubscribe = subscribeBackgroundRuns(() => {
    notified += 1;
  });

  batch.settle(report("a"));
  assert.equal(getBackgroundRunningCount(), 1);
  assert.equal(settled.length, 0);

  batch.settle(report("b"));
  assert.equal(getBackgroundRunningCount(), 0);
  assert.equal(getBackgroundRunsSnapshot().length, 0);
  assert.equal(settled.length, 1);
  assert.deepEqual(
    settled[0].reports.map((item) => item.id),
    ["a", "b"],
  );
  assert.equal(settled[0].conversationId, "conv-1");
  assert.equal(settled[0].cancelled, false);
  assert.ok(notified >= 2);

  off();
  unsubscribe();
});

test("internal batches settle with a flag so the host can skip delivery", () => {
  resetBackgroundRunsForTests();
  setBackgroundRunsConversation("conv-1");
  const batch = startBackgroundBatch({
    conversationId: "conv-1",
    parentToolCallId: "call-wave-1",
    total: 1,
    internal: true,
  });
  assert.ok(batch);
  const settled = [];
  const off = onBackgroundBatchSettled((event) => settled.push(event));
  batch.settle(report("a"));
  assert.equal(settled.length, 1);
  assert.equal(settled[0].internal, true);
  off();
  resetBackgroundRunsForTests();
});

test("the snapshot only shows the current conversation", () => {
  resetBackgroundRunsForTests();
  startBackgroundBatch({ conversationId: "conv-a", parentToolCallId: "call-a", total: 1 });
  setBackgroundRunsConversation("conv-b");
  assert.equal(getBackgroundRunningCount(), 0);
  setBackgroundRunsConversation("conv-a");
  assert.equal(getBackgroundRunningCount(), 1);
});

test("stopping aborts controllers and marks the batch cancelled", () => {
  resetBackgroundRunsForTests();
  setBackgroundRunsConversation("conv-1");
  const first = startBackgroundBatch({
    conversationId: "conv-1",
    parentToolCallId: "call-1",
    total: 1,
  });
  const second = startBackgroundBatch({
    conversationId: "conv-2",
    parentToolCallId: "call-2",
    total: 1,
  });
  assert.equal(first.controller.signal.aborted, false);

  cancelBackgroundRuns("conv-1");
  assert.equal(first.controller.signal.aborted, true);
  assert.equal(second.controller.signal.aborted, false);

  const settled = [];
  const off = onBackgroundBatchSettled((event) => settled.push(event));
  // 真正的 runner 被 abort 后会以 cancelled 报告 settle，这里模拟这一步。
  first.settle(report("a", { status: "cancelled" }));
  assert.equal(settled.length, 1);
  assert.equal(settled[0].cancelled, true);
  off();
  cancelBackgroundRuns();
  assert.equal(second.controller.signal.aborted, true);
});

test("completion message carries reports, status and the report-size cap", () => {
  const text = buildSubagentCompletionMessage({
    reports: [
      report("a", { name: "大肥鱼", summary: "前端改完了" }),
      report("b", { status: "failed", name: "老陈" }),
      report("c", { status: "cancelled" }),
    ],
    cancelled: false,
    title: "【系统】后台子代理已结束",
    hint: "请基于结果继续。",
    cancelledLabel: "已取消",
  });
  assert.match(text, /后台子代理已结束/);
  assert.match(text, /请基于结果继续/);
  assert.match(text, /大肥鱼 \(worker\):\n前端改完了/);
  assert.match(text, /老陈 \(worker\) \[failed\]/);
  assert.match(text, /\[已取消\]/);

  const long = buildSubagentCompletionMessage({
    reports: [report("x", { summary: "x".repeat(20_000) })],
    cancelled: false,
    title: "t",
    hint: "h",
    cancelledLabel: "c",
  });
  // 结果卡片可以展开看全文：常见长度（2 万字）完整回传，不再被 8000 字上限截断。
  assert.ok(long.includes("x".repeat(20_000)), "20000 chars must survive");
  assert.ok(!long.endsWith("…"));

  const { MAX_SUMMARY_CHARS } = loader.loadModule("src/lib/subagents/types.ts");
  const { truncateText } = loader.loadModule("src/lib/subagents/utils.ts");
  assert.ok(MAX_SUMMARY_CHARS >= 32_000);
  const raw = "y".repeat(MAX_SUMMARY_CHARS + 500);
  const capped = truncateText(raw);
  assert.ok(capped.startsWith("y".repeat(MAX_SUMMARY_CHARS)));
  assert.match(capped, new RegExp(`\\[truncated: kept first ${MAX_SUMMARY_CHARS} of ${MAX_SUMMARY_CHARS + 500} chars\\]`));
});

test("Agent dispatches in the background unless background=false", () => {
  const base = { identities: new Map(), templates: [] };
  const args = { agents: [{ id: "worker", prompt: "do it" }] };
  const defaulted = parseSubagentBatch(args, base);
  assert.equal(defaulted.ok, true);
  assert.equal(defaulted.batch.background, true);

  const foreground = parseSubagentBatch({ ...args, background: false }, base);
  assert.equal(foreground.ok, true);
  assert.equal(foreground.batch.background, false);
});

test("re-opening the same subagent bumps a revision so the dock can reopen", () => {
  resetSubagentDetailTabs();
  const target = {
    agentId: "agent-1",
    parentToolCallId: "call-1",
    agentIndex: 0,
    index: 1,
    name: "大肥鱼",
    prompt: "do it",
  };
  openSubagentDetailTab(target);
  const first = getSubagentDetailTabsSnapshot();
  assert.equal(first.tabs.length, 1);
  const firstRevision = first.revision;

  // 用户手动收起 dock 后再点同一个节点：页签/activeId 都没变，但必须产生新 revision。
  openSubagentDetailTab(target);
  const second = getSubagentDetailTabsSnapshot();
  assert.equal(second.tabs.length, 1);
  assert.equal(second.activeId, first.activeId);
  assert.ok(second.revision > firstRevision);

  closeSubagentDetailTab(first.activeId);
  assert.equal(getSubagentDetailTabsSnapshot().tabs.length, 0);
  assert.equal(getSubagentDetailTabsSnapshot().activeId, null);

  openSubagentDetailTab(target);
  activateSubagentDetailTab(getSubagentDetailTabsSnapshot().tabs[0].id);
});

test("the Agent tool no longer exposes a foreground switch to the model", () => {
  // 模型不能再用 background=false 把主会话堵住：schema 里不暴露这个参数，
  // 内部仍保留（测试/未来 wait 模式用），但模型侧只有后台一种行为。
  const source = readFileSync(
    new URL("../../src/lib/subagents/agentTool.ts", import.meta.url),
    "utf8",
  );
  assert.doesNotMatch(source, /background: Type\.Optional/);
  assert.match(source, /Subagents always run in the background/);
});

test("auto-continue results are marked so they render as a card, not a user bubble", () => {
  const body = ["【系统】后台子代理已结束", "请继续。"].join("\n");
  const marked = withSubagentResultsMarker(body);
  assert.equal(readSubagentResultsText(marked), body);
  // 普通用户消息（哪怕长得像）不会被误判。
  assert.equal(readSubagentResultsText("【系统】后台子代理已结束"), null);
  assert.equal(readSubagentResultsText("帮我改个页面"), null);
});
