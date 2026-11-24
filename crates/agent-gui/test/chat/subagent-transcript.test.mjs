import assert from "node:assert/strict";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const { buildSubagentTranscript } = loader.loadModule("@liveagent/ui/lib/subagents/transcript.ts");

test("transcript keeps full text, thinking and tool results", () => {
  const { steps } = buildSubagentTranscript([
    { role: "user", content: [{ type: "text", text: "任务" }] },
    {
      role: "assistant",
      content: [
        { type: "thinking", thinking: "先看目录" },
        { type: "text", text: "我先列一下文件。" },
        { type: "toolCall", id: "c1", name: "Bash", arguments: { command: "ls" } },
      ],
      usage: { input: 1200, output: 300 },
    },
    {
      role: "toolResult",
      toolCallId: "c1",
      isError: false,
      content: [{ type: "text", text: "a.ts\nb.ts" }],
    },
  ]);

  assert.equal(steps.length, 1);
  assert.equal(steps[0].thinking, "先看目录");
  assert.equal(steps[0].text, "我先列一下文件。");
  assert.equal(steps[0].tools[0].name, "Bash");
  assert.deepEqual(steps[0].tools[0].args, { command: "ls" });
  // 与卡片摘要不同：工具返回原样保留，不截断。
  assert.equal(steps[0].tools[0].result, "a.ts\nb.ts");
  assert.equal(steps[0].tools[0].isError, false);
});

test("transcript marks failed tools and keeps the last usage", () => {
  const { steps, usage } = buildSubagentTranscript([
    {
      role: "assistant",
      content: [{ type: "toolCall", id: "c1", name: "Read", arguments: '{"path":"x"}' }],
      usage: { input: 10, output: 2 },
    },
    { role: "toolResult", toolCallId: "c1", isError: true, content: "boom" },
    { role: "assistant", content: [{ type: "text", text: "失败" }], usage: { input: 30, output: 8 } },
  ]);

  assert.equal(steps[0].tools[0].isError, true);
  assert.equal(steps[0].tools[0].result, "boom");
  // 字符串参数也会解析成对象，折叠区展示更直观。
  assert.deepEqual(steps[0].tools[0].args, { path: "x" });
  assert.deepEqual(usage, { input: 30, output: 8 });
});

test("transcript tolerates malformed payloads", () => {
  assert.deepEqual(buildSubagentTranscript(null).steps, []);
  assert.deepEqual(buildSubagentTranscript([null, 1, "x", {}]).steps, []);
  // 没有 id 的 toolCall 仍然保留（用步骤内序号兜底 key）。
  const { steps } = buildSubagentTranscript([
    { role: "assistant", content: [{ type: "toolCall", name: "Bash", arguments: {} }] },
  ]);
  assert.equal(steps.length, 1);
  assert.equal(steps[0].tools[0].name, "Bash");
});
