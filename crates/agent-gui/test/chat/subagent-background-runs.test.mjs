import assert from "node:assert/strict";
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

test("completion message carries reports, status and a truncation cap", () => {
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
    reports: [report("x", { summary: "x".repeat(2000) })],
    cancelled: false,
    title: "t",
    hint: "h",
    cancelledLabel: "c",
  });
  assert.ok(long.length < 1600);
  assert.ok(long.endsWith("…"));
});
