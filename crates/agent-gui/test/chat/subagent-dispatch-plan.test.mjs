import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const { normalizeDispatchPlan } = loader.loadModule("src/lib/subagents/dispatchPlan.ts");

function role(overrides) {
  return {
    id: overrides.id,
    name: overrides.name,
    description: "",
    strengths: overrides.strengths ?? [],
    prompt: "",
    followSessionModel: true,
    providerId: "",
    model: "",
    mode: "readonly",
    enabled: overrides.enabled ?? true,
  };
}

const frontend = role({ id: "frontend", name: "大肥鱼", strengths: ["前端", "React"] });
const backend = role({ id: "backend", name: "老陈", strengths: ["后端", "数据库", "API"] });

test("a two-stream project plan is split into one parallel wave and ordered correctly", () => {
  const result = normalizeDispatchPlan(
    {
      tasks: [
        { key: "api", title: "后端接口", prompt: "实现用户登录接口 API", role: "老陈" },
        { key: "page", title: "前端页面", prompt: "实现登录页 React 组件", role: "大肥鱼" },
      ],
    },
    { roles: [frontend, backend] },
  );
  assert.equal(result.ok, true);
  assert.equal(result.plan.waves.length, 1);
  assert.deepEqual(
    result.plan.tasks.map((task) => task.roleId),
    ["backend", "frontend"],
  );
  // 默认不自动合并：改动留在候选工作树里等复核。
  assert.ok(result.plan.tasks.every((task) => task.applyPolicy === "none"));
  assert.ok(result.plan.tasks.every((task) => task.mode === "worktree"));
});

test("dependencies become sequential waves and keep upstream order", () => {
  const result = normalizeDispatchPlan(
    {
      tasks: [
        { key: "api", prompt: "写接口", role: "老陈" },
        { key: "page", prompt: "写页面", role: "大肥鱼", depends_on: ["api"] },
        { key: "docs", prompt: "整理需求文档", role: "大肥鱼" },
      ],
    },
    { roles: [frontend, backend] },
  );
  assert.equal(result.ok, true);
  assert.deepEqual(
    result.plan.waves.map((wave) => wave.map((task) => task.key)),
    [["api", "docs"], ["page"]],
  );
});

test("unknown roles, duplicate keys, missing deps and cycles are rejected", () => {
  const unknownRole = normalizeDispatchPlan(
    { tasks: [{ key: "a", prompt: "x", role: "不存在" }] },
    { roles: [frontend] },
  );
  assert.equal(unknownRole.ok, false);
  assert.match(unknownRole.issues.join("\n"), /does not match an enabled role/);

  const duplicate = normalizeDispatchPlan(
    {
      tasks: [
        { key: "a", prompt: "x" },
        { key: "a", prompt: "y" },
      ],
    },
    { roles: [frontend] },
  );
  assert.equal(duplicate.ok, false);
  assert.match(duplicate.issues.join("\n"), /duplicated/);

  const missingDep = normalizeDispatchPlan(
    { tasks: [{ key: "a", prompt: "x", role: "大肥鱼", depends_on: ["nope"] }] },
    { roles: [frontend] },
  );
  assert.equal(missingDep.ok, false);
  assert.match(missingDep.issues.join("\n"), /unknown task/);

  const cycle = normalizeDispatchPlan(
    {
      tasks: [
        { key: "a", prompt: "x", role: "大肥鱼", depends_on: ["b"] },
        { key: "b", prompt: "y", role: "大肥鱼", depends_on: ["a"] },
      ],
    },
    { roles: [frontend] },
  );
  assert.equal(cycle.ok, false);
  assert.match(cycle.issues.join("\n"), /cycle/);
});

test("roles fall back to strength matching and reject unassigned tasks (hard rule)", () => {
  const matched = normalizeDispatchPlan(
    { tasks: [{ key: "fe", prompt: "把 React 前端页面改一下" }] },
    { roles: [frontend, backend] },
  );
  assert.equal(matched.ok, true);
  assert.equal(matched.plan.tasks[0].roleId, "frontend");

  const unassigned = normalizeDispatchPlan(
    { tasks: [{ key: "misc", prompt: "整理一下需求清单" }] },
    { roles: [frontend, backend] },
  );
  assert.equal(unassigned.ok, false);
  assert.match(unassigned.issues.join("\n"), /role is required/);

  // 没配角色表时不强制角色（自由派发保持可用）。
  const noRoles = normalizeDispatchPlan(
    { tasks: [{ key: "misc", prompt: "整理一下需求清单" }] },
    { roles: [] },
  );
  assert.equal(noRoles.ok, true);
  assert.equal(noRoles.plan.tasks[0].roleId, undefined);
});

test("a missing task role falls back to the role named in the latest user message", () => {
  const result = normalizeDispatchPlan(
    { tasks: [{ key: "misc", prompt: "整理一下需求清单" }] },
    { roles: [frontend, backend], userRequest: "大肥鱼帮我整理一下需求清单" },
  );
  assert.equal(result.ok, true, result.issues?.join("\n"));
  assert.equal(result.plan.tasks[0].roleId, "frontend");
});

test("plan mode forces readonly and rejects worktree tasks", () => {
  const forced = normalizeDispatchPlan(
    { tasks: [{ key: "a", prompt: "调研", role: "大肥鱼", mode: "readonly" }] },
    { roles: [frontend], forceReadonly: true },
  );
  assert.equal(forced.ok, true);
  assert.equal(forced.plan.tasks[0].mode, "readonly");

  const rejected = normalizeDispatchPlan(
    { tasks: [{ key: "a", prompt: "改代码", role: "大肥鱼", mode: "worktree" }] },
    { roles: [frontend], forceReadonly: true },
  );
  assert.equal(rejected.ok, false);
  assert.match(rejected.issues.join("\n"), /plan mode/);
});

test("explicit apply policy requires allowed output paths", () => {
  const missing = normalizeDispatchPlan(
    { tasks: [{ key: "a", prompt: "x", role: "大肥鱼", apply_policy: "explicit" }] },
    { roles: [frontend] },
  );
  assert.equal(missing.ok, false);
  assert.match(missing.issues.join("\n"), /allowed_output_paths/);

  const ok = normalizeDispatchPlan(
    {
      tasks: [
        {
          key: "a",
          prompt: "x",
          role: "大肥鱼",
          apply_policy: "explicit",
          allowed_output_paths: ["src/**"],
        },
      ],
    },
    { roles: [frontend] },
  );
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.plan.tasks[0].allowedOutputPaths, ["src/**"]);
});

test("Dispatch is wired to internal waves and delegate-only mode removes write tools", () => {
  const tool = readFileSync(new URL("../../src/lib/subagents/agentTool.ts", import.meta.url), "utf8");
  assert.match(tool, /DISPATCH_TOOL_NAME/);
  assert.match(tool, /internalSubagentBatch: !isFinal/);
  assert.match(tool, /onBackgroundBatchSettled/);

  const chat = readFileSync(new URL("../../src/pages/ChatPage.tsx", import.meta.url), "utf8");
  assert.match(chat, /subagentResultDelivery\.enqueue\(event\)/);
  const delivery = readFileSync(
    new URL("../../src/lib/subagents/resultDelivery.ts", import.meta.url),
    "utf8",
  );
  // 中间波次不写总线、不续跑。
  assert.match(delivery, /if \(event\.internal\) return;/);

  const turn = readFileSync(
    new URL("../../src/pages/chat/turns/runAgentConversationTurn.ts", import.meta.url),
    "utf8",
  );
  assert.match(turn, /DELEGATE_ONLY_BLOCKED_TOOLS = new Set\(\["Write", "Edit", "Delete"\]\)/);
  assert.match(turn, /effectiveTools/);
  assert.match(turn, /delegateOnlyMode === true/);
});
