import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function readSource(relative) {
  return readFileSync(new URL(relative, import.meta.url), "utf8");
}

test("the background tasks panel lists running subagents and opens their detail", () => {
  const panel = readSource("../../../agent-ui/src/components/project-tools/BackgroundTasksPanel.tsx");
  // 可展开的列表 + 加载态。
  assert.match(panel, /data-subagent-task-list=""/);
  assert.match(panel, /aria-expanded=\{subagentsOpen\}/);
  assert.match(panel, /projectTools\.bgTaskSubagentsLoading/);
  // 点一行 = 打开右侧 dock 的子代理详情。
  assert.match(panel, /subagentDetailActions\.open\(\{/);
  assert.match(panel, /useBackgroundSubagentTasks\(\)/);
});

test("background task text stays selectable and copyable", () => {
  const panel = readSource("../../../agent-ui/src/components/project-tools/BackgroundTasksPanel.tsx");
  // 桌面外壳全局 user-select:none，面板必须自己重新打开，否则命令/PID/路径/子代理名
  // 一个字符都选不中。
  assert.match(panel, /flex h-full min-h-0 select-text flex-col/);
  // 行不能是 <button>：浏览器 UA 让按钮内的文字永远选不中。role=button 保留键盘可达，
  // 且拖选文本后不触发「打开详情」。
  assert.match(panel, /role="button"/);
  assert.match(panel, /data-subagent-task-row=""/);
  assert.match(panel, /event\.currentTarget\.contains\(selection\.anchorNode\)/);

  // 同源缺陷：子代理详情面板也是只读文本，同样要能选中复制。
  const transcript = readSource(
    "../../../agent-ui/src/components/project-tools/SubagentTranscriptPanel.tsx",
  );
  assert.match(transcript, /flex min-h-0 flex-1 select-text flex-col/);
});

test("the desktop adapter derives the task list from the live run store", () => {
  const adapter = readSource("../../src/agent-ui-adapters/assistantBubble.ts");
  assert.match(adapter, /export function useBackgroundSubagentTasks\(\)/);
  // 只列「当前批次里仍在 running」的运行，名字/角色来自身份表。
  assert.match(adapter, /activeCalls\.has\(run\.parentToolCallId\) \|\| run\.status !== "running"/);
  assert.match(adapter, /store\.getIdentity\(run\.agentId\)/);
  assert.match(adapter, /open: \(target: SubagentDetailTarget\) => openSubagentDetailTab\(target\)/);
});

test("the web adapter keeps the same contract with an empty list", () => {
  const adapter = readSource("../../../agent-gateway/web/src/agent-ui-adapters/assistantBubble.ts");
  assert.match(adapter, /export function useBackgroundSubagentTasks\(\)/);
  assert.match(adapter, /EMPTY_BACKGROUND_SUBAGENT_TASKS/);
  assert.match(adapter, /open: \(_target: SubagentDetailTarget\) => \{\}/);
});
