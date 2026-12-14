// crates/agent-gui/test/chat/composer-import-focus.test.mjs
// 附件导入完成后的输入框焦点：拖入（原生/浏览器）、粘贴、弹窗选文件三条入口
// 都先 await 导入再写 pending uploads，紧跟着的那次 focus() 会被附件 chip 列表
// 的重渲染吞掉。这里钉住两点：
//   1) 导入落地后统一走句柄的 requestFocus()（「立即聚焦 + 渲染提交后补一次」）；
//   2) 后台 Pane 的导入绝不抢焦点（isTargetDisplayed / isDisplayedConversation 守卫）。
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

function readSource(relativePath) {
  return readFileSync(new URL(relativePath, import.meta.url), "utf8");
}

function createHookHarness() {
  const refs = [];
  const states = [];
  let refIndex = 0;
  let stateIndex = 0;

  const react = {
    useRef(initialValue) {
      const index = refIndex++;
      refs[index] ??= { current: initialValue };
      return refs[index];
    },
    useState(initialValue) {
      const index = stateIndex++;
      if (!(index in states)) {
        states[index] = typeof initialValue === "function" ? initialValue() : initialValue;
      }
      const setState = (next) => {
        states[index] = typeof next === "function" ? next(states[index]) : next;
      };
      return [states[index], setState];
    },
    useCallback: (callback) => callback,
    useMemo: (factory) => factory(),
    useSyncExternalStore: (_subscribe, getSnapshot) => getSnapshot(),
    useEffect: () => undefined,
  };

  return {
    react,
    render(run) {
      refIndex = 0;
      stateIndex = 0;
      return run();
    },
  };
}

function mountPendingUploads({ invokeImpl, composer }) {
  const harness = createHookHarness();
  const loader = createTsModuleLoader({
    mocks: {
      react: harness.react,
      "@tauri-apps/api/core": {
        invoke: async (command, args) => invokeImpl(command, args),
      },
    },
  });
  const { usePendingUploads } = loader.loadModule("src/pages/chat/hooks/usePendingUploads.ts");
  const { createConversationUploadStore } = loader.loadModule(
    "src/pages/chat/conversations/conversationUploadStore.ts",
  );

  const params = {
    isAgentMode: true,
    workdir: "/ws/a",
    conversationId: "conv-a",
    uploadStore: createConversationUploadStore(),
    currentConversationIdRef: { current: "conv-a" },
    composerRef: { current: composer },
    setErrorMessage: () => {},
    addNotify: () => {},
  };
  return { hook: harness.render(() => usePendingUploads(params)) };
}

function spyComposer() {
  const calls = { focus: 0, requestFocus: 0 };
  return {
    calls,
    handle: {
      focus: () => {
        calls.focus += 1;
      },
      requestFocus: () => {
        calls.requestFocus += 1;
      },
    },
  };
}

function uploadedFile(relativePath) {
  return { relativePath, fileName: relativePath, kind: "text", sizeBytes: 1 };
}

const importOneFile = () => ({ files: [uploadedFile("shot.png")], skipped: [] });

test("an import into the displayed conversation asks the composer for post-commit focus", async () => {
  const composer = spyComposer();
  const { hook } = mountPendingUploads({ invokeImpl: importOneFile, composer: composer.handle });

  await hook.importReadableFilePaths(["/tmp/shot.png"]);

  assert.equal(composer.calls.requestFocus, 1);
  // 旧的裸 focus() 不得再出现在导入路径上——它会被附件列表的重渲染吞掉。
  assert.equal(composer.calls.focus, 0);
});

test("pasted clipboard files also ask for post-commit focus", async () => {
  const composer = spyComposer();
  const { hook } = mountPendingUploads({ invokeImpl: importOneFile, composer: composer.handle });

  await hook.importReadableFiles([new File(["png"], "clip.png", { type: "image/png" })]);

  assert.equal(composer.calls.requestFocus, 1);
  assert.equal(composer.calls.focus, 0);
});

test("a background-pane import must never steal the composer focus", async () => {
  const composer = spyComposer();
  const { hook } = mountPendingUploads({ invokeImpl: importOneFile, composer: composer.handle });

  await hook.importReadableFilePaths(["/tmp/shot.png"], {
    conversationId: "conv-b",
    workdir: "/ws/b",
  });

  assert.equal(composer.calls.requestFocus, 0);
  assert.equal(composer.calls.focus, 0);
});

test("the composer handle focuses immediately and re-applies after the render commits", () => {
  const composer = readSource("../../../agent-ui/src/components/chat/MentionComposer.tsx");
  // 立即聚焦 + 光标折叠到末尾。
  assert.match(composer, /const applyComposerFocus = useCallback\(\(\) => \{/);
  assert.match(composer, /el\.focus\(\{ preventScroll: true \}\);\s*\n\s*placeCaretAtEditorEnd\(\);/);
  // 提交后补焦：state nonce + effect（不靠 setTimeout 延时猜测）。
  assert.match(composer, /const \[focusRequestNonce, setFocusRequestNonce\] = useState\(0\)/);
  assert.match(composer, /if \(focusRequestNonce === 0\) return;/);
  assert.match(composer, /window\.requestAnimationFrame\(/);
  assert.match(composer, /window\.cancelAnimationFrame\(frame\)/);
  assert.match(composer, /requestFocus: requestComposerFocus,/);
  // 旧的 focus 句柄保留（其它调用点仍在用），且仍排在 requestFocus 之前。
  assert.ok(composer.indexOf("focus: () =>") < composer.indexOf("requestFocus:"));

  const model = readSource("../../../agent-ui/src/components/chat/MentionComposerModel.ts");
  assert.match(model, /requestFocus: \(\) => void;/);
});
