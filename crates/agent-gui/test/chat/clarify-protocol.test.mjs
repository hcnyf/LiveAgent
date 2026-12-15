// crates/agent-gui/test/chat/clarify-protocol.test.mjs
// 输入补全协议：[CLARIFY_COMPLETIONS] + {"completions":[{"text":"..."}]}。
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const rootDir = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const abs = (rel) => path.join(rootDir, rel);
const loader = createTsModuleLoader({ mocks: {} });
const protocol = loader.loadModule(
  abs("../agent-ui/src/components/chat/clarify/clarifyProtocol.ts"),
);

const payload = (texts) =>
  `[CLARIFY_COMPLETIONS]\n${JSON.stringify({ completions: texts.map((text) => ({ text })) })}`;
const texts = (completions) => completions.map((completion) => completion.text);

test("marker + JSON parses into completion texts", () => {
  const draft = "帮我写一个脚本";
  const r = protocol.parseClarifyCompletions(
    payload([`${draft}，批量重命名图片`, `${draft}，把 CSV 转成 JSON`, `${draft}，定时清理日志`]),
    draft,
  );
  assert.deepEqual(texts(r), [
    "帮我写一个脚本，批量重命名图片",
    "帮我写一个脚本，把 CSV 转成 JSON",
    "帮我写一个脚本，定时清理日志",
  ]);
});

test("fenced JSON with or without the marker still parses", () => {
  const body = JSON.stringify({ completions: [{ text: "a b" }, { text: "a c" }] });
  assert.deepEqual(texts(protocol.parseClarifyCompletions("```json\n" + body + "\n```", "a")), [
    "a b",
    "a c",
  ]);
  assert.deepEqual(
    texts(protocol.parseClarifyCompletions("[CLARIFY_COMPLETIONS]\n```json\n" + body + "\n```", "a")),
    ["a b", "a c"],
  );
});

test("entries with missing or empty text are dropped", () => {
  const raw = `[CLARIFY_COMPLETIONS]\n${JSON.stringify({
    completions: [{}, { text: "" }, { text: "   " }, { label: "x" }, { text: "下一句" }, 42],
  })}`;
  assert.deepEqual(texts(protocol.parseClarifyCompletions(raw)), ["下一句"]);
});

test("more than 3 completions are truncated and duplicates removed", () => {
  const r = protocol.parseClarifyCompletions(payload(["一", "一", "二", "三", "四", "五"]));
  assert.equal(protocol.CLARIFY_MAX_COMPLETIONS, 3);
  assert.deepEqual(texts(r), ["一", "二", "三"]);
});

test("unparseable reply degrades to a single completion", () => {
  assert.deepEqual(texts(protocol.parseClarifyCompletions("就一句没有 JSON 的话")), [
    "就一句没有 JSON 的话",
  ]);
  // 有标记但 JSON 坏了：剥掉标记，整段正文当一条。
  assert.deepEqual(texts(protocol.parseClarifyCompletions("[CLARIFY_COMPLETIONS]\n继续写下去")), [
    "继续写下去",
  ]);
  // 缺 completions 字段也按单条兜底，不再退化成「开放问题」。
  const noField = protocol.parseClarifyCompletions('[CLARIFY_COMPLETIONS]\n{"items":[]}');
  assert.equal(noField.length, 1);
  assert.equal(protocol.parseClarifyCompletions("").length, 0);
});

test("legacy clarify markers are stripped", () => {
  assert.deepEqual(texts(protocol.parseClarifyCompletions("[CLARIFY_FINAL]\n旧协议终稿")), [
    "旧协议终稿",
  ]);
  assert.deepEqual(texts(protocol.parseClarifyCompletions(payload(["[CLARIFY_FINAL] 新句子"]))), [
    "新句子",
  ]);
});

test("completions are anchored to the verbatim draft", () => {
  const draft = "帮我看下这个 bug";
  // 模型只给了续写部分：草稿原文拼回前面。
  assert.deepEqual(texts(protocol.parseClarifyCompletions(payload(["，复现步骤在 issue 里"]), draft)), [
    "帮我看下这个 bug，复现步骤在 issue 里",
  ]);
  // 只差空白：用草稿原文替换前缀。
  assert.deepEqual(texts(protocol.parseClarifyCompletions(payload(["帮我看下这个bug，先看日志"]), draft)), [
    "帮我看下这个 bug，先看日志",
  ]);
  // 模型改写/纠正了草稿：整条丢弃，不写回被改过的原文。
  assert.deepEqual(texts(protocol.parseClarifyCompletions(payload(["帮我检查一下这个缺陷"]), draft)), []);
  // 等于草稿本身（没有续写）也丢弃。
  assert.deepEqual(texts(protocol.parseClarifyCompletions(payload([draft]), draft)), []);
  // 模型只改了大小写：前缀换回草稿原文，不重复拼接。
  assert.deepEqual(texts(protocol.parseClarifyCompletions(payload(["I want to add a flag"]), "i want")), [
    "i want to add a flag",
  ]);
  // 英文续写只给了后半句：补一个空格。
  assert.deepEqual(texts(protocol.parseClarifyCompletions(payload(["and add tests"]), "fix the bug")), [
    "fix the bug and add tests",
  ]);
});

test("clarifyStreamPreview hides partial markers and streams texts after the marker", () => {
  assert.deepEqual(protocol.clarifyStreamPreview(""), []);
  assert.deepEqual(protocol.clarifyStreamPreview("[CLARIFY_COMP"), []);
  assert.deepEqual(protocol.clarifyStreamPreview("[CLARIFY_COMPLETIONS]"), []);
  assert.deepEqual(protocol.clarifyStreamPreview('[CLARIFY_COMPLETIONS]\n{"completions":[{"te'), []);
  assert.deepEqual(
    protocol.clarifyStreamPreview('[CLARIFY_COMPLETIONS]\n{"completions":[{"text":"帮我写'),
    ["帮我写"],
  );
  assert.deepEqual(
    protocol.clarifyStreamPreview(
      '[CLARIFY_COMPLETIONS]\n{"completions":[{"text":"第一条\\n换行"},{"text":"第二',
    ),
    ["第一条\n换行", "第二"],
  );
  // 排除标记可能后的普通文本照常上屏（对应单条兜底）。
  assert.deepEqual(protocol.clarifyStreamPreview("一段普通文本"), ["一段普通文本"]);
});

test("system prompt makes the model a completion assistant that continues without rewriting", () => {
  const p = protocol.buildClarifySystemPrompt();
  assert.match(p, /completion assistant of a chat input box/);
  assert.match(p, /NOT a prompt polisher and NOT a requirements clarifier/);
  assert.match(p, /Do NOT rewrite, correct, rephrase, summarize or explain the draft/);
  assert.match(p, /MUST start with the draft copied verbatim, character for character/);
  assert.match(p, /If the draft stops mid-sentence, finish that sentence/);
  assert.match(p, /at most 1-2 sentences/);
  assert.match(p, /No essays, no bullet lists/);
  assert.match(p, /first person, the same language/);
  assert.match(p, /No greeting, preamble, quotes, code fences or headings/);
  assert.match(p, /exactly 3 completions that go in clearly different directions/);
});

test("system prompt covers empty-draft mode, regenerate and the strict output format", () => {
  const p = protocol.buildClarifySystemPrompt();
  assert.match(p, /Empty-draft mode: when the user message starts with "\[CLARIFY_CONTEXT\]"/);
  assert.match(p, /Never copy the note or the transcript into a completion/);
  assert.match(p, /"Already offered \(do not repeat\)"/);
  assert.match(p, /never repeat or lightly reword any of them/);
  assert.match(p, /First line exactly "\[CLARIFY_COMPLETIONS\]"/);
  assert.ok(p.includes('{"completions":[{"text":"..."},{"text":"..."},{"text":"..."}]}'));
  assert.match(p, /nothing before or after it/);
  // 旧的多轮问答协议已彻底移除。
  assert.doesNotMatch(p, /CLARIFY_QUESTIONS|CLARIFY_FINAL|CLARIFY_ANSWERS|FORM 1|options/);
});

test("system prompt carries workspace context only when given", () => {
  const p = protocol.buildClarifySystemPrompt({ workdir: "/repo/x", gitBranch: "main" });
  assert.match(p, /Workspace: \/repo\/x \(branch: main\)/);
  assert.doesNotMatch(protocol.buildClarifySystemPrompt(), /Workspace:/);
});

test("seed wraps a draft, and background mode keeps the context marker structure", () => {
  const draftSeed = protocol.buildClarifyBackgroundSeed({ draftText: " 写一半的话 ", background: "" });
  assert.match(draftSeed, /<draft>\n写一半的话\n<\/draft>/);
  assert.doesNotMatch(draftSeed, /\[CLARIFY_CONTEXT\]/);

  const bgSeed = protocol.buildClarifyBackgroundSeed({ draftText: "", background: "<user>\n上一句\n</user>" });
  assert.ok(bgSeed.startsWith("[CLARIFY_CONTEXT]"));
  assert.match(bgSeed, /<conversation>\n<user>\n上一句\n<\/user>\n<\/conversation>/);
  assert.match(bgSeed, /Never quote this note or the transcript back into a completion/);
});

test("regenerate seed lists previously offered completions", () => {
  const seed = protocol.buildClarifyRegenerateSeed("<draft>\nx\n</draft>", ["x 一", 'x "二"']);
  assert.ok(seed.startsWith("<draft>\nx\n</draft>"));
  assert.match(seed, /Already offered \(do not repeat\):/);
  assert.match(seed, /1\. "x 一"/);
  assert.match(seed, /2\. "x \\"二\\""/);
  assert.equal(protocol.buildClarifyRegenerateSeed("s", []), "s");
});

test("legacy multi-round API is gone", () => {
  for (const name of [
    "parseClarifyTurn",
    "normalizeClarifyQuestions",
    "buildClarifyAnswersMessage",
    "CLARIFY_FORCE_FINAL_INSTRUCTION",
    "CLARIFY_MAX_ROUNDS",
    "CLARIFY_QUESTIONS_MARKER",
    "CLARIFY_FINAL_MARKER",
    "CLARIFY_ANSWERS_MARKER",
  ]) {
    assert.equal(protocol[name], undefined, `${name} should be removed`);
  }
});

test("buildClarifyMessages prepends system", () => {
  const msgs = protocol.buildClarifyMessages([{ role: "user", content: "hi" }], { workdir: "/w" });
  assert.equal(msgs[0].role, "system");
  assert.equal(msgs.length, 2);
});
