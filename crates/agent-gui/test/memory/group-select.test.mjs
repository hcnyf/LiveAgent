// crates/agent-gui/test/memory/group-select.test.mjs
// 项目（文件夹）级全选：分组勾选框的「未选/半选/全选」状态与切换语义。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const rootDir = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const abs = (rel) => path.join(rootDir, rel);
const loader = createTsModuleLoader({ mocks: {} });
const model = loader.loadModule(abs("../agent-ui/src/pages/settings/memory/panelModel.ts"));

function projectEntry(workdirHash, slug) {
  return {
    scope: "project",
    workdirHash,
    workdirPath: `D:/proj/${workdirHash}`,
    slug,
    memoryType: "project",
    description: slug,
    updatedAt: 1,
  };
}

const projectA = [projectEntry("hash-a", "a-one"), projectEntry("hash-a", "a-two")];
const projectB = [projectEntry("hash-b", "b-one"), projectEntry("hash-b", "b-two")];
const keysOf = (entries) => entries.map((entry) => model.entryKey(entry));

test("groupSelectionState distinguishes none / some / all for one folder", () => {
  const keys = keysOf(projectA);
  assert.equal(model.groupSelectionState(projectA, new Set()), "none");
  assert.equal(model.groupSelectionState(projectA, new Set([keys[0]])), "some");
  assert.equal(model.groupSelectionState(projectA, new Set(keys)), "all");
  assert.equal(model.groupSelectionState([], new Set(keys)), "none");
});

test("nextGroupSelectionKeys selects and clears only that folder", () => {
  const keysA = keysOf(projectA);
  const keysB = keysOf(projectB);

  // 空选择 + 点 A 组 → 只选中 A 组全部条目。
  const afterSelect = model.nextGroupSelectionKeys(projectA, new Set());
  assert.deepEqual([...afterSelect].sort(), [...keysA].sort());

  // 再次点 A 组（全选状态）→ 只取消 A 组。
  const afterClear = model.nextGroupSelectionKeys(projectA, afterSelect);
  assert.equal(afterClear.size, 0);

  // B 组有选择时，操作 A 组不得影响 B 组。
  const mixed = new Set([keysB[0]]);
  const afterOtherGroup = model.nextGroupSelectionKeys(projectA, mixed);
  assert.deepEqual(
    [...afterOtherGroup].sort(),
    [...new Set([...keysA, keysB[0]])].sort(),
  );

  // 半选的 A 组点一下 → 补全为全选，而不是清空。
  const partial = new Set([keysA[0], keysB[1]]);
  const completed = model.nextGroupSelectionKeys(projectA, partial);
  assert.ok(keysA.every((key) => completed.has(key)));
  assert.ok(completed.has(keysB[1]));
  // 不修改传入的集合。
  assert.equal(partial.has(keysA[1]), false);
});

test("project folder header renders a tri-state group checkbox", () => {
  const panel = readFileSync(
    abs("../agent-ui/src/pages/settings/memory/MemoryPanel.tsx"),
    "utf8",
  );

  assert.match(
    panel,
    /groupSelectionState\(group\.entries, selectedKeys\)/,
  );
  assert.match(panel, /checked=\{groupState === "all"\}/);
  assert.match(panel, /indeterminate=\{groupState === "some"\}/);
  assert.match(panel, /onCheckedChange=\{\(\) => toggleGroupSelection\(group\.entries\)\}/);
  assert.match(panel, /function toggleGroupSelection\(groupEntries: MemoryMeta\[\]\)/);
  assert.match(
    panel,
    /setSelectedKeys\(\(prev\) => nextGroupSelectionKeys\(groupEntries, prev\)\)/,
  );

  // 组头勾选框位于 <summary> 内：点击必须阻止默认折叠，否则勾选会连带收起文件夹。
  assert.match(panel, /event\.preventDefault\(\);\s*event\.stopPropagation\(\);/);
  assert.match(panel, /settings\.memoryGroupSelectAll/);
});

test("group select-all label exists in zh-CN and en-US", () => {
  const zh = readFileSync(abs("../agent-ui/src/i18n/translations/zhCNSettings.ts"), "utf8");
  const en = readFileSync(abs("../agent-ui/src/i18n/translations/enUSSettings.ts"), "utf8");
  assert.match(zh, /"settings\.memoryGroupSelectAll": "[^"]+"/);
  assert.match(en, /"settings\.memoryGroupSelectAll": "[^"]+"/);
});
