import assert from "node:assert/strict";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

// 共享转录层（桌面端与 WebUI 共用）里的子代理占位卡去重。
const loader = createTsModuleLoader();
const uiMessages = loader.loadModule("@liveagent/ui/lib/chat/uiMessages.ts");

const parentToolCall = (id) => ({
  type: "toolCall",
  id,
  name: "Agent",
  arguments: {
    background: true,
    agents: [{ id: "scout-1", prompt: "查一下天气", name: "档案管理员", mode: "readonly" }],
  },
});

const liveRound = () => ({
  round: 1,
  blocks: [],
  key: "live-1",
  runningToolCallIds: [],
  thinkingOpen: false,
});

test("a placeholder keyed by an empty parent id is replaced once the real parent id arrives", () => {
  // pi-ai 在首个 tool-call chunk 没带 id 时先建 id="" 的块，后续 chunk 才补上真实 id
  // （openai-completions：block.id 先为空，拿到 id 后再回填）。占位卡 id 含父调用 id，
  // 于是空 id 阶段会先落一张 `:agent:1`，真实 id 到了再落一张 `call-real:agent:1` ——
  // 不清理就是同一个子代理显示两张一模一样的卡，点哪张都打开同一个详情。
  let round = uiMessages.upsertToolCallToRound(liveRound(), parentToolCall(""));
  assert.deepEqual(
    uiMessages.getRoundToolTrace(round).map((item) => item.toolCall.id),
    [":agent:1"],
  );

  round = uiMessages.upsertToolCallToRound(round, parentToolCall("call-real"));
  assert.deepEqual(
    uiMessages.getRoundToolTrace(round).map((item) => item.toolCall.id),
    ["call-real:agent:1"],
  );
});

test("clearing empty-parent placeholders leaves sibling Agent calls untouched", () => {
  let round = uiMessages.upsertToolCallToRound(liveRound(), parentToolCall(""));
  round = uiMessages.upsertToolCallToRound(round, parentToolCall("call-real"));
  round = uiMessages.upsertToolCallToRound(round, {
    type: "toolCall",
    id: "call-other",
    name: "Agent",
    arguments: { agents: [{ id: "scout-2", prompt: "查天气", name: "另一个" }] },
  });
  assert.deepEqual(
    uiMessages.getRoundToolTrace(round).map((item) => item.toolCall.id),
    ["call-real:agent:1", "call-other:agent:1"],
  );
});
