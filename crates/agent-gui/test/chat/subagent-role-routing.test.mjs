import assert from "node:assert/strict";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const { resolveRoleRef, resolveSubagentRole, routeRoleByStrengths } = loader.loadModule("src/lib/subagents/roleRouting.ts");
const { buildRolesIdentitySection } = loader.loadModule("src/lib/subagents/roster.ts");

function role(overrides) {
  return {
    id: overrides.id,
    name: overrides.name,
    description: overrides.description ?? "",
    strengths: overrides.strengths ?? [],
    prompt: "",
    followSessionModel: true,
    providerId: "",
    model: "",
    mode: "readonly",
    enabled: overrides.enabled ?? true,
  };
}

const frontend = role({ id: "frontend", name: "大肥鱼", strengths: ["前端", "React", "CSS"] });
const backend = role({ id: "backend", name: "老陈", strengths: ["后端", "数据库", "API"] });

test("role reference resolves by id or display name, case-insensitively", () => {
  assert.equal(resolveRoleRef([frontend], "frontend"), frontend);
  assert.equal(resolveRoleRef([frontend], "大肥鱼"), frontend);
  assert.equal(resolveRoleRef([frontend], "FRONTEND"), frontend);
  assert.equal(resolveRoleRef([frontend], " 大肥鱼 "), frontend);
  assert.equal(resolveRoleRef([frontend], "unknown"), undefined);
  assert.equal(resolveRoleRef(undefined, "大肥鱼"), undefined);
});

test("disabled roles can never be resolved or routed", () => {
  const disabled = role({ id: "off", name: "下线", strengths: ["前端"], enabled: false });
  assert.equal(resolveRoleRef([disabled], "下线"), undefined);
  assert.equal(routeRoleByStrengths([disabled], "做一个前端页面"), undefined);
});

test("strength matching picks the single best role", () => {
  const match = routeRoleByStrengths([frontend, backend], "帮我改一下 React 页面的样式");
  assert.equal(match?.role, frontend);
  assert.deepEqual(match?.matchedStrengths, ["React"]);

  const backendMatch = routeRoleByStrengths([frontend, backend], "写个数据库迁移脚本");
  assert.equal(backendMatch?.role, backend);
});

test("a tied score stays undecided instead of guessing", () => {
  const a = role({ id: "a", name: "A", strengths: ["前端"] });
  const b = role({ id: "b", name: "B", strengths: ["后端"] });
  assert.equal(routeRoleByStrengths([a, b], "前端和后端都要改"), undefined);
});

test("naming a role in the task text wins over strength scores", () => {
  const match = routeRoleByStrengths([frontend, backend], "让大肥鱼看一下这个后端接口");
  assert.equal(match?.role, frontend);
});

test("explicit role wins; free-text role is respected; missing role falls back to routing", () => {
  assert.equal(
    resolveSubagentRole({ roles: [frontend, backend], roleRef: "老陈", prompt: "做个页面" })?.role,
    backend,
  );
  // 模型写了一个不在配置里的自由文本 role：不覆盖它的标签，也不自动改派。
  assert.equal(
    resolveSubagentRole({ roles: [frontend], roleRef: "临时调查员", prompt: "做个前端页面" }),
    undefined,
  );
  // 没给 role：按强项兜底。
  assert.equal(
    resolveSubagentRole({ roles: [frontend, backend], prompt: "改一下 CSS" })?.role,
    frontend,
  );
  assert.equal(resolveSubagentRole({ roles: [], prompt: "改一下 CSS" }), undefined);
});

test("roles section tells the parent when to delegate, with strengths and models", () => {
  const text = buildRolesIdentitySection({
    roles: [frontend, role({ ...backend, enabled: false })],
  });
  assert.match(text, /大肥鱼/);
  assert.ok(text.includes("strengths=前端/React/CSS"), text);
  assert.match(text, /delegate to that role instead of answering/i);
  // 委派只决定「谁执行」，不降低执行标准：宿主自动把全局模板/工作区提示词下发给
  // 子代理，所以任务描述只需要写清这次的范围与专属约束，别把整本规则抄一遍。
  assert.match(text, /changes who executes the work, not the standard/i);
  assert.match(text, /Default to delegating/i);
  assert.match(text, /hands? every subagent the parent's own rule text/i);
  assert.match(text, /do not copy the rulebook into the task/i);
  // 「我自己更快 / 子代理模型更弱 / 先自己搜一次」都不是跳过匹配角色的理由。
  assert.match(text, /are not reasons to skip a role that fits/i);
  // 仅派发模式：明确告诉主会话它没有写文件工具。
  const delegateOnly = buildRolesIdentitySection({ roles: [frontend], delegateOnly: true });
  assert.match(delegateOnly, /Delegate-only mode is ON/);
  assert.doesNotMatch(text, /Delegate-only mode is ON/);

  // 纯函数：同样输入恒等输出，否则会作废 system prompt 的前缀缓存。
  assert.equal(text, buildRolesIdentitySection({ roles: [frontend, role({ ...backend, enabled: false })] }));
  // 未启用的角色不进政策段。
  assert.doesNotMatch(text, /老陈/);
  // 没有角色时不注入空段（否则每轮 system prompt 白多一段）。
  assert.equal(buildRolesIdentitySection({ roles: [] }), "");
});
