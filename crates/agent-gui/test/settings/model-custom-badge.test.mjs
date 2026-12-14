import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

// 模型行「未返回」（absentFromList，仅内存）/「自定义」（custom，持久化）徽标，
// 以及常驻本次编辑的「新增」徽标。
const loader = createTsModuleLoader();
const settings = loader.loadModule("src/lib/settings/index.ts");
const providerUtils = loader.loadModule("@liveagent/ui/pages/settings/providerUtils.ts");

const readSource = (relative) => readFileSync(new URL(relative, import.meta.url), "utf8");
const zhSettingsSource = readSource("../../../agent-ui/src/i18n/translations/zhCNSettings.ts");
const enSettingsSource = readSource("../../../agent-ui/src/i18n/translations/enUSSettings.ts");
const providerModalViewSource = readSource(
  "../../../agent-ui/src/pages/settings/ProviderModalView.tsx",
);
const providerModalSource = readSource("../../../agent-ui/src/pages/settings/ProviderModal.tsx");

const fetched = (id) => ({ id, contextWindow: 128_000, maxOutputToken: 16_384 });

test("createDraftModelConfig marks manually added models custom", () => {
  const draft = providerUtils.createDraftModelConfig("xai", "my-relay-model");
  assert.equal(draft.custom, true);
  assert.equal("absentFromList" in draft, false);
});

test("mergeFetchedModels flags local models missing from the fetched list and keeps them", () => {
  const manual = providerUtils.createDraftModelConfig("xai", "manual-model");
  const delisted = { id: "delisted-model", contextWindow: 200_000, maxOutputToken: 32_000 };
  const merged = providerUtils.mergeFetchedModels([fetched("listed-model")], [manual, delisted]);
  assert.deepEqual(
    merged.map((model) => model.id),
    ["listed-model", "manual-model", "delisted-model"],
  );
  const byId = new Map(merged.map((model) => [model.id, model]));

  assert.equal("custom" in byId.get("listed-model"), false);
  assert.equal("absentFromList" in byId.get("listed-model"), false);
  for (const id of ["manual-model", "delisted-model"]) {
    assert.equal(byId.get(id).custom, true, `${id} custom`);
    assert.equal(byId.get(id).absentFromList, true, `${id} absentFromList`);
  }
  // 其它字段不受扰动。
  assert.equal(byId.get("delisted-model").contextWindow, 200_000);
  assert.equal(byId.get("delisted-model").maxOutputToken, 32_000);
});

test("a model that reappears in the fetched list loses both custom and absentFromList", () => {
  const [stale] = providerUtils.mergeFetchedModels(
    [],
    [providerUtils.createDraftModelConfig("xai", "comeback-model")],
  );
  assert.equal(stale.absentFromList, true);
  const [merged] = providerUtils.mergeFetchedModels([fetched("comeback-model")], [stale]);
  assert.equal(merged.id, "comeback-model");
  assert.equal("custom" in merged, false);
  assert.equal("absentFromList" in merged, false);
  // 既有字段（autoLimits 缓存、限额）照旧保留。
  assert.ok(merged.autoLimits);
  assert.equal(merged.contextWindow, stale.contextWindow);

  // 接口返回值本身即便带着标记也会被清掉。
  const [fresh] = providerUtils.mergeFetchedModels(
    [{ ...fetched("new-model"), custom: true, absentFromList: true }],
    [],
  );
  assert.equal("custom" in fresh, false);
  assert.equal("absentFromList" in fresh, false);
});

test("normalization keeps custom === true and ignores stored absentFromList", () => {
  const stored = { id: "manual-model", custom: true, absentFromList: true };
  const kept = settings.normalizeProviderModelConfig(stored, "xai");
  assert.equal(kept.custom, true);
  assert.equal("absentFromList" in kept, false);

  const forModal = settings.normalizeProviderModelConfig(stored, "xai", "chat", {
    includeAutoLimits: true,
  });
  assert.equal(forModal.custom, true);
  assert.equal("absentFromList" in forModal, false);

  for (const value of [false, "true", 1, null]) {
    const dropped = settings.normalizeProviderModelConfig(
      { id: "manual-model", custom: value },
      "xai",
    );
    assert.equal("custom" in dropped, false, `custom=${String(value)} should be dropped`);
  }
});

test("the save path strips absentFromList and autoLimits but persists custom", () => {
  const [model] = providerUtils.mergeFetchedModels(
    [],
    [providerUtils.createDraftModelConfig("xai", "manual-model")],
  );
  assert.equal(model.absentFromList, true);
  assert.ok(model.autoLimits);
  const persisted = settings.stripModelTransientFields(model);
  assert.equal("absentFromList" in persisted, false);
  assert.equal("autoLimits" in persisted, false);
  assert.equal(persisted.custom, true);
  // 保存路径确实走这条剥离函数；重新加载后只剩「自定义」。
  assert.match(providerModalSource, /nextModels\.map\(stripModelTransientFields\)/);
  const [reloaded] = settings.normalizeProviderModelConfigs([persisted], "xai");
  assert.equal(reloaded.custom, true);
  assert.equal("absentFromList" in reloaded, false);
});

test("badge i18n keys exist in zh-CN and en-US, are rendered, and not-listed wins", () => {
  const keys = [
    "settings.customModelBadge",
    "settings.customModelBadgeHint",
    "settings.absentFromListModelBadge",
    "settings.absentFromListModelBadgeHint",
  ];
  for (const key of keys) {
    assert.ok(zhSettingsSource.includes(`"${key}":`), `zh-CN missing ${key}`);
    assert.ok(enSettingsSource.includes(`"${key}":`), `en-US missing ${key}`);
    assert.ok(providerModalViewSource.includes(`"${key}"`), `view does not use ${key}`);
  }
  assert.match(zhSettingsSource, /"settings\.customModelBadge": "自定义"/);
  assert.match(zhSettingsSource, /"settings\.customModelBadgeHint": "手动添加的模型"/);
  assert.match(zhSettingsSource, /"settings\.absentFromListModelBadge": "未返回"/);
  assert.match(
    zhSettingsSource,
    /"settings\.absentFromListModelBadgeHint": "本次获取的模型列表里没有这个模型"/,
  );
  assert.match(providerModalViewSource, /<ModelListPresenceBadge model=\{model\} t=\{t\} \/>/);
  // 两者都成立时显示「未返回」：absentFromList 分支先于 custom 判定。
  assert.match(
    providerModalViewSource,
    /const badge = model\.absentFromList\s*\?[\s\S]*?absentFromListModelBadge[\s\S]*?: model\.custom/,
  );
});

test("the NEW badge stays for the whole modal session (no fade/remove timers)", () => {
  for (const source of [providerModalSource, providerModalViewSource]) {
    assert.doesNotMatch(source, /NEW_MODEL_BADGE_DURATION_MS|NEW_MODEL_BADGE_FADE_MS/);
    assert.doesNotMatch(source, /modelBadgeTimersRef/);
    assert.doesNotMatch(source, /"fading"/);
  }
  // 排序安定延时保留；新增标记仍由 findNewModelIds 决定。
  assert.match(providerModalSource, /NEW_MODEL_SORT_DELAY_MS = 1_200/);
  assert.match(providerModalSource, /findNewModelIds\(modelsRef\.current, nextModels\)/);
  // 视图仍渲染「新增」徽标。
  assert.match(providerModalViewSource, /isNewModel \? \(/);
  assert.match(providerModalViewSource, /t\("settings\.newModelBadge"\)/);
});
