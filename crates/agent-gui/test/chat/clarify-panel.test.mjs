// crates/agent-gui/test/chat/clarify-panel.test.mjs
// 输入补全候选面板与输入框接入：源码断言 + i18n 键清理。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const rootDir = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const abs = (rel) => path.join(rootDir, rel);
const read = (rel) => readFileSync(abs(rel), "utf8");
const panel = read("../agent-ui/src/components/chat/clarify/ClarifyPanel.tsx");
const bar = read("../agent-ui/src/pages/chat/ChatComposerBar.tsx");
const types = read("../agent-ui/src/components/chat/clarify/clarifyTypes.ts");

const loader = createTsModuleLoader({ mocks: {} });
const zhCommon = loader.loadModule(
  abs("../agent-ui/src/i18n/translations/zhCNCommon.ts"),
).ZH_CN_COMMON_TRANSLATIONS;
const enCommon = loader.loadModule(
  abs("../agent-ui/src/i18n/translations/enUSCommon.ts"),
).EN_US_COMMON_TRANSLATIONS;
const zhSettings = loader.loadModule(
  abs("../agent-ui/src/i18n/translations/zhCNSettings.ts"),
).ZH_CN_SETTINGS_TRANSLATIONS;
const enSettings = loader.loadModule(
  abs("../agent-ui/src/i18n/translations/enUSSettings.ts"),
).EN_US_SETTINGS_TRANSLATIONS;

test("panel renders completion cards that hand the full text to the host", () => {
  assert.match(panel, /state\.completions\.map\(/);
  assert.match(panel, /data-clarify-completion=""/);
  assert.match(panel, /onClick=\{\(\) => onPick\(completion\.text\)\}/);
  // 草稿前缀弱化、续写正常色，但点击回传的是完整 text。
  assert.match(panel, /function splitCompletion/);
  assert.match(panel, /state\.streamingCompletions\.map\(/);
});

test("panel has a regenerate button plus retry and close", () => {
  assert.match(panel, /data-clarify-regenerate=""/);
  assert.match(panel, /onClick=\{onRegenerate\}/);
  assert.match(panel, /t\("chat\.clarify\.regenerate"\)/);
  assert.match(panel, /onClick=\{onRetry\}/);
  assert.match(panel, /onClick=\{onClose\}/);
  assert.match(panel, /t\("chat\.clarify\.draftLabel"\)/);
  assert.match(panel, /t\("chat\.clarify\.fromContext"\)/);
});

test("panel no longer contains the question / option UI", () => {
  for (const legacy of [
    "onSubmitAnswers",
    "onGenerateNow",
    "ClarifyAnswer",
    "ClarifyQuestion",
    "ClarifyRound",
    "SettledRoundSummary",
    "OptionChoiceButton",
    "CustomChoiceRow",
    "radiogroup",
    "customPlaceholder",
    "roundLabel",
  ]) {
    assert.ok(!panel.includes(legacy), `ClarifyPanel still references ${legacy}`);
  }
  for (const legacy of ["ClarifyQuestion", "ClarifyOption", "ClarifyAnswer", "ClarifyRound"]) {
    assert.ok(!types.includes(`type ${legacy}`), `clarifyTypes still exports ${legacy}`);
  }
  // 宿主注入的流式执行器签名保持不变。
  assert.match(
    types,
    /export type RunClarifyTurn = \(\n {2}messages: ClarifyMessage\[\],\n {2}signal: AbortSignal,\n {2}onTextDelta\?: \(delta: string\) => void,\n\) => Promise<string>;/,
  );
});

test("composer writes a picked completion back into the text segment and keeps chips", () => {
  assert.match(
    bar,
    /useClarifySession\(\s*runClarifyTurn \?\? unavailableClarifyTurn,\s*clarifyContext,?\s*\)/,
  );
  assert.match(bar, /onPick=\{applyClarifyFinal\}/);
  assert.match(bar, /onRegenerate=\{clarifySession\.regenerate\}/);
  assert.match(bar, /onRetry=\{clarifySession\.retry\}/);
  assert.doesNotMatch(bar, /submitAnswers|generateNow|onFinal/);
  // 只替换文本段：附件/提及 chips 原样保留，然后关面板、聚焦。
  assert.match(bar, /draft\.segments\.filter\(\(segment\) => segment\.type !== "text"\)/);
  assert.match(bar, /\[\{ type: "text", text: finalText \}, \.\.\.preserved\]/);
  assert.match(
    bar,
    /clarifySession\.close\(\);\n\s+setClarifyOpen\(false\);\n\s+composer\.focus\(\);/,
  );
  // 空输入 + 有上一轮对话时按钮仍可用。
  assert.match(
    bar,
    /!clarifyEnabled \|\| \(!composerHasClarifiableText && !clarifyBackgroundAvailable\)/,
  );
});

test("legacy question i18n keys are removed and the new keys exist in zh and en", () => {
  const removed = [
    "chat.clarify.tabFallback",
    "chat.clarify.roundLabel",
    "chat.clarify.progress",
    "chat.clarify.submit",
    "chat.clarify.generate",
    "chat.clarify.customOption",
    "chat.clarify.customPlaceholder",
    "chat.clarify.multiHint",
    "chat.clarify.recommended",
    "chat.clarify.skipped",
  ];
  const added = ["chat.clarify.useCompletion", "chat.clarify.regenerate", "chat.clarify.empty"];
  for (const [locale, table] of [
    ["zh-CN", zhCommon],
    ["en-US", enCommon],
  ]) {
    for (const key of removed) assert.ok(!Object.hasOwn(table, key), `${locale} still has ${key}`);
    for (const key of added) assert.ok(Object.hasOwn(table, key), `${locale} is missing ${key}`);
  }
  const clarifyKeys = (table) =>
    Object.keys(table)
      .filter((key) => key.startsWith("chat.clarify."))
      .sort();
  assert.deepEqual(clarifyKeys(zhCommon), clarifyKeys(enCommon));
});

test("the feature is renamed to input completion while setting keys stay the same", () => {
  assert.equal(zhCommon["chat.clarify.title"], "补全输入");
  assert.equal(enCommon["chat.clarify.title"], "Complete input");
  assert.equal(zhSettings["settings.promptClarifyTitle"], "补全输入");
  assert.equal(enSettings["settings.promptClarifyTitle"], "Complete input");
  for (const table of [zhSettings, enSettings]) {
    for (const key of [
      "settings.promptClarifyToggleHint",
      "settings.promptClarifyModel",
      "settings.promptClarifyModelHint",
    ]) {
      assert.ok(Object.hasOwn(table, key), `${key} must keep its name`);
    }
  }
  assert.doesNotMatch(zhSettings["settings.promptClarifyToggleHint"], /澄清|追问/);
  assert.doesNotMatch(enSettings["settings.promptClarifyToggleHint"], /follow-up questions/);
});
