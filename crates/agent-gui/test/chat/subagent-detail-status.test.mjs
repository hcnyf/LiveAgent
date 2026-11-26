import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const detail = loader.loadModule("src/lib/subagents/detailTranscript.ts");
const { setSubagentRunDetailSource } = loader.loadModule("src/lib/subagents/liveRunDetail.ts");
const { EMPTY_SUBAGENT_TRANSCRIPT_VIEW } = loader.loadModule(
  "@liveagent/ui/lib/subagents/transcript.ts",
);

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test("the empty transcript view never claims the run is active", () => {
  // 回归点：这条常量以前写的是 status="running"，于是「取不到运行态」在侧边栏
  // 表现成「执行中」并一直转圈——运行明明失败了也照样转。
  assert.equal(EMPTY_SUBAGENT_TRANSCRIPT_VIEW.status, "");
});

test("a run missing from the store settles as unknown, not running", async () => {
  const store = {
    ready: async () => {},
    latestRunsByAgent: () => new Map(),
    findRunSummary: () => undefined,
    loadRunState: async () => null,
  };
  setSubagentRunDetailSource(() => store);
  detail.trackSubagentTranscript({
    key: "tab-1",
    parentToolCallId: "call-missing",
    agentIndex: 0,
    active: false,
  });
  // 首次渲染是 loading；ready 之后仍找不到摘要就必须收敛，不能停在 loading。
  await wait(30);
  const state = detail.getSubagentTranscriptState("tab-1");
  assert.equal(state.status, "");
  assert.equal(state.loading, false);
  detail.untrackSubagentTranscript("tab-1");
  setSubagentRunDetailSource(null);
});

test("only an explicit running status counts as active", () => {
  const panel = readFileSync(
    new URL(
      "../../../agent-ui/src/components/project-tools/SubagentTranscriptPanel.tsx",
      import.meta.url,
    ),
    "utf8",
  );
  assert.match(panel, /return status === "running"/);
  assert.match(panel, /subagentStatusUnknown/);

  const gate = readFileSync(
    new URL("../../src/lib/subagents/detailTranscript.ts", import.meta.url),
    "utf8",
  );
  assert.match(gate, /return status === "running"/);
  // 找不到摘要时必须把 loading 收敛，并停掉轮询。
  assert.match(gate, /loading: false/);
  assert.match(gate, /stopPolling\(key\)/);
});
