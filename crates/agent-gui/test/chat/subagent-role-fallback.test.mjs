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

function parse(agents, options = {}) {
  const result = parseSubagentBatch(
    { agents },
    {
      identities: options.identities ?? new Map(),
      templates: options.templates ?? [],
      roles: options.roles ?? [hac, frontend],
      forceReadonly: false,
    },
  );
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

test("a role label that matches nothing is flagged instead of silently falling back", () => {
  const spec = parse([
    { id: "a3", prompt: "查一下双色球开奖时间", role: "档案管理员" },
  ]);
  assert.equal(spec.role, undefined);
  assert.equal(spec.roleUnmatched, true);
  // 原始文本保留：卡片要显示「模型写了什么」，否则用户无从纠正。
  assert.equal(spec.spec.role, "档案管理员");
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
