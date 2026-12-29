import assert from "node:assert/strict";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

/**
 * 回归点：模型没写 `role`（只写 name，或只复用已有 agent id）时，角色被当成"没点名"，
 * 于是角色的提示词、强项与**模型**全部丢失——卡片却仍显示角色名（来自 name/身份），
 * 看起来「角色对了、模型不对」。
 *
 * 修复后的解析优先级：显式 role > name 命中 > 既有身份上的角色 > 强项兜底（仅新身份）。
 * 真的一点都没匹配上时，`roleUnmatched` 让卡片明确写出「跟随主会话」。
 */

const loader = createTsModuleLoader();
const { parseSubagentBatch } = loader.loadModule("src/lib/subagents/validate.ts");
const { routeRoleByStrengths, roleDescriptionKeywords } = loader.loadModule(
  "src/lib/subagents/roleRouting.ts",
);

function role(overrides) {
  return {
    id: overrides.id,
    name: overrides.name,
    description: overrides.description ?? "",
    strengths: overrides.strengths ?? [],
    prompt: overrides.prompt ?? "",
    followSessionModel: false,
    providerId: overrides.providerId ?? "provider-1",
    model: overrides.model ?? `model-for-${overrides.id}`,
    mode: overrides.mode ?? "readonly",
    enabled: overrides.enabled ?? true,
  };
}

const hac = role({
  id: "hac-role",
  name: "HAC无聊搜搜",
  description: "收集各种网络信息、找图、查询天气",
  strengths: ["网络搜索", "搜图", "找文章"],
});
const frontend = role({ id: "frontend-role", name: "克劳德", strengths: ["前端", "React"] });
// 现场 bug：模型同时传了 name=克劳德 与 role=小大老师，卡片标题显示的却是「克劳德」。
const teacher = role({ id: "xiaoda-role", name: "小大老师", strengths: ["教学"] });

function parseBatch(agents, options = {}) {
  return parseSubagentBatch(
    { agents },
    {
      identities: options.identities ?? new Map(),
      templates: options.templates ?? [],
      roles: options.roles ?? [hac, frontend, teacher],
      forceReadonly: false,
      userRequest: options.userRequest,
    },
  );
}

function parse(agents, options = {}) {
  const result = parseBatch(agents, options);
  assert.equal(result.ok, true, JSON.stringify(result.issues ?? []));
  return result.batch.agents[0];
}

test("an explicit role id or name still wins", () => {
  const byId = parse([{ id: "a1", prompt: "查一下双色球开奖时间", role: "hac-role" }]);
  assert.equal(byId.role?.id, "hac-role");
  assert.equal(byId.roleSource, "explicit");
  assert.equal(byId.roleUnmatched, false);

  const byName = parse([{ id: "a2", prompt: "查一下双色球开奖时间", role: "HAC无聊搜搜" }]);
  assert.equal(byName.role?.id, "hac-role");
});

test("a name that matches a configured role applies its model and prompt", () => {
  // 现场就是这种：模型写了 name="HAC无聊搜搜" 但没写 role，任务里也没有强项关键词。
  const spec = parse([
    {
      id: "hac-ssq-time",
      name: "HAC无聊搜搜",
      prompt: "任务：核实中国福利彩票「双色球」的开奖时间，给出准确结论。",
    },
  ]);
  assert.equal(spec.role?.id, "hac-role");
  assert.equal(spec.roleSource, "name");
  assert.equal(spec.roleUnmatched, false);
  // spec.role 是给人看的角色名，卡片据此显示。
  assert.equal(spec.spec.role, "HAC无聊搜搜");
});

test("resuming an existing agent inherits the role stored on its identity", () => {
  const identities = new Map([
    [
      "hac-ssq-time",
      {
        agentId: "hac-ssq-time",
        name: "HAC无聊搜搜",
        role: "HAC无聊搜搜",
        identityPrompt: "",
        templateId: undefined,
        lastMode: "readonly",
      },
    ],
  ]);
  // 模型只给了 id + prompt：连 name 都没有。
  const spec = parse(
    [{ id: "hac-ssq-time", prompt: "继续核实双色球开奖流程的时间细节。" }],
    { identities },
  );
  assert.equal(spec.role?.id, "hac-role");
  assert.equal(spec.roleSource, "identity");
  assert.equal(spec.roleUnmatched, false);
});

test("a role label that matches nothing is rejected (hard rule, no silent fallback)", () => {
  const result = parseBatch([{ id: "a3", prompt: "查一下双色球开奖时间", role: "档案管理员" }]);
  assert.equal(result.ok, false);
  const issue = result.issues.find((item) => item.code === "unknown_role");
  assert.ok(issue, JSON.stringify(result.issues));
  assert.match(issue.message, /档案管理员/);
  assert.match(issue.message, /HAC无聊搜搜/);
  assert.match(issue.message, /Correct call shape: \{"role":"HAC无聊搜搜","prompt":/);
});

test("an entry that resolves to no enabled role is rejected while roles are configured", () => {
  const result = parseBatch([{ id: "a9", prompt: "整理一下这份清单" }]);
  assert.equal(result.ok, false);
  const issue = result.issues.find((item) => item.code === "role_required");
  assert.ok(issue, JSON.stringify(result.issues));
  assert.match(issue.message, /HAC无聊搜搜/);
});

test("free-text roles are not flagged when no roles are configured", () => {
  const spec = parse([{ id: "a4", prompt: "做点什么", role: "某个自由标签" }], { roles: [] });
  assert.equal(spec.role, undefined);
  assert.equal(spec.roleUnmatched, false);
  assert.equal(spec.spec.role, "某个自由标签");
});

test("description keywords add a weak routing signal without outranking strengths", () => {
  assert.deepEqual(roleDescriptionKeywords("收集各种网络信息、找图、查询天气"), [
    "收集各种网络信息",
    "找图",
    "查询天气",
  ]);

  // 强项没命中，但描述里的「查询天气」命中 → 能路由到 HAC。
  const byDescription = parse([{ id: "a5", prompt: "帮我查询天气并给出结论" }]);
  assert.equal(byDescription.role?.id, "hac-role");
  assert.equal(byDescription.roleSource, "strengths");

  // 强项命中（+3）必须压过描述关键词（+1）：前端任务不能被天气描述抢走。
  const byStrength = routeRoleByStrengths([hac, frontend], "做一个前端页面，顺便查询天气");
  assert.equal(byStrength?.role.id, "frontend-role");
});

/**
 * 回归点：角色是身份的唯一来源。模型同时传 name=克劳德 与 role=小大老师 时，卡片标题
 * （取 agent.name）必须是角色名，且这种「name 与角色名不一致」不得报 identity_conflict
 * ——否则旧身份（persisted name=克劳德、role=小大老师）下次续派就被自己的历史记录卡死。
 */
test("an explicit role overrides the model-supplied name without an identity conflict", () => {
  const identities = new Map([
    [
      "fe-teacher",
      {
        agentId: "fe-teacher",
        name: "克劳德",
        role: "小大老师",
        identityPrompt: "",
        templateId: undefined,
        lastMode: "readonly",
      },
    ],
  ]);

  // 新身份：显式点名角色 + 一个不相干的 name → 展示名归一为角色名。
  const created = parse([
    { id: "fe-new", prompt: "讲讲这个 bug", name: "克劳德", role: "小大老师" },
  ]);
  assert.equal(created.roleSource, "explicit");
  assert.equal(created.spec.name, "小大老师");
  assert.equal(created.spec.role, "小大老师");

  // 复用旧身份：persisted name 与角色名不一致，模型又传了 name → 不再报冲突。
  const reused = parseBatch([
    { id: "fe-teacher", prompt: "继续讲这个 bug", name: "随便写的名字", role: "小大老师" },
  ]);
  assert.equal(reused.ok, true, JSON.stringify(reused.issues ?? []));
  const resolved = reused.batch.agents[0];
  assert.equal(resolved.roleSource, "explicit");
  assert.equal(resolved.spec.name, "小大老师");
});

test("resuming an existing identity without a name resolves to the role name", () => {
  const identities = new Map([
    [
      "fe-teacher",
      {
        agentId: "fe-teacher",
        name: "克劳德",
        role: "小大老师",
        identityPrompt: "",
        templateId: undefined,
        lastMode: "readonly",
      },
    ],
  ]);
  // 模型只给 id + prompt：角色从身份上继承，展示名归一为角色名。
  const result = parseBatch([{ id: "fe-teacher", prompt: "继续讲这个 bug" }], { identities });
  assert.equal(result.ok, true, JSON.stringify(result.issues ?? []));
  const spec = result.batch.agents[0];
  assert.equal(spec.role?.id, "xiaoda-role");
  assert.equal(spec.roleSource, "identity");
  assert.equal(spec.spec.name, "小大老师");
});

test("a name that hits a configured role normalizes to the role name", () => {
  const spec = parse([{ id: "fe-by-name", prompt: "讲讲这个 bug", name: "小大老师" }]);
  assert.equal(spec.roleSource, "name");
  assert.equal(spec.spec.name, "小大老师");
  assert.equal(spec.spec.role, "小大老师");

  // 同一条路径撞上旧身份时也不该报冲突（角色已经决定身份了）。
  const identities = new Map([
    [
      "fe-teacher",
      {
        agentId: "fe-teacher",
        name: "克劳德",
        role: "小大老师",
        identityPrompt: "",
        templateId: undefined,
        lastMode: "readonly",
      },
    ],
  ]);
  const reused = parseBatch([{ id: "fe-teacher", prompt: "继续", name: "小大老师" }], {
    identities,
  });
  assert.equal(reused.ok, true, JSON.stringify(reused.issues ?? []));
  assert.equal(reused.batch.agents[0].spec.name, "小大老师");
});

test("resuming by role id does not look like an identity conflict", () => {
  // Dispatch 计划传的是 roleId，而身份里存的是角色名：同一个角色的两种写法
  // 不能判成 identity_conflict，否则续派会被直接拒掉。
  const identities = new Map([
    [
      "fe-teacher",
      {
        agentId: "fe-teacher",
        name: "小大老师",
        role: "小大老师",
        identityPrompt: "",
        templateId: undefined,
        lastMode: "readonly",
      },
    ],
  ]);
  const result = parseBatch([{ id: "fe-teacher", prompt: "继续", role: "xiaoda-role" }], {
    identities,
  });
  assert.equal(result.ok, true, JSON.stringify(result.issues ?? []));
  const resolved = result.batch.agents[0];
  assert.equal(resolved.roleSource, "explicit");
  assert.equal(resolved.spec.name, "小大老师");
  assert.equal(resolved.spec.role, "小大老师");
  assert.equal(resolved.spec.roleId, "xiaoda-role");
});

test("without a matched role the model-supplied name is kept only when no roles are configured", () => {
  // 角色表配了但没命中 → 现在整批拒绝（见上面的硬约束用例），不再静默回落。
  const unmatched = parseBatch([{ id: "a6", prompt: "整理档案", name: "档案员", role: "档案管理员" }]);
  assert.equal(unmatched.ok, false);
  assert.ok(unmatched.issues.some((item) => item.code === "unknown_role"));

  // 没配角色表：自由文本 role 是正常用法，name 同样原样保留。
  const noRoles = parse([{ id: "a7", prompt: "做点什么", name: "小帮手", role: "某个自由标签" }], {
    roles: [],
  });
  assert.equal(noRoles.role, undefined);
  assert.equal(noRoles.roleUnmatched, false);
  assert.equal(noRoles.spec.name, "小帮手");

  // 没配角色表时，缺省 name 仍然留空：下游回退 id 的行为不变。
  const bare = parse([{ id: "a8", prompt: "做点什么" }], { roles: [] });
  assert.equal(bare.spec.name, undefined);
});

test("the host binds and enforces the role named in the latest user message", () => {
  // 用户点名 HAC，但模型把 role 丢了（例如上游截断）→ 宿主自动绑定该角色。
  const bound = parseBatch([{ prompt: "查一下深圳明天的天气" }], {
    userRequest: "HAC无聊搜搜帮我查一下深圳明天的天气",
  });
  assert.equal(bound.ok, true, JSON.stringify(bound.issues ?? []));
  assert.equal(bound.batch.agents[0].role?.id, "hac-role");
  assert.equal(bound.batch.agents[0].roleSource, "user");

  // 用户点名 HAC，模型却派给了别的角色 → 拒绝。
  const mismatch = parseBatch([{ role: "克劳德", prompt: "查一下深圳明天的天气" }], {
    userRequest: "HAC无聊搜搜帮我查一下深圳明天的天气",
  });
  assert.equal(mismatch.ok, false);
  const issue = mismatch.issues.find((item) => item.code === "role_mismatch");
  assert.ok(issue, JSON.stringify(mismatch.issues));
  assert.match(issue.message, /HAC无聊搜搜/);

  // 用户原话没点名任何角色 → 不干预（仍按强项匹配）。
  const neutral = parseBatch([{ prompt: "帮我查询天气并给出结论" }], {
    userRequest: "帮我看看明天怎么样",
  });
  assert.equal(neutral.ok, true, JSON.stringify(neutral.issues ?? []));
  assert.equal(neutral.batch.agents[0].roleSource, "strengths");
});

test("the host injects the authoritative user request into the subagent prompt", () => {
  const result = parseBatch([{ role: "HAC无聊搜搜", prompt: "回复包含）：逐日天气" }], {
    userRequest: "HAC帮我查一下深圳未来两天的天气",
  });
  assert.equal(result.ok, true);
  const spec = result.batch.agents[0].spec;
  assert.equal(spec.userRequest, "HAC帮我查一下深圳未来两天的天气");

  const { buildSubagentContext } = loader.loadModule("src/lib/subagents/prompts.ts");
  const context = buildSubagentContext({
    spec,
    identity: {
      parentConversationId: "conv",
      agentId: spec.id,
      name: spec.name ?? spec.id,
      role: spec.role ?? "",
      identityPrompt: "",
      lastMode: spec.mode,
      createdAt: 1,
      updatedAt: 1,
    },
    tools: [],
  });
  const first = context.messages[0];
  const text = typeof first.content === "string" ? first.content : "";
  assert.match(text, /Authoritative end-user request/);
  assert.match(text, /HAC帮我查一下深圳未来两天的天气/);
});
