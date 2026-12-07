import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

/**
 * 「输入框为空也能澄清」的取数：宿主从转录里挑出上一轮对话（最后一条用户消息 +
 * 最后一段助手正文）喂给澄清模型；此外这里钉住两条快捷键接线：
 * 气泡编辑框沿用发送键、输入框 Ctrl/Shift+Enter 都是换行。
 */

const loader = createTsModuleLoader({
  mocks: {
    react: {
      useCallback: (fn) => fn,
      useEffect: (fn) => (fn(), () => {}),
      useRef: (initial) => ({ current: initial }),
    },
  },
});
const { readClarifyBackground } = loader.loadModule(
  "src/pages/chat/composer/useClarifyBackground.ts",
);

function readSource(relative) {
  return readFileSync(new URL(relative, import.meta.url), "utf8");
}

function userItem(text) {
  return {
    kind: "user",
    key: "u1",
    segmentIndex: 0,
    text,
    attachments: [],
    referencedConversations: [],
    timestamp: 1,
    isFromCompactedSegment: false,
  };
}

function assistantItem(rounds) {
  return {
    kind: "assistant",
    key: "a1",
    segmentIndex: 0,
    rounds: rounds.map((blocks, index) => ({ round: index + 1, blocks })),
    timestamp: 2,
    isFromCompactedSegment: false,
  };
}

test("the background is the last user message plus the last assistant answer", () => {
  const background = readClarifyBackground([
    userItem("上一句问题"),
    assistantItem([[{ kind: "text", id: "t1", text: "上一轮回答" }]]),
  ]);
  assert.match(background, /<user>\n上一句问题\n<\/user>/);
  assert.match(background, /<assistant>\n上一轮回答\n<\/assistant>/);
});

test("thinking and tool blocks never leak into the background", () => {
  const background = readClarifyBackground([
    userItem("问题"),
    assistantItem([
      [
        { kind: "thinking", id: "th", text: "内部推理" },
        { kind: "tool", key: "tool-1", item: { toolCall: { type: "toolCall", id: "c1", name: "Bash", arguments: {} } } },
        { kind: "text", id: "t2", text: "看得到的答案" },
      ],
    ]),
  ]);
  assert.match(background, /看得到的答案/);
  assert.doesNotMatch(background, /内部推理/);
});

test("missing reply yields no assistant section and an empty conversation yields nothing", () => {
  assert.equal(readClarifyBackground([]), "");
  const userOnly = readClarifyBackground([userItem("只有提问")]);
  assert.match(userOnly, /只有提问/);
  assert.doesNotMatch(userOnly, /<assistant>/);
  // 只有过程、没有正文的回合不算「上一轮回答」。
  const toolOnly = readClarifyBackground([
    userItem("问题"),
    assistantItem([[{ kind: "tool", key: "tool-2", item: { toolCall: { type: "toolCall", id: "c2", name: "Read", arguments: {} } } }]]),
  ]);
  assert.doesNotMatch(toolOnly, /<assistant>/);
});

test("a long conversation tail is trimmed from the front, keeping the newest part", () => {
  const long = "旧".repeat(5000) + "最新的结尾";
  const background = readClarifyBackground([userItem(long)]);
  assert.ok(background.length <= 4000 + 64, `unexpected length ${background.length}`);
  assert.match(background, /最新的结尾/);
});

test("the composer passes the background into the clarify session", () => {
  const bar = readSource("../../../agent-ui/src/pages/chat/ChatComposerBar.tsx");
  assert.match(bar, /readClarifyBackground\?: \(\) => string/);
  assert.match(bar, /clarifyBackgroundAvailable\?: boolean/);
  // 空草稿 + 有上下文时照常开面板，并把 background 交给会话。
  assert.match(bar, /clarifySession\.start\(draftText, background \? \{ background \} : undefined\)/);

  const chat = readSource("../../src/pages/ChatPage.tsx");
  assert.match(chat, /useReadClarifyBackground\(transcriptItems\)/);
  assert.match(chat, /clarifyBackgroundAvailable: hasConversationReply/);
});

test("the in-bubble editor reuses the composer send shortcut", () => {
  const bubble = readSource("../../../agent-ui/src/components/chat/EditableUserMessageBubble.tsx");
  assert.match(bubble, /shouldSendOnEnter\(event, readSendShortcut\(\)\)/);
  assert.match(bubble, /event\.nativeEvent\.isComposing/);
});
