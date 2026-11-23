import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const memoryPanel = readFileSync(
  new URL("../../../agent-ui/src/pages/settings/memory/MemoryPanel.tsx", import.meta.url),
  "utf8",
);
const memorySettingsDrawer = readFileSync(
  new URL("../../../agent-ui/src/pages/settings/memory/MemorySettingsDrawer.tsx", import.meta.url),
  "utf8",
);
const organizerHistoryModal = readFileSync(
  new URL("../../../agent-ui/src/pages/settings/memory/OrganizerHistoryModal.tsx", import.meta.url),
  "utf8",
);

test("memory settings use shared form and navigation primitives", () => {
  assert.match(memoryPanel, /<Select\b/);
  assert.match(memoryPanel, /<SelectTrigger/);
  assert.match(memoryPanel, /<SelectItem/);
  assert.match(memoryPanel, /<Tabs\b/);
  assert.match(memoryPanel, /<TabsList/);
  assert.match(memoryPanel, /<TabsTrigger/);
  assert.match(memoryPanel, /<Textarea/);
  assert.doesNotMatch(memoryPanel, /<(?:button|select|option|textarea)\b/);

  assert.match(memorySettingsDrawer, /<DialogContent/);
  assert.match(memorySettingsDrawer, /<DialogBody/);
  assert.doesNotMatch(memorySettingsDrawer, /<Sheet/);
  assert.match(memorySettingsDrawer, /<Input\b/);
  assert.doesNotMatch(memorySettingsDrawer, /<(?:button|input)\b/);

  assert.match(organizerHistoryModal, /<Button\b/);
  assert.match(organizerHistoryModal, /<Checkbox\b/);
  assert.doesNotMatch(organizerHistoryModal, /<(?:button|input)\b/);
});

// 批量通过/删除：列表勾选框 + 批量操作条 + 数据层逐个执行。
// 这条锁住三件容易回退的事：勾选框不能塞进行按钮里、批量按钮必须复用确认弹层、
// 批量通过只处理"待审核且非日记"（日记不可审核）。
test("memory panel supports multi-select accept and delete", () => {
  const dataHook = readFileSync(
    new URL(
      "../../../agent-ui/src/pages/settings/memory/useMemoryPanelData.ts",
      import.meta.url,
    ),
    "utf8",
  );

  // 行内勾选框是 Button 的兄弟节点（Button 里不能再放按钮）。
  assert.match(memoryPanel, /<Checkbox\b/);
  assert.match(memoryPanel, /onCheckedChange=\{\(\) => toggleEntrySelection\(entry\)\}/);

  // 批量操作条：仅在选中时出现，删除走共享确认弹层。
  assert.match(memoryPanel, /\{selectedKeys\.size > 0 \?/);
  assert.match(memoryPanel, /settings\.memoryBatchAccept/);
  assert.match(memoryPanel, /settings\.memoryBatchDelete/);
  assert.match(memoryPanel, /<ConfirmDeletePopover/);

  // 全选只作用于当前可见列表。
  assert.match(memoryPanel, /toggleSelectAllVisible/);
  assert.match(memoryPanel, /visibleEntries\.map\(\(entry\) => entryKey\(entry\)\)/);

  // 数据层：批量通过过滤掉日记；两者都逐个执行并统计失败数。
  assert.match(dataHook, /async function acceptEntries/);
  assert.match(dataHook, /async function deleteEntries/);
  assert.match(
    dataHook,
    /targets\.filter\(\(entry\) => entry\.unreviewed && entry\.memoryType !== "daily"\)/,
  );
  assert.match(dataHook, /ok \+= 1/);
  assert.match(dataHook, /failed \+= 1/);
});
