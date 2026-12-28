import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

// 回归：后台子代理在宿主回合结束后才 emit 卡片（emitToolResult 等），其闭包里的
// currentRound 是旧回合的轮次号（如 1）。若这些迟到事件继续写进全局 liveTranscript，
// 会被 round 数字匹配进下一个正在进行的回合（它也有 round 1），于是旧回合历史里
// 有一张卡、新回合 live 里又冒一张同 id 的卡——点开都是同一个子代理详情。

const rootDir = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const llmModulePath = path.join(rootDir, "src/lib/providers/llm.ts");
const proxyModulePath = "@liveagent/ui/lib/providers/proxy";
const powerActivityModulePath = path.join(rootDir, "src/lib/system/powerActivity.ts");

function createUsage() {
  return {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

function createAssistant(content, stopReason = "stop") {
  return {
    role: "assistant",
    content,
    api: "openai-responses",
    provider: "openai",
    model: "gpt-5",
    usage: createUsage(),
    stopReason,
    timestamp: Date.now(),
  };
}

function createStream(assistant) {
  const events = [{ type: "start", partial: { ...assistant, content: [] } }];
  assistant.content.forEach((block, contentIndex) => {
    if (block.type === "text") {
      events.push(
        { type: "text_start", contentIndex, partial: assistant },
        { type: "text_delta", contentIndex, delta: block.text, partial: assistant },
        { type: "text_end", contentIndex, content: block.text, partial: assistant },
      );
    } else if (block.type === "toolCall") {
      events.push(
        { type: "toolcall_start", contentIndex, partial: assistant },
        { type: "toolcall_end", contentIndex, toolCall: block, partial: assistant },
      );
    }
  });
  events.push({
    type: assistant.stopReason === "error" ? "error" : "done",
    reason: assistant.stopReason,
    message: assistant,
  });
  return {
    async *[Symbol.asyncIterator]() {
      yield* events;
    },
    async result() {
      return assistant;
    },
  };
}

const streamQueue = [];
const llmMock = {
  async prepareProviderRequest(_providerId, runtime) {
    return {
      baseUrl: runtime.baseUrl.trim(),
      headers: { Authorization: `Bearer ${runtime.apiKey}` },
    };
  },
  buildAnthropicAuthHeaders: (apiKey) => ({ "x-api-key": apiKey }),
  buildOpenAIAuthHeaders: (apiKey) => ({ Authorization: `Bearer ${apiKey}` }),
  describeAnthropicCacheShape: () => ({ cacheRetention: "none" }),
  describeCodexCacheShape: () => ({ cacheRetention: "none" }),
  buildProviderRequestMetadata: () => ({}),
  createModelFromConfig: (providerId, modelId, baseUrl) => ({
    id: modelId,
    name: modelId,
    api: "openai-responses",
    provider: providerId,
    baseUrl,
    reasoning: true,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: 128000,
    maxTokens: 4096,
  }),
  normalizeErrorMessage: (value, fallback = "Request failed") =>
    typeof value === "string" && value.trim() ? value.trim() : fallback,
  resolveProviderCacheRetention: () => "none",
  describeProviderCacheShape: () => ({ cacheRetention: "none" }),
  toSimpleStreamReasoning: (value) => (value && value !== "off" ? value : undefined),
  createStreamingTextReconciler: () => ({
    appendDelta: (_key, delta) => delta,
    reconcileFinalText: () => "",
  }),
  llm: {
    stream() {
      const assistant = streamQueue.shift();
      if (!assistant) throw new Error("no fake stream queued");
      return createStream(assistant);
    },
  },
};

const loader = createTsModuleLoader({
  mocks: {
    [llmModulePath]: llmMock,
    [proxyModulePath]: {
      async prepareProxyRequest(_providerId, baseUrl) {
        return { baseUrl, headers: {} };
      },
    },
    [powerActivityModulePath]: {
      async withPowerActivity(_scope, _reason, run) {
        return run();
      },
    },
  },
});

const { runAssistantWithTools } = loader.loadModule("src/lib/chat/runner/agentRunner.ts");

test("a background emit fired after the turn finishes is ignored and never reaches a later turn's live view", async () => {
  streamQueue.length = 0;
  // Turn 1：模型调用后台 Agent 工具（工具立即返回 receipt，子代理还在后台跑）；
  // Turn 2：模型直接给出最终回答，run 结束。
  const parentCall = {
    type: "toolCall",
    id: "call-parent",
    name: "Agent",
    arguments: { background: true },
  };
  streamQueue.push(createAssistant([parentCall], "toolUse"));
  streamQueue.push(createAssistant([{ type: "text", text: "已派出，后台跑着" }], "stop"));

  const seenToolResults = [];
  const seenToolCalls = [];
  let capturedContext = null;

  await runAssistantWithTools({
    providerId: "codex",
    model: "gpt-5",
    runtime: {
      baseUrl: "https://api.example.test/v1",
      apiKey: "test-key",
      requestFormat: "openai-responses",
    },
    context: {
      systemPrompt: "system",
      messages: [{ role: "user", content: "派个子代理", timestamp: 1 }],
      tools: [{ name: "Agent", description: "Agent", parameters: { type: "object", properties: {} } }],
    },
    workdir: process.cwd(),
    tools: [{ name: "Agent", description: "Agent", parameters: { type: "object", properties: {} } }],
    async executeToolCall(toolCall, _signal, context) {
      if (toolCall.name === "Agent") {
        capturedContext = context;
        // 子代理在回合运行期间 emit 开始卡（允许）
        context?.emitToolCall?.({
          type: "toolCall",
          id: "call-parent:agent:1",
          name: "Agent",
          arguments: { subagent_card: true, parent_tool_call_id: "call-parent", index: 1 },
        });
      }
      return {
        role: "toolResult",
        toolCallId: toolCall.id,
        toolName: toolCall.name,
        content: [{ type: "text", text: "dispatched" }],
        details: {},
        isError: false,
        timestamp: Date.now(),
      };
    },
    onTextDelta() {},
    onToolCall(toolCall) {
      seenToolCalls.push(toolCall.id);
    },
    onToolResult(toolCall) {
      seenToolResults.push(toolCall.id);
    },
  });

  // 此时回合已结束（下一个回合即将开始）。后台子代理这时才完成并 emit 结果卡：
  // 不能再触发宿主的 onToolResult / onToolCall（否则会被塞入下一回合 round 1）。
  seenToolResults.length = 0;
  seenToolCalls.length = 0;

  assert.ok(capturedContext, "parent tool must have run");
  capturedContext.emitToolCall?.({
    type: "toolCall",
    id: "call-parent:agent:1",
    name: "Agent",
    arguments: { subagent_card: true },
  });
  capturedContext.emitToolExecutionStart?.({
    type: "toolCall",
    id: "call-parent:agent:1",
    name: "Agent",
    arguments: { subagent_card: true },
  });
  capturedContext.emitToolResult?.(
    {
      type: "toolCall",
      id: "call-parent:agent:1",
      name: "Agent",
      arguments: { subagent_card: true },
    },
    {
      role: "toolResult",
      toolCallId: "call-parent:agent:1",
      toolName: "Agent",
      content: [{ type: "text", text: "done" }],
      details: {},
      isError: false,
      timestamp: Date.now(),
    },
  );

  assert.deepEqual(seenToolCalls, []);
  assert.deepEqual(seenToolResults, []);
});
