import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function readSource(relative) {
  return readFileSync(new URL(relative, import.meta.url), "utf8");
}

test("the results card clamps by height and offers an expand toggle", () => {
  const card = readSource("../../../agent-ui/src/components/chat/SubagentResultsCard.tsx");
  // 默认按高度裁切、不按字符截断——展开后必须是完整正文。
  assert.match(card, /COLLAPSED_MAX_HEIGHT_PX\s*=\s*\d+/);
  assert.match(card, /maxHeight:\s*COLLAPSED_MAX_HEIGHT_PX/);
  // 只有真的超出高度才显示按钮：短结果不该多出一行控件。
  assert.match(card, /element\.scrollHeight > COLLAPSED_MAX_HEIGHT_PX/);
  // 展开/收起两个文案与 aria 状态。
  assert.match(card, /chat\.subagentResultsExpand/);
  assert.match(card, /chat\.subagentResultsCollapse/);
  assert.match(card, /aria-expanded=\{expanded\}/);
  assert.match(card, /onClick=\{\(\) => setExpanded/);
});

test("expanding must not make the toggle disappear", () => {
  const card = readSource("../../../agent-ui/src/components/chat/SubagentResultsCard.tsx");
  // 展开时没有高度限制，scrollHeight 等于自身高度；如果继续测量会把 overflows
  // 判成 false，按钮自己消失、也没法再收起。
  assert.match(card, /if \(!element \|\| expanded\) return;/);
});

test("the completion message keeps the full report instead of cutting at 1200 chars", () => {
  const message = readSource("../../src/lib/subagents/backgroundMessage.ts");
  assert.doesNotMatch(message, /MAX_SUMMARY_CHARS\s*=\s*1_200/);
  assert.match(message, /import \{ MAX_SUMMARY_CHARS \} from "\.\/types"/);
});
