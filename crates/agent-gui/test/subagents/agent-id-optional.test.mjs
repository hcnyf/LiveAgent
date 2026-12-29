import assert from "node:assert/strict";
import test from "node:test";
import { validateToolCall } from "@earendil-works/pi-ai";
import {
  createAgentToolCall,
  createSubagentHarness,
} from "./harness.mjs";

// 复刻线上报错：
//   Validation failed for tool "Agent":
//     - agents.0.id: must have required properties id
// 模型按角色自然派发时经常只给 { role, prompt }（或 { name, prompt }）省略 id，
// 或给中文 id。宿主应在 Schema 层放行并在解析层确定性地生成合法、可续跑的 id。

const role = (overrides) => ({
  id: "role-hac",
  name: "档案管理员",
  description: "检索与查询",
  strengths: ["检索"],
  prompt: "",
  followSessionModel: true,
  providerId: "",
  model: "",
  mode: "readonly",
  enabled: true,
  ...overrides,
});

const roles = [role({}), role({ id: "role-frontend", name: "前端小能手" })];

test("real pi-ai schema validator accepts Agent calls without id or with empty/non-ASCII id", async () => {
  const harness = await createSubagentHarness({ roles });
  const tools = harness.bundle.tools;
  const agentTool = tools.find((tool) => tool.name === "Agent");
  assert.ok(agentTool, "Agent tool must be registered");

  const payloads = [
    { role: "档案管理员", prompt: "扁平单任务：查一下今天的天气" },
    { agents: [{ role: "档案管理员", prompt: "查一下今天的天气" }] },
    { agents: [{ name: "档案管理员", role: "档案管理员", prompt: "查新闻" }] },
    { agents: [{ role: "档案管理员", prompt: "查新闻", id: "" }] },
    { agents: [{ role: "档案管理员", prompt: "查天气" }] },
    { agents: [{ id: "小大老师", prompt: "写个页面", role: "前端小能手" }] },
  ];

  // 规则在调用前就暴露在 schema 里：启用角色时 role 限定在启用角色名单内；
  // 但故意不做 schema 级必填——上游流式截断会丢掉 role，留给宿主按用户原话补回或拒绝。
  const variants = agentTool.parameters.anyOf ?? [agentTool.parameters];
  const singleSchema = variants.find((variant) => variant.properties?.role && !variant.properties?.agents);
  const batchSchema = variants.find((variant) => variant.properties?.agents);
  assert.ok(singleSchema, "Agent must expose a flat single-task interface { role, prompt }");
  assert.ok(batchSchema, "Agent must keep the batch interface { agents: [...] }");

  const flatRole = singleSchema.properties.role;
  assert.ok(Array.isArray(flatRole.enum), "flat role must expose an enum of enabled roles");
  assert.ok(flatRole.enum.includes("档案管理员"));
  assert.match(flatRole.description, /Include this on every entry/);
  assert.match(flatRole.description, /host can only bind the role explicitly named/);
  assert.match(singleSchema.properties.prompt.description, /REQUIRED/);

  const agentsSchema = batchSchema.properties.agents;
  const roleSchema = agentsSchema.items.properties.role;
  assert.ok(Array.isArray(roleSchema.enum), "role must expose an enum of enabled roles");
  assert.ok(roleSchema.enum.includes("档案管理员"));
  assert.ok(roleSchema.enum.includes("role-hac"));
  assert.match(agentsSchema.items.properties.prompt.description, /REQUIRED/);

  const dispatchTool = tools.find((tool) => tool.name === "Dispatch");
  assert.ok(dispatchTool, "Dispatch tool must be registered");
  const taskRole = dispatchTool.parameters.properties.tasks.items.properties.role;
  assert.ok(Array.isArray(taskRole.enum), "Dispatch task role must expose the enabled roles");
  assert.ok(taskRole.enum.includes("档案管理员"));
  assert.match(taskRole.description, /Include on every task/);

  for (const payload of payloads) {
    const toolCall = { type: "toolCall", id: "call-schema", name: "Agent", arguments: payload };
    assert.doesNotThrow(() => validateToolCall(tools, toolCall), JSON.stringify(payload));
  }
});

test("parseSubagentBatch derives stable valid ids for omitted id and normalizes non-ASCII ids", async () => {
  const harness = await createSubagentHarness({ roles });
  const loader = harness.loader;
  const { parseSubagentBatch } = loader.loadModule("src/lib/subagents/validate.ts");
  const { SUBAGENT_ID_PATTERN } = loader.loadModule("src/lib/subagents/types.ts");

  const opts = { identities: new Map(), templates: [], roles };
  // 扁平单任务接口等价于 agents:[{...}]，同样派生稳定 id。
  const flat = parseSubagentBatch({ role: "档案管理员", prompt: "A" }, opts);
  assert.equal(flat.ok, true, JSON.stringify(flat.issues ?? []));
  assert.equal(flat.batch.agents[0].spec.role, "档案管理员");
  assert.equal(flat.batch.agents[0].spec.prompt, "A");

  const first = parseSubagentBatch({ agents: [{ role: "档案管理员", prompt: "A" }] }, opts);
  const second = parseSubagentBatch({ agents: [{ role: "档案管理员", prompt: "B" }] }, opts);
  assert.equal(first.ok, true);
  assert.equal(second.ok, true);
  // 同一角色省略 id → 同一稳定 id（便于续跑同一个角色子会话）
  assert.equal(first.batch.agents[0].spec.id, second.batch.agents[0].spec.id);
  assert.match(first.batch.agents[0].spec.id, SUBAGENT_ID_PATTERN);

  // 同一批里给同一角色并行派两个任务都没写 id → 拆成不同合法 id，不报 duplicate_agent_id
  const parallel = parseSubagentBatch(
    { agents: [{ role: "档案管理员", prompt: "A" }, { role: "档案管理员", prompt: "B" }] },
    opts,
  );
  assert.equal(parallel.ok, true, JSON.stringify(parallel));
  const [id1, id2] = parallel.batch.agents.map((entry) => entry.spec.id);
  assert.notEqual(id1, id2);
  assert.match(id1, SUBAGENT_ID_PATTERN);
  assert.match(id2, SUBAGENT_ID_PATTERN);

  // 中文/空格等非法 id 自动规范化且不报错
  const chinese = parseSubagentBatch(
    { agents: [{ id: "小大老师", prompt: "改样式" }, { id: "后端开发", prompt: "改接口" }] },
    { identities: new Map(), templates: [] },
  );
  assert.equal(chinese.ok, true, JSON.stringify(chinese));
  for (const entry of chinese.batch.agents) {
    assert.match(entry.spec.id, SUBAGENT_ID_PATTERN);
  }
});

test("end-to-end Agent execution without id completes with the same stable agentId but a fresh context by default", async () => {
  const harness = await createSubagentHarness({ roles, userRequest: "帮我派个活" });

  const first = await harness.bundle.executeToolCall(
    createAgentToolCall({ background: false, agents: [{ role: "档案管理员", prompt: "第一次任务" }] }, "call-1"),
  );
  assert.equal(first.isError, false, first.content?.[0]?.text);
  assert.equal(first.details.status, "ok");
  assert.equal(first.details.agents[0].status, "completed");

  const second = await harness.bundle.executeToolCall(
    createAgentToolCall({ background: false, agents: [{ role: "档案管理员", prompt: "接着做第二步" }] }, "call-2"),
  );
  assert.equal(second.isError, false, second.content?.[0]?.text);
  assert.equal(second.details.agents[0].status, "completed");

  // 同一个稳定 agentId；省略 id 自动派生时默认新上下文（resume:false），不串上一次的子会话
  const firstAgentId = first.details.agents[0].id;
  const secondAgentId = second.details.agents[0].id;
  assert.equal(firstAgentId, secondAgentId);
  assert.equal(harness.runnerCalls.length, 2);
  assert.notEqual(harness.runnerCalls[0].sessionId, harness.runnerCalls[1].sessionId);

  // 子代理首轮用户消息里带上了宿主注入的用户原话，即使模型 prompt 被截断也能恢复上下文。
  const firstPrompt = harness.runnerCalls[0].context?.messages?.[0]?.content;
  assert.match(typeof firstPrompt === "string" ? firstPrompt : JSON.stringify(firstPrompt), /Authoritative end-user request/);

  // 显式 resume:true 时复用该角色上一次的子会话上下文（同一个 sessionId）
  const third = await harness.bundle.executeToolCall(
    createAgentToolCall(
      { background: false, agents: [{ role: "档案管理员", prompt: "继续上次的上下文", resume: true }] },
      "call-3",
    ),
  );
  assert.equal(third.isError, false, third.content?.[0]?.text);
  assert.equal(third.details.agents[0].status, "completed");
  assert.equal(harness.runnerCalls.length, 3);
  assert.equal(harness.runnerCalls[2].sessionId, harness.runnerCalls[1].sessionId);
});

test("host recovers a missing role from the user's message when streamed arguments lose the prefix", async () => {
  // 现场：trae-cn/kimi 流式截断丢掉了 JSON 前缀，收到的参数只有 { prompt: "<半句>" }，
  // 没有 role。宿主按最新用户原话把被点名的角色补回来，并注入完整用户原话兜底任务上下文。
  const harness = await createSubagentHarness({
    roles,
    userRequest: "档案管理员帮我查一下今天的新闻",
  });
  const result = await harness.bundle.executeToolCall(
    createAgentToolCall(
      { background: false, agents: [{ prompt: "、来源链接和发布时间；不要编造。" }] },
      "call-recover",
    ),
  );
  assert.equal(result.isError, false, result.content?.[0]?.text);
  assert.equal(result.details.agents[0].status, "completed");
  assert.equal(result.details.agents[0].role, "档案管理员");
  assert.equal(result.details.agents[0].name, "档案管理员");
  assert.equal(harness.runnerCalls.length, 1);
  const childPrompt = harness.runnerCalls[0].context?.messages?.[0]?.content;
  assert.match(
    typeof childPrompt === "string" ? childPrompt : JSON.stringify(childPrompt),
    /Authoritative end-user request/,
  );
  assert.match(
    typeof childPrompt === "string" ? childPrompt : JSON.stringify(childPrompt),
    /档案管理员帮我查一下今天的新闻/,
  );
});

test("parseSubagentBatch: omitted id defaults resume=false, explicit id defaults resume=true, explicit resume wins", async () => {
  const harness = await createSubagentHarness({ roles });
  const { parseSubagentBatch } = harness.loader.loadModule("src/lib/subagents/validate.ts");
  const opts = { identities: new Map(), templates: [], roles };

  const omitted = parseSubagentBatch({ agents: [{ role: "档案管理员", prompt: "A" }] }, opts);
  assert.equal(omitted.ok, true);
  assert.equal(omitted.batch.agents[0].spec.resume, false);

  const explicit = parseSubagentBatch(
    { agents: [{ id: "expert-a", role: "档案管理员", prompt: "A" }] },
    opts,
  );
  assert.equal(explicit.ok, true);
  assert.equal(explicit.batch.agents[0].spec.resume, true);

  const omittedResume = parseSubagentBatch(
    { agents: [{ role: "档案管理员", prompt: "A", resume: true }] },
    opts,
  );
  assert.equal(omittedResume.ok, true);
  assert.equal(omittedResume.batch.agents[0].spec.resume, true);

  const explicitFresh = parseSubagentBatch(
    { agents: [{ id: "expert-a", role: "档案管理员", prompt: "A", resume: false }] },
    opts,
  );
  assert.equal(explicitFresh.ok, true);
  assert.equal(explicitFresh.batch.agents[0].spec.resume, false);
});
