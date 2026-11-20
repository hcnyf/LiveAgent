import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

// 会话级记忆开关存在 ConversationRuntimeEntry 里，而这个 entry 会被多处
// 「从可见状态重建」整体替换。工厂是白名单，漏字段就等于静默把用户的开关
// 重置成工作空间默认值 —— 这正是 1.3.69 的回归。这里把三条不变量钉住：
// 1. 工厂保留 memoryEnabled（false 与 undefined 必须可区分）；
// 2. 把已有 entry 再喂回工厂（重建路径）仍然保留；
// 3. 两处重建点都必须显式带上 cached.memoryEnabled。
const loader = createTsModuleLoader({
  mocks: { "@tauri-apps/api/core": { invoke: async () => ({}) } },
});
const { createConversationRuntimeEntry } = loader.loadModule(
  "src/pages/chat/runtime/chatPageRuntime.ts",
);
const { createConversationStateFromContext } = loader.loadModule(
  "src/lib/chat/conversation/conversationState.ts",
);

test("runtime entry factory keeps the session memory override", () => {
  const state = createConversationStateFromContext({ tools: [], messages: [] });

  const disabled = createConversationRuntimeEntry({
    state,
    sessionId: "c1",
    createdAt: 1,
    memoryEnabled: false,
  });
  assert.equal(disabled.memoryEnabled, false);

  // 未设置时必须保持 undefined：undefined = 跟随工作空间默认值。
  // 落成 true 会让"工作空间关、会话开"的覆盖也失效。
  const followWorkspace = createConversationRuntimeEntry({
    state,
    sessionId: "c1",
    createdAt: 1,
  });
  assert.equal(followWorkspace.memoryEnabled, undefined);

  // 重建路径：把已有 entry 再喂回工厂（白名单工厂最容易在这里丢字段）。
  const rebuilt = createConversationRuntimeEntry(disabled);
  assert.equal(rebuilt.memoryEnabled, false);
});

test("session memory override is persisted on the conversation record", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const historyClient = read("../../src/lib/chat/history/chatHistory.ts");
  const historyActions = read("../../src/pages/chat/history/useConversationHistoryActions.ts");
  const gateway = read("../../src/pages/chat/gateway/useGatewayBridgeReadiness.ts");
  const chatPage = read("../../src/pages/ChatPage.tsx");

  // 前端类型与命令：`null` 表示"跟随工作空间"，所以不能收窄成 boolean。
  assert.match(historyClient, /memoryEnabled\?: boolean \| null;/);
  assert.match(historyClient, /export async function setChatHistoryMemoryEnabled\(/);
  assert.match(historyClient, /"chat_history_set_memory_enabled"/);

  // 水合：缓存实时值优先，其次回落持久化值（重启后只剩后者）。
  assert.match(historyActions, /record\.conversation\.memoryEnabled/);
  assert.match(gateway, /summary\.memoryEnabled/);

  // 切换时既要更新运行期 entry，也要落库。
  assert.match(chatPage, /setChatHistoryMemoryEnabled\(conversationId, next\)/);
});

test("branch and upsert keep the persisted memory override", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const branch = read("../../src-tauri/src/commands/history/chat_history/branch.rs");
  const segments = read("../../src-tauri/src/commands/history/chat_history/segments.rs");

  // 分支继承：新会话必须带上源会话的开关，否则会静默回到工作空间默认值。
  assert.match(branch, /memory_enabled: source\.memory_enabled/);

  // 普通消息持久化也会 upsert 主表：必须 COALESCE 保住已有值，
  // 否则每发一条消息就把会话开关重置成 NULL。
  assert.match(
    segments,
    /memory_enabled = COALESCE\(excluded\.memory_enabled, chatHistory\.memory_enabled\)/,
  );
});

test("every visible-state rebuild carries the session memory override", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8");
  const storeSource = read("../../src/pages/chat/hooks/useChatPageRuntimeStore.ts");
  const historySource = read("../../src/pages/chat/history/useConversationHistoryActions.ts");
  const gatewaySource = read("../../src/pages/chat/gateway/useGatewayBridgeReadiness.ts");

  // buildRuntimeEntryFromVisibleState + write-back effect：切走会话/离开页面时重建。
  const carried = storeSource.match(/memoryEnabled: cached\?\.memoryEnabled/g) ?? [];
  assert.ok(carried.length >= 2, "两处重建都要带上 memoryEnabled");

  // 历史水合重建（打开/切回会话时）：缓存实时值优先，其次持久化值。
  const historyCarried =
    historySource.match(
      /memoryEnabled:\s*conversationRuntimeCacheRef\.current\.get\(id\)\?\.memoryEnabled/g,
    ) ?? [];
  assert.ok(historyCarried.length >= 2, "历史水合的两条路径都要继承 memoryEnabled");

  // 网关侧安装历史运行时同理。
  assert.match(gatewaySource, /memoryEnabled: cached\?\.memoryEnabled/);
});
