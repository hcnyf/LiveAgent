import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

// 模型限额的逐字段来源 + 「恢复自动」缓存。
// grok-4.5 在 xai 目录里是 500K/32K；relay-only-model 目录外，xai 兜底是 400K/142K。
const loader = createTsModuleLoader();
const settings = loader.loadModule("src/lib/settings/index.ts");
const providerUtils = loader.loadModule("@liveagent/ui/pages/settings/providerUtils.ts");

const readSource = (relative) => readFileSync(new URL(relative, import.meta.url), "utf8");
const zhSettingsSource = readSource("../../../agent-ui/src/i18n/translations/zhCNSettings.ts");
const enSettingsSource = readSource("../../../agent-ui/src/i18n/translations/enUSSettings.ts");
const providerModalViewSource = readSource(
  "../../../agent-ui/src/pages/settings/ProviderModalView.tsx",
);

function loadForModal(stored, providerId = "xai") {
  return settings.normalizeProviderModelConfig(stored, providerId, "chat", {
    includeAutoLimits: true,
  });
}

const fieldSource = (model, field) => settings.getModelLimitFieldSource(model, field);

test("manually editing one limit marks only that field user and the aggregate user", () => {
  const model = loadForModal("grok-4.5");
  assert.equal(model.limitsSource, "catalog");
  const [edited] = providerUtils.applyProviderModelDraft([model], model, 300_000, 32_000);
  assert.equal(edited.contextWindow, 300_000);
  assert.equal(fieldSource(edited, "contextWindow"), "user");
  assert.equal(fieldSource(edited, "maxOutputToken"), "catalog");
  assert.equal(edited.limitsSource, "user");
  assert.equal(edited.contextWindowSource, "user");
  assert.equal(edited.maxOutputTokenSource, "catalog");
});

test("restoring one field reads the cached auto value; the other field stays user", () => {
  const model = loadForModal({
    id: "grok-4.5",
    contextWindow: 300_000,
    maxOutputToken: 20_000,
    limitsSource: "user",
  });
  // 旧记录 user（无逐字段来源）→ 两字段都 user。
  assert.equal(fieldSource(model, "contextWindow"), "user");
  assert.equal(fieldSource(model, "maxOutputToken"), "user");

  const restored = providerUtils.applyModelLimitAuto(model, "contextWindow");
  assert.equal(restored.contextWindow, model.autoLimits.contextWindow.value);
  assert.equal(restored.contextWindow, 500_000);
  assert.equal(fieldSource(restored, "contextWindow"), "catalog");
  assert.equal(restored.maxOutputToken, 20_000);
  assert.equal(fieldSource(restored, "maxOutputToken"), "user");
  assert.equal(restored.limitsSource, "user");

  // 来源落库：剥掉内存缓存、重新加载后逐字段来源保持。
  const persisted = settings.stripModelAutoLimits(restored);
  assert.equal("autoLimits" in persisted, false);
  const reloaded = settings.normalizeProviderModelConfig(
    JSON.parse(JSON.stringify(persisted)),
    "xai",
  );
  assert.equal(reloaded.contextWindow, 500_000);
  assert.equal(fieldSource(reloaded, "contextWindow"), "catalog");
  assert.equal(reloaded.maxOutputToken, 20_000);
  assert.equal(fieldSource(reloaded, "maxOutputToken"), "user");
});

test("restoring auto is a pure cache read: no catalog lookup at click time", () => {
  // 缓存里放一个与目录不同的值：若点击时重跑匹配就会得到 500K 而不是 123K。
  const model = {
    id: "grok-4.5",
    contextWindow: 300_000,
    maxOutputToken: 20_000,
    limitsSource: "user",
    autoLimits: {
      contextWindow: { value: 123_000, source: "catalog" },
      maxOutputToken: { value: 32_000, source: "catalog" },
    },
  };
  const restored = providerUtils.applyModelLimitAuto(model, "contextWindow");
  assert.equal(restored.contextWindow, 123_000);
  // 没有缓存就什么都不做（不会退化成现场匹配）。
  const { autoLimits: _drop, ...withoutCache } = model;
  assert.equal(providerUtils.applyModelLimitAuto(withoutCache, "contextWindow"), withoutCache);
});

test("load-time auto cache for user fields comes from the catalog or the fallback", () => {
  const catalogBacked = loadForModal({
    id: "grok-4.5",
    contextWindow: 300_000,
    maxOutputToken: 20_000,
    limitsSource: "user",
  });
  assert.deepEqual(catalogBacked.autoLimits, {
    contextWindow: { value: 500_000, source: "catalog" },
    maxOutputToken: { value: 32_000, source: "catalog" },
  });

  const fallbackBacked = loadForModal({
    id: "relay-only-model",
    contextWindow: 300_000,
    maxOutputToken: 50_000,
    limitsSource: "user",
  });
  assert.deepEqual(fallbackBacked.autoLimits, {
    contextWindow: { value: 400_000, source: "fallback" },
    maxOutputToken: { value: 142_000, source: "fallback" },
  });
  // 解析链无命中：恢复后回落 fallback，徽标显示「估计值」。
  const restored = providerUtils.applyModelLimitAuto(fallbackBacked, "maxOutputToken");
  assert.equal(restored.maxOutputToken, 142_000);
  assert.equal(fieldSource(restored, "maxOutputToken"), "fallback");
  assert.equal(
    providerUtils.MODEL_LIMITS_SOURCE_BADGE_KEYS[fieldSource(restored, "maxOutputToken")],
    "settings.estimatedLimitsBadge",
  );
});

test("a provider-sourced field edited by hand restores back to the provider value", () => {
  const model = loadForModal({
    id: "grok-4.5",
    contextWindow: 999_000,
    maxOutputToken: 40_000,
    limitsSource: "provider",
  });
  assert.deepEqual(model.autoLimits.contextWindow, { value: 999_000, source: "provider" });

  const [edited] = providerUtils.applyProviderModelDraft([model], model, 128_000, 40_000);
  assert.equal(fieldSource(edited, "contextWindow"), "user");
  assert.equal(fieldSource(edited, "maxOutputToken"), "provider");

  const restored = providerUtils.applyModelLimitAuto(edited, "contextWindow");
  assert.equal(restored.contextWindow, 999_000);
  assert.equal(fieldSource(restored, "contextWindow"), "provider");
  assert.equal(restored.limitsSource, "provider");
  // 两字段重新同源：逐字段字段不再落库，记录形状回到旧格式。
  assert.equal("contextWindowSource" in restored, false);
  assert.equal("maxOutputTokenSource" in restored, false);
});

test("load reparses catalog/fallback fields individually and keeps user/provider fields", () => {
  // 旧行为是整条记录一刀切；现在 catalog 字段跟随目录，user 字段原样保留。
  const model = settings.normalizeProviderModelConfig(
    {
      id: "grok-4.5",
      contextWindow: 300_000,
      maxOutputToken: 1_000,
      limitsSource: "user",
      contextWindowSource: "user",
      maxOutputTokenSource: "catalog",
    },
    "xai",
  );
  assert.equal(model.contextWindow, 300_000);
  assert.equal(model.maxOutputToken, 32_000);
  assert.equal(fieldSource(model, "contextWindow"), "user");
  assert.equal(fieldSource(model, "maxOutputToken"), "catalog");
  assert.equal(model.limitsSource, "user");
});

test("untouched models carry their resolved source and never show the manual badge", () => {
  for (const [id, expected] of [
    ["grok-4.5", "catalog"],
    ["relay-only-model", "fallback"],
  ]) {
    const model = loadForModal(id);
    assert.equal(fieldSource(model, "contextWindow"), expected);
    assert.equal(fieldSource(model, "maxOutputToken"), expected);
    // 打开编辑面板但没改值：生效来源仍是原来源，不出现「手动」。
    assert.equal(
      providerUtils.getEditingModelLimitFieldSource(model, "contextWindow", model.contextWindow),
      expected,
    );
  }
});

test("autoLimits stays in memory: plain settings normalization never produces it", () => {
  const plain = settings.normalizeProviderModelConfig(
    { id: "grok-4.5", contextWindow: 300_000, maxOutputToken: 20_000, limitsSource: "user" },
    "xai",
  );
  assert.equal("autoLimits" in plain, false);
  const draft = providerUtils.createDraftModelConfig("xai", "grok-4.5");
  assert.equal(draft.autoLimits.contextWindow.source, "catalog");
  assert.equal("autoLimits" in settings.stripModelAutoLimits(draft), false);
});

test("aggregate limitsSource: any user wins, otherwise the most conservative source", () => {
  assert.equal(settings.aggregateModelLimitsSource("user", "catalog"), "user");
  assert.equal(settings.aggregateModelLimitsSource("catalog", "catalog"), "catalog");
  assert.equal(settings.aggregateModelLimitsSource("catalog", "provider"), "provider");
  assert.equal(settings.aggregateModelLimitsSource("fallback", "provider"), "fallback");
  assert.equal(settings.aggregateModelLimitsSource("catalog", "fallback"), "fallback");
});

test("mergeFetchedModels adopts fresh provider limits per field and spares user fields", () => {
  const existing = providerUtils.applyModelLimitAuto(
    loadForModal({
      id: "grok-4.5",
      contextWindow: 300_000,
      maxOutputToken: 20_000,
      limitsSource: "user",
    }),
    "maxOutputToken",
  );
  assert.equal(fieldSource(existing, "maxOutputToken"), "catalog");

  const [merged] = providerUtils.mergeFetchedModels(
    [{ id: "grok-4.5", contextWindow: 640_000, maxOutputToken: 64_000, limitsSource: "provider" }],
    [existing],
  );
  assert.equal(merged.contextWindow, 300_000);
  assert.equal(fieldSource(merged, "contextWindow"), "user");
  assert.equal(merged.maxOutputToken, 64_000);
  assert.equal(fieldSource(merged, "maxOutputToken"), "provider");
  assert.equal(merged.limitsSource, "user");
  // user 字段的「恢复自动」缓存同步成供应商新鲜值。
  assert.deepEqual(merged.autoLimits.contextWindow, { value: 640_000, source: "provider" });
});

test("source badges map all four sources to i18n keys that exist and are rendered", () => {
  assert.deepEqual(providerUtils.MODEL_LIMITS_SOURCE_BADGE_KEYS, {
    catalog: "settings.catalogLimitsBadge",
    provider: "settings.providerLimitsBadge",
    fallback: "settings.estimatedLimitsBadge",
    user: "settings.userLimitsBadge",
  });
  for (const key of [
    ...Object.values(providerUtils.MODEL_LIMITS_SOURCE_BADGE_KEYS),
    "settings.restoreAutoLimit",
    "settings.restoreAutoLimitHint",
  ]) {
    assert.ok(zhSettingsSource.includes(`"${key}":`), `zh-CN missing ${key}`);
    assert.ok(enSettingsSource.includes(`"${key}":`), `en-US missing ${key}`);
  }
  assert.match(zhSettingsSource, /"settings\.catalogLimitsBadge": "目录"/);
  assert.match(zhSettingsSource, /"settings\.userLimitsBadge": "手动"/);
  assert.match(zhSettingsSource, /"settings\.providerLimitsBadge": "供应商"/);
  assert.match(zhSettingsSource, /"settings\.restoreAutoLimit": "恢复自动"/);
  // 视图走统一映射渲染徽标，并按字段来源显示「恢复自动」。
  assert.match(providerModalViewSource, /MODEL_LIMITS_SOURCE_BADGE_KEYS\[source\]/);
  assert.match(providerModalViewSource, /editingModelContextWindowSource === "user"/);
  assert.match(providerModalViewSource, /editingModelMaxOutputTokenSource === "user"/);
  assert.match(providerModalViewSource, /restoreEditingModelLimitAuto\("contextWindow"\)/);
  assert.match(providerModalViewSource, /restoreEditingModelLimitAuto\("maxOutputToken"\)/);
});
