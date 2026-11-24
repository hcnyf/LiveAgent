import assert from "node:assert/strict";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const { normalizeSubagentRole, normalizeSubagentRoles } = loader.loadModule(
  "@liveagent/ui/lib/settings/index.ts",
);

test("role defaults follow the session model and stay enabled", () => {
  const role = normalizeSubagentRole({ name: "大肥鱼" });
  assert.equal(role.name, "大肥鱼");
  assert.equal(role.followSessionModel, true);
  // 跟随主会话时不应残留供应商/模型，否则 UI 上会出现“跟随了但还显示一个模型”的错位。
  assert.equal(role.providerId, "");
  assert.equal(role.model, "");
  assert.equal(role.mode, "readonly");
  assert.equal(role.enabled, true);
  assert.ok(role.id.length > 0);
});

test("role keeps an explicit provider/model only when it does not follow the session", () => {
  const role = normalizeSubagentRole({
    id: "bigfish",
    name: "大肥鱼",
    followSessionModel: false,
    providerId: "provider-1",
    model: "model-x",
    mode: "worktree",
    enabled: false,
  });
  assert.equal(role.id, "bigfish");
  assert.equal(role.followSessionModel, false);
  assert.equal(role.providerId, "provider-1");
  assert.equal(role.model, "model-x");
  assert.equal(role.mode, "worktree");
  assert.equal(role.enabled, false);

  // 反过来：follow=true 时把显式模型清掉（归一化恒等）。
  const cleared = normalizeSubagentRole({ followSessionModel: true, providerId: "p", model: "m" });
  assert.equal(cleared.providerId, "");
  assert.equal(cleared.model, "");
});

test("strengths are trimmed, de-duplicated case-insensitively and capped", () => {
  const role = normalizeSubagentRole({
    name: "多面手",
    strengths: [" 前端 ", "前端", "React", "react", "", 42, null],
  });
  assert.deepEqual(role.strengths, ["前端", "React"]);

  const many = Array.from({ length: 20 }, (_, index) => `tag-${index}`);
  assert.equal(normalizeSubagentRole({ strengths: many }).strengths.length, 12);
});

test("roles list de-duplicates by id and caps the total", () => {
  const list = normalizeSubagentRoles([
    { id: "a", name: "A" },
    { id: "a", name: "A again" },
    { id: "b", name: "B" },
  ]);
  assert.deepEqual(
    list.map((role) => role.id),
    ["a", "b"],
  );

  const huge = Array.from({ length: 40 }, (_, index) => ({ id: `r-${index}`, name: `R${index}` }));
  assert.equal(normalizeSubagentRoles(huge).length, 24);
  assert.deepEqual(normalizeSubagentRoles(null), []);
});
