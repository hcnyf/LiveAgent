import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const { MAX_INHERITED_RULES_CHARS, buildInheritedRulesSection } = loader.loadModule(
  "src/lib/subagents/inheritedRules.ts",
);
const { buildSubagentSystemPrompt } = loader.loadModule("src/lib/subagents/prompts.ts");

function spec(overrides = {}) {
  return {
    id: "scout-1",
    prompt: "查一下今天的科技新闻",
    mode: "readonly",
    applyPolicy: "none",
    allowedOutputPaths: [],
    resume: true,
    retainWorktree: false,
    ...overrides,
  };
}

function identity(overrides = {}) {
  return {
    parentConversationId: "conv-1",
    agentId: "scout-1",
    name: "档案管理员",
    role: "scout",
    identityPrompt: "",
    lastMode: "readonly",
    createdAt: 1,
    updatedAt: 1,
    ...overrides,
  };
}

test("no parent rules means no injected section", () => {
  assert.equal(buildInheritedRulesSection(undefined), "");
  assert.equal(buildInheritedRulesSection(""), "");
  assert.equal(buildInheritedRulesSection("   \n  "), "");
});

test("the section carries the rules plus the subagent-only caveats", () => {
  const section = buildInheritedRulesSection("## 网络检索路由\n先 fetch 再 Exa。");
  assert.match(section, /^Parent rules inherited:/);
  assert.match(section, /## 网络检索路由/);
  assert.match(section, /先 fetch 再 Exa。/);
  // 这份规则是给主会话写的：必须点明哪些条款对子代理不适用，否则它会试着
  // 「向用户提问」「再派一层子代理」。
  assert.match(section, /report to the parent agent rather than the end user/i);
  assert.match(section, /do not delegate further/i);
  assert.match(section, /out of scope/i);
});

test("oversized rule text is clipped deterministically", () => {
  const huge = "规则".repeat(MAX_INHERITED_RULES_CHARS);
  const section = buildInheritedRulesSection(huge);
  assert.match(section, /rules truncated/);
  // 文章预算之外只剩前言与截断提示，不能把整本手册灌进每个子代理。
  assert.ok(section.length < MAX_INHERITED_RULES_CHARS + 1_200, String(section.length));
  assert.equal(section, buildInheritedRulesSection(huge));
});

test("the subagent prompt renders inherited rules before the report format", () => {
  const rules = "NETWORK-RULES-MARKER: 同一任务最多检索 3 次。";
  const base = buildSubagentSystemPrompt({ spec: spec(), identity: identity() });
  const withRules = buildSubagentSystemPrompt({
    spec: spec(),
    identity: identity(),
    inheritedRules: rules,
  });
  assert.doesNotMatch(base, /NETWORK-RULES-MARKER/);
  assert.match(withRules, /NETWORK-RULES-MARKER/);
  // 顺序：先边界与规则，后交付格式。
  assert.ok(
    withRules.indexOf("NETWORK-RULES-MARKER") < withRules.indexOf("Final report format:"),
    withRules,
  );
  // 同样是纯函数：同样输入恒等，不破坏 system prompt 前缀缓存。
  assert.equal(
    withRules,
    buildSubagentSystemPrompt({ spec: spec(), identity: identity(), inheritedRules: rules }),
  );
});

test("the host wires the parent rules through every hop to the subagent prompt", () => {
  // 回归点：这条链任何一环漏传，规则下传就静默失效——主会话以为规范已经跟着
  // 任务走了，子代理却什么都没收到。
  const hops = [
    [
      "../../src/pages/chat/runtime/useSendChatTurn.ts",
      /agentRulesPrompt:\s*effectiveAgentPrompt/,
    ],
    [
      "../../src/pages/chat/turns/runAgentConversationTurn.ts",
      /inheritedRules:\s*agentRulesPrompt/,
    ],
    ["../../src/lib/tools/builtinRegistry.ts", /inheritedRules:\s*subagentRuntime\.inheritedRules/],
    ["../../src/lib/subagents/agentTool.ts", /inheritedRules:\s*params\.inheritedRules/],
    ["../../src/lib/subagents/run.ts", /inheritedRules:\s*request\.inheritedRules/],
  ];
  for (const [relative, pattern] of hops) {
    const source = readFileSync(new URL(relative, import.meta.url), "utf8");
    assert.match(source, pattern, `${relative} must pass the inherited rules on`);
  }
});
