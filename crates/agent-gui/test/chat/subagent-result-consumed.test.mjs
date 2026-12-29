import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const {
  noteParentBusConsumed,
  getParentBusConsumedSeq,
  resetParentBusConsumedSeqForTests,
} = loader.loadModule("src/lib/subagents/parentBusConsumption.ts");

test("parent bus consumption cursor is monotonic per conversation", () => {
  resetParentBusConsumedSeqForTests();
  assert.equal(getParentBusConsumedSeq("conv-a"), 0);
  noteParentBusConsumed("conv-a", 3);
  assert.equal(getParentBusConsumedSeq("conv-a"), 3);
  // 迟到的旧游标不能回退。
  noteParentBusConsumed("conv-a", 2);
  assert.equal(getParentBusConsumedSeq("conv-a"), 3);
  noteParentBusConsumed("conv-a", 5);
  assert.equal(getParentBusConsumedSeq("conv-a"), 5);
  assert.equal(getParentBusConsumedSeq("conv-b"), 0);
  resetParentBusConsumedSeqForTests();
});

test("host tracks consumed parent bus messages and feeds them to result delivery", () => {
  const turn = readFileSync(
    new URL("../../src/pages/chat/turns/runAgentConversationTurn.ts", import.meta.url),
    "utf8",
  );
  assert.match(turn, /noteParentBusConsumed\(conversationId, renderedBusSeq\)/);
  const chat = readFileSync(new URL("../../src/pages/ChatPage.tsx", import.meta.url), "utf8");
  assert.match(chat, /getConsumedReportIds:/);
  assert.match(chat, /getParentBusConsumedSeq\(event\.conversationId\)/);
  assert.match(chat, /message\.recipientId !== SUBAGENT_PARENT_ID/);
  assert.match(chat, /message\.channel !== "direct"/);
});
