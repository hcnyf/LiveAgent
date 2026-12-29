import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function source(relative) {
  return readFileSync(new URL(relative, import.meta.url), "utf8");
}

test("parent prompts tell the main session not to pre-check MCP/tools before delegating", () => {
  const roster = source("../../src/lib/subagents/roster.ts");
  assert.match(roster, /DISPATCH CONTRACT \(host-enforced — single task uses this exact flat call\)/);
  assert.match(roster, /Agent\(\{ "role": "<one of:/);
  assert.match(roster, /For parallel jobs use the batch form/);
  assert.match(roster, /Do NOT pre-check tool\/MCP availability for a delegated job/);
  assert.match(roster, /do not call McpManager \(list\/tools\/test\/diagnose\) or ToolSearch/i);
  assert.match(roster, /subagent has its own tool registry \(including enabled MCP business tools\)/);

  const toolPrompt = source("../../src/lib/chat/runner/toolExecutionPrompt.ts");
  assert.match(toolPrompt, /Do NOT pre-check or enumerate MCP servers\/tools/);
  assert.match(toolPrompt, /Tool-availability pre-checks apply only to work you do yourself/);

  const agentTool = source("../../src/lib/subagents/agentTool.ts");
  assert.match(agentTool, /Do NOT pre-check or enumerate MCP servers\/tools/);
  assert.match(agentTool, /Do not pre-check or enumerate MCP servers\/tools before submitting the plan/);
});

test("subagent prompts state that the subagent owns tool selection", () => {
  const prompts = source("../../src/lib/subagents/prompts.ts");
  const matches = prompts.match(
    /You own tool selection for this job: built-in tools and all enabled MCP business tools are available directly in your toolset/g,
  );
  assert.equal(matches?.length, 2, "both worktree and readonly subagent prompts must say this");
});

test("McpManager steers away from preflight and explains missing server_id for action=tools", () => {
  const mcp = source("../../src/lib/tools/mcpManagerTools.ts");
  assert.match(mcp, /Do not call it to pre-check MCP availability before delegating to a subagent/);
  assert.match(mcp, /Do not inspect MCP servers before delegating: subagents receive enabled MCP business tools directly/);
});
