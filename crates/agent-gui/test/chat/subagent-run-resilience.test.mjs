import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

/**
 * 子代理运行的韧性：
 * - 「超出长度」要走与主会话同一套压缩重试，而不是直接失败；
 * - 工具一开跑就要把轮次/工具数落盘，否则面板在整轮期间一直显示 0；
 * - 后台结果不再因为主会话「超过 8s 还在说」而悄悄退化成总线消息。
 */

const loader = createTsModuleLoader();
const { AssistantResponseError } = loader.loadModule("src/lib/providers/runtime/overflow.ts");
const { runWithOverflowRecovery } = loader.loadModule(
  "src/lib/providers/runtime/overflowRecovery.ts",
);

function readSource(relative) {
  return readFileSync(new URL(relative, import.meta.url), "utf8");
}

function overflowError(message = "prompt is too long: 210000 tokens > 200000 maximum") {
  const assistant = {
    role: "assistant",
    content: [],
    api: "openai-completions",
    provider: "relay",
    model: "m",
    usage: { input: 210000, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 210000 },
    stopReason: "error",
    errorMessage: message,
    timestamp: 1,
  };
  return new AssistantResponseError(message, assistant);
}

test("a context overflow is compacted once and then retried", async () => {
  let attempts = 0;
  let compactions = 0;
  const result = await runWithOverflowRecovery({
    run: async () => {
      attempts += 1;
      if (attempts === 1) throw overflowError();
      return "ok";
    },
    compactForOverflow: async () => {
      compactions += 1;
      return true;
    },
  });
  assert.equal(result, "ok");
  assert.equal(attempts, 2, "overflow must be retried exactly once");
  assert.equal(compactions, 1);
});

test("a second overflow is rethrown instead of looping", async () => {
  let attempts = 0;
  const failure = overflowError();
  await assert.rejects(
    runWithOverflowRecovery({
      run: async () => {
        attempts += 1;
        throw failure;
      },
      compactForOverflow: async () => true,
    }),
    (error) => error === failure,
  );
  assert.equal(attempts, 2, "same input would overflow again; no endless retry");
});

test("a failed compaction surfaces the original overflow error", async () => {
  const failure = overflowError();
  await assert.rejects(
    runWithOverflowRecovery({
      run: async () => {
        throw failure;
      },
      compactForOverflow: async () => false,
    }),
    (error) => error === failure,
  );
});

test("non-overflow errors are never compacted", async () => {
  let compactions = 0;
  const failure = new Error("provider returned 500");
  await assert.rejects(
    runWithOverflowRecovery({
      run: async () => {
        throw failure;
      },
      compactForOverflow: async () => {
        compactions += 1;
        return true;
      },
    }),
    (error) => error === failure,
  );
  assert.equal(compactions, 0);
});

test("the subagent run recovers from context overflow instead of failing outright", () => {
  const run = readSource("../../src/lib/subagents/run.ts");
  assert.match(run, /runWithOverflowRecovery\(\{/);
  assert.match(run, /trigger: "overflow"/);
  // 续跑路径仍保留发送前压缩（新会话上下文很小，交给反应式恢复即可）。
  assert.match(run, /trigger: "pre-send"/);
  assert.match(run, /const runAssistantOnce = \(state: ConversationViewState\) =>/);
});

test("tool progress is persisted while the round is still running", () => {
  const run = readSource("../../src/lib/subagents/run.ts");
  assert.match(run, /const PROGRESS_PERSIST_MIN_INTERVAL_MS = 2_000;/);
  assert.match(run, /const persistProgress = \(\) => \{/);
  // 轮次开始与工具开始时都要补写，否则整轮期间面板都是 0。
  assert.match(run, /onTurnStart: \{?\(?round\)? => \{\s*rounds = Math\.max\(rounds, round\);\s*persistProgress\(\);/);
  assert.match(run, /onToolExecutionStart: \(\) => \{\s*toolCalls \+= 1;\s*persistProgress\(\);/);
  // 进度走轻量 IPC（只改 counters），不重写整段消息。
  assert.match(run, /void env\.store\s*\.touchRunProgress\(\{/);
  assert.match(run, /rounds,\s*toolCalls,/);
  // force 仍用于压缩后的状态替换（消息数可能没变，但分段变了）。
  assert.match(run, /!options\?\.force &&/);
  assert.match(run, /schedulePersist\("running", baseState, \{ force: true \}\)/);
});

test("background results wait for the running turn instead of dropping into the bus", () => {
  const source = readSource("../../src/lib/subagents/resultDelivery.ts");
  assert.match(source, /SUBAGENT_RESULT_TURN_WAIT_MS = 10 \* 60_000;/);
  assert.match(source, /now\(\) \+ SUBAGENT_RESULT_TURN_WAIT_MS/);
  // 等待期间用户切走：只写一次总线（不挂起补发，避免回来后同一结果被二次投递）。
  assert.match(
    source,
    /deps\.getCurrentConversationId\(\) !== current\.conversationId[\s\S]{0,160}await deps\.deliverViaBus\(current\);\s*return;/,
  );
});
