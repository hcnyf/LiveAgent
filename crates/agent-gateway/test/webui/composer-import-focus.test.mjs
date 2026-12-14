// crates/agent-gateway/test/webui/composer-import-focus.test.mjs
// Web 端附件导入（document 级 paste / 拖放 / 选文件）落地后的输入框焦点：
// 统一走 MentionComposer 句柄的 requestFocus()（「立即聚焦 + 渲染提交后补一次」），
// 且只在目标会话就是当前展示会话时才动焦点——后台 Pane 的导入不得抢焦点。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const webRoot = fileURLToPath(new URL("../../web", import.meta.url));
const uploadsSource = readFileSync(
  path.join(webRoot, "src/app/hooks/usePendingUploads.ts"),
  "utf8",
);

test("an imported file asks the composer for post-commit focus, never a bare focus()", () => {
  assert.match(uploadsSource, /composerRef\.current\?\.requestFocus\(\);/);
  // 裸 focus() 会被附件 chip 列表的重渲染吞掉，导入路径上不得再用。
  assert.doesNotMatch(uploadsSource, /composerRef\.current\?\.focus\(\);/);
});

test("the focus request stays behind the displayed-conversation guard", () => {
  assert.match(
    uploadsSource,
    /if \(isDisplayedConversation\(targetConversationId\)\) \{[\s\S]*?composerRef\.current\?\.requestFocus\(\);/,
  );
});

test("the document-level paste handler feeds the same single import path", () => {
  // document paste 与拖放都汇入 handleImportReadableFiles —— 焦点只有这一个调用点。
  assert.match(uploadsSource, /document\.addEventListener\("paste", handleDocumentPaste, true\)/);
  assert.match(uploadsSource, /void handleImportReadableFiles\(clipboardFiles, uploadTarget\);/);
  assert.equal((uploadsSource.match(/composerRef\.current\?\.requestFocus\(\);/g) ?? []).length, 1);
});
