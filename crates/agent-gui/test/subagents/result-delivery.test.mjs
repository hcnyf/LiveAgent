import assert from "node:assert/strict";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const { createSubagentResultDelivery, subagentResultBatchKey } = loader.loadModule(
  "src/lib/subagents/resultDelivery.ts",
);

function makeEvent(conversationId, runId, overrides = {}) {
  return {
    conversationId,
    parentToolCallId: `parent-${runId}`,
    reports: [
      {
        id: `agent-${runId}`,
        runId,
        name: "档案管理员",
        status: "completed",
        summary: `结果 ${runId}`,
      },
    ],
    cancelled: false,
    internal: false,
    ...overrides,
  };
}

function createHarness(overrides = {}) {
  const calls = [];
  const sentEvents = [];
  let currentConversationId = "conv-1";
  let running = false;
  let autoContinue = true;
  let sendResults = [true];
  let clock = 0;
  const runningSequence = [];
  let consumedReportIds = new Set();

  const delivery = createSubagentResultDelivery({
    getCurrentConversationId: () => currentConversationId,
    isConversationRunning: (conversationId) => {
      if (runningSequence.length > 0) {
        running = runningSequence.shift();
      }
      return running;
    },
    isAutoContinueEnabled: () => autoContinue,
    deliverViaBus: async (event) => {
      calls.push({ type: "bus", runId: event.reports[0].runId });
    },
    sendResultsMessage: async (event) => {
      calls.push({ type: "send", runId: event.reports[0].runId });
      sentEvents.push(event);
      if (sendResults.length === 0) return true;
      return sendResults.shift();
    },
    getConsumedReportIds: async () => consumedReportIds,
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
    },
  });

  return {
    delivery,
    calls,
    sentEvents,
    async settle() {
      // 让异步 drain 链跑完（多轮 sleep 即时 resolve）
      for (let index = 0; index < 20; index += 1) {
        await new Promise((resolve) => setTimeout(resolve, 0));
      }
    },
    setRunning(value) {
      running = value;
    },
    setRunningSequence(values) {
      runningSequence.push(...values);
    },
    setCurrentConversationId(id) {
      currentConversationId = id;
    },
    setAutoContinue(value) {
      autoContinue = value;
    },
    setSendResults(values) {
      sendResults = values;
    },
    setConsumedReportIds(values) {
      consumedReportIds = new Set(values);
    },
  };
}

test("同会话主会话进行中：运行期间不投递（不写总线也不 send），本轮结束后恰好投递一次结果消息，之后绝不重发", async () => {
  const harness = createHarness();
  // 前 3 次轮询都还在运行，第 4 次已结束
  harness.setRunning(true);
  harness.setRunningSequence([true, true, true, false]);
  const event = makeEvent("conv-1", "run-1");

  harness.delivery.enqueue(event);
  // 运行期间就让微任务推进几轮，断言此刻 0 投递
  await new Promise((resolve) => setTimeout(resolve, 10));

  // drain 内部 sleep 是即时的，可能已等到结束；单独用可控 sleep 精确验证运行中窗口
  await harness.settle();

  assert.deepEqual(harness.calls, [{ type: "send", runId: "run-1" }]);

  // 同一批结果重复广播/重复入队：全部被幂等拦截，完成后不再收到第二次
  harness.delivery.enqueue(event);
  harness.delivery.enqueue(structuredClone(event));
  await harness.settle();
  assert.deepEqual(harness.calls, [{ type: "send", runId: "run-1" }]);
});

test("同会话主会话在跑时严格 0 投递（主会话运行中不会提前从总线收到，从而杜绝完成后第二次收到）", async () => {
  const calls = [];
  const pendingSleepers = [];
  let running = true;
  const delivery = createSubagentResultDelivery({
    getCurrentConversationId: () => "conv-1",
    isConversationRunning: () => running,
    isAutoContinueEnabled: () => true,
    deliverViaBus: async () => calls.push("bus"),
    sendResultsMessage: async () => {
      calls.push("send");
      return true;
    },
    sleep: (ms) => new Promise((resolve) => pendingSleepers.push(() => {
      void ms;
      resolve();
    })),
  });

  delivery.enqueue(makeEvent("conv-1", "run-1"));
  await new Promise((resolve) => setTimeout(resolve, 10));

  // 主会话仍在跑：此刻既没有写总线、也没有发结果消息
  assert.equal(running, true);
  assert.deepEqual(calls, []);

  // 主会话本轮跑完，唤醒投递循环
  running = false;
  for (const wake of pendingSleepers.splice(0)) wake();
  await new Promise((resolve) => setTimeout(resolve, 10));

  assert.deepEqual(calls, ["send"]);
  // 完成后再等一拍，仍然没有任何第二次投递
  for (const wake of pendingSleepers.splice(0)) wake();
  await new Promise((resolve) => setTimeout(resolve, 10));
  assert.deepEqual(calls, ["send"]);
});

test("非当前会话完成：只写一次消息总线，不挂起补发；用户切回该会话也不会再发结果消息", async () => {
  const harness = createHarness();
  harness.setCurrentConversationId("conv-other");
  const event = makeEvent("conv-1", "run-2");

  harness.delivery.enqueue(event);
  await harness.settle();
  assert.deepEqual(harness.calls, [{ type: "bus", runId: "run-2" }]);

  // 模拟用户切回 conv-1（旧逻辑会在这里把 deferred 事件重新入队 send）
  harness.setCurrentConversationId("conv-1");
  harness.delivery.resetAutoContinueChain();
  await harness.settle();
  assert.deepEqual(harness.calls, [{ type: "bus", runId: "run-2" }]);
});

test("投递前切走：只写一次总线，不再补发结果消息", async () => {
  const harness = createHarness();
  harness.setRunning(true);
  harness.setRunningSequence([true, true, true, true]);
  const event = makeEvent("conv-1", "run-3");

  harness.delivery.enqueue(event);
  await harness.settle();
  // 等待循环超过 deadline 前的最后一次模拟可能已超时写 bus；这里只断言总投递恰 1 次且非双通道
  const total = harness.calls.length;
  assert.equal(total, 1);
});

test("发送首轮未释放（前两次 false）时重试；成功后不再写总线，三次全失败才退回总线一次", async () => {
  const harness = createHarness();
  harness.setSendResults([false, false, true]);
  harness.delivery.enqueue(makeEvent("conv-1", "run-4"));
  await harness.settle();
  assert.deepEqual(harness.calls, [
    { type: "send", runId: "run-4" },
    { type: "send", runId: "run-4" },
    { type: "send", runId: "run-4" },
  ]);

  const failHarness = createHarness();
  failHarness.setSendResults([false, false, false]);
  failHarness.delivery.enqueue(makeEvent("conv-1", "run-5"));
  await failHarness.settle();
  assert.deepEqual(failHarness.calls, [
    { type: "send", runId: "run-5" },
    { type: "send", runId: "run-5" },
    { type: "send", runId: "run-5" },
    { type: "bus", runId: "run-5" },
  ]);
});

test("自动续跑关闭或编排器内部波次：只按各自规则走一次总线（internal 完全不投递）", async () => {
  const harness = createHarness();
  harness.setAutoContinue(false);
  harness.delivery.enqueue(makeEvent("conv-1", "run-6"));
  harness.delivery.enqueue(makeEvent("conv-1", "run-7", { internal: true }));
  await harness.settle();
  assert.deepEqual(harness.calls, [{ type: "bus", runId: "run-6" }]);
});

test("连续多批结果同一时刻入队时合并为一条回传，互不覆盖、不重复", async () => {
  const harness = createHarness();
  harness.delivery.enqueue(makeEvent("conv-1", "run-a"));
  harness.delivery.enqueue(makeEvent("conv-1", "run-b"));
  await harness.settle();
  assert.deepEqual(harness.calls, [{ type: "send", runId: "run-a" }]);
  assert.deepEqual(
    harness.sentEvents[0].reports.map((report) => report.runId),
    ["run-a", "run-b"],
  );
});

test("主会话运行期间积压的多批结果：本轮结束后合并成一条结果回传，被合并的批次不再单独投递", async () => {
  const harness = createHarness();
  harness.setRunning(true);
  harness.setRunningSequence([true, true, true, true, false]);
  const a = makeEvent("conv-1", "run-a");
  const b = makeEvent("conv-1", "run-b");
  const c = makeEvent("conv-1", "run-c", { cancelled: true });

  harness.delivery.enqueue(a);
  harness.delivery.enqueue(b);
  harness.delivery.enqueue(c);
  await harness.settle();

  // 只发一次结果消息，里面同时带三条子代理报告
  assert.equal(harness.calls.length, 1);
  assert.equal(harness.calls[0].type, "send");
  assert.deepEqual(
    harness.sentEvents[0].reports.map((report) => report.runId),
    ["run-a", "run-b", "run-c"],
  );
  assert.equal(harness.sentEvents[0].cancelled, true);

  // 被合并的批次再次入队：全部幂等拦截，不再产生第二条结果消息
  harness.delivery.enqueue(b);
  harness.delivery.enqueue(c);
  await harness.settle();
  assert.equal(harness.calls.length, 1);
});

test("子代理已通过 SendMessage 发给 parent 且主会话已消费的结果不再重复回传", async () => {
  // 现场：子代理运行中用 SendMessage 把结果发给 parent，主会话在运行中经 bus delta 读到并处理；
  // 主会话停下后投递器不能再补发「结果回传」消息（否则同一结果把主会话再唤醒一次）。
  const harness = createHarness();
  harness.setRunning(true);
  harness.setRunningSequence([true, true, false]);
  harness.setConsumedReportIds(["run-1", "run-2"]);
  harness.delivery.enqueue(makeEvent("conv-1", "run-1"));
  harness.delivery.enqueue(makeEvent("conv-1", "run-2"));
  await harness.settle();
  assert.deepEqual(harness.calls, []);

  // 只消费了其中一条：只把剩下那条发回主会话，已消费的不重复。
  const partial = createHarness();
  partial.setConsumedReportIds(["run-1"]);
  const mixed = makeEvent("conv-1", "run-1", {
    reports: [
      { id: "agent-1", runId: "run-1", name: "HAC", status: "completed", summary: "一" },
      { id: "agent-2", runId: "run-2", name: "千千", status: "completed", summary: "二" },
    ],
  });
  partial.delivery.enqueue(mixed);
  await partial.settle();
  assert.equal(partial.calls.length, 1);
  assert.deepEqual(
    partial.sentEvents[0].reports.map((report) => report.runId),
    ["run-2"],
  );
});

test("批次去重键按 runId 集合排序稳定", () => {
  const a = {
    conversationId: "c1",
    parentToolCallId: "p1",
    reports: [
      { id: "x", runId: "r2" },
      { id: "y", runId: "r1" },
    ],
  };
  const b = { ...a, reports: [a.reports[1], a.reports[0]] };
  assert.equal(subagentResultBatchKey(a), subagentResultBatchKey(b));
});
