// crates/agent-gui/test/chat/clarify-session.test.mjs
// 输入补全会话：单次调用直接出候选；换一批带上已给过的候选并整体替换。
import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const rootDir = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const abs = (rel) => path.join(rootDir, rel);

// React mock：hook 只用 useRef/useCallback/useSyncExternalStore，全部可空实现
// （测试只直测 createClarifySessionCore，hook 部分由宿主手测）。
const reactMock = {
  useState: (initial) => [initial, () => {}],
  useRef: (initial) => ({ current: initial }),
  useCallback: (fn) => fn,
  useEffect: (fn) => (fn(), () => {}),
  useSyncExternalStore: (subscribe, getSnapshot) => getSnapshot(),
};
const loader = createTsModuleLoader({ mocks: { react: reactMock } });
const mod = loader.loadModule(
  abs("../agent-ui/src/components/chat/clarify/useClarifySession.ts"),
);

const reply = (texts) =>
  `[CLARIFY_COMPLETIONS]\n${JSON.stringify({ completions: texts.map((text) => ({ text })) })}`;
const DRAFT = "帮我写个脚本";
const FIRST = reply([`${DRAFT}，批量重命名`, `${DRAFT}，转换格式`, `${DRAFT}，清理日志`]);
const SECOND = reply([`${DRAFT}，备份数据库`, `${DRAFT}，压缩图片`, `${DRAFT}，统计行数`]);
const texts = (state) => state.completions.map((completion) => completion.text);

test("start makes one call and yields completions", async () => {
  const seenInputs = [];
  const runTurn = async (messages) => {
    seenInputs.push(messages);
    return FIRST;
  };
  const session = mod.createClarifySessionCore(runTurn);
  await session.start(DRAFT);
  const s = session.getState();
  assert.equal(s.status, "done");
  assert.equal(s.draftText, DRAFT);
  assert.deepEqual(texts(s), [`${DRAFT}，批量重命名`, `${DRAFT}，转换格式`, `${DRAFT}，清理日志`]);
  assert.equal(seenInputs.length, 1, "a single call, no question rounds");
  const sent = seenInputs[0];
  assert.equal(sent.length, 2);
  assert.equal(sent[0].role, "system");
  assert.match(sent[0].content, /completion assistant/);
  assert.equal(sent[1].role, "user");
  assert.match(sent[1].content, /<draft>\n帮我写个脚本\n<\/draft>/);
});

test("regenerate sends previously offered completions and replaces the batch", async () => {
  const seenInputs = [];
  const runTurn = async (messages) => {
    seenInputs.push(messages);
    return seenInputs.length === 1 ? FIRST : SECOND;
  };
  const session = mod.createClarifySessionCore(runTurn);
  await session.start(DRAFT);
  await session.regenerate();
  const s = session.getState();
  assert.equal(s.status, "done");
  assert.deepEqual(texts(s), [`${DRAFT}，备份数据库`, `${DRAFT}，压缩图片`, `${DRAFT}，统计行数`]);
  const regenerateUser = seenInputs[1].at(-1);
  assert.equal(seenInputs[1].length, 2, "regenerate is still a single fresh call");
  assert.match(regenerateUser.content, /<draft>\n帮我写个脚本\n<\/draft>/);
  assert.match(regenerateUser.content, /Already offered \(do not repeat\):/);
  assert.match(regenerateUser.content, /批量重命名/);
  assert.match(regenerateUser.content, /清理日志/);

  // 第二次换批：前两批都在「已给过」里。
  await session.regenerate();
  const third = seenInputs[2].at(-1).content;
  assert.match(third, /批量重命名/);
  assert.match(third, /备份数据库/);
});

test("regenerate is a no-op unless a batch is shown", async () => {
  let calls = 0;
  const session = mod.createClarifySessionCore(async () => {
    calls += 1;
    throw new Error("boom");
  });
  await session.regenerate();
  assert.equal(calls, 0, "idle: nothing to regenerate");
  await session.start(DRAFT);
  assert.equal(session.getState().status, "error");
  await session.regenerate();
  assert.equal(calls, 1, "error: use retry instead");
});

test("error state then retry resends the same request", async () => {
  let fail = true;
  const seenInputs = [];
  const runTurn = async (messages) => {
    seenInputs.push(messages);
    if (fail) throw new Error("boom");
    return FIRST;
  };
  const session = mod.createClarifySessionCore(runTurn);
  await session.start(DRAFT);
  assert.equal(session.getState().status, "error");
  assert.match(session.getState().error, /boom/);
  fail = false;
  await session.retry();
  assert.equal(session.getState().status, "done");
  assert.equal(session.getState().completions.length, 3);
  assert.equal(seenInputs[1].at(-1).content, seenInputs[0].at(-1).content);
});

test("retry after a failed regenerate resends the regenerate request", async () => {
  let call = 0;
  const seenInputs = [];
  const runTurn = async (messages) => {
    call += 1;
    seenInputs.push(messages);
    if (call === 2) throw new Error("boom");
    return call === 1 ? FIRST : SECOND;
  };
  const session = mod.createClarifySessionCore(runTurn);
  await session.start(DRAFT);
  await session.regenerate();
  assert.equal(session.getState().status, "error");
  await session.retry();
  assert.match(seenInputs[2].at(-1).content, /Already offered/);
  assert.deepEqual(texts(session.getState())[0], `${DRAFT}，备份数据库`);
});

test("retry() is a no-op when status is not error", async () => {
  let calls = 0;
  const session = mod.createClarifySessionCore(async () => {
    calls += 1;
    return FIRST;
  });
  await session.start(DRAFT);
  await session.retry();
  assert.equal(calls, 1);
  assert.equal(session.getState().status, "done");
});

test("unparseable reply degrades to a single completion", async () => {
  const session = mod.createClarifySessionCore(async () => "，顺便加上单元测试");
  await session.start(DRAFT);
  const s = session.getState();
  assert.equal(s.status, "done");
  assert.deepEqual(texts(s), [`${DRAFT}，顺便加上单元测试`]);
});

test("a reply without any usable completion lands in error with the empty sentinel", async () => {
  const session = mod.createClarifySessionCore(async () => "[CLARIFY_COMPLETIONS]");
  await session.start(DRAFT);
  const s = session.getState();
  assert.equal(s.status, "error");
  assert.equal(s.error, mod.CLARIFY_EMPTY_COMPLETIONS_ERROR);
});

test("the multi-round question API is gone", () => {
  const session = mod.createClarifySessionCore(async () => FIRST);
  assert.equal(session.submitAnswers, undefined);
  assert.equal(session.generateNow, undefined);
  assert.equal(typeof session.regenerate, "function");
  const state = session.getState();
  assert.equal("rounds" in state, false);
  assert.equal("roundCount" in state, false);
  assert.equal("finalText" in state, false);
  assert.equal(mod.CLARIFY_MAX_ROUNDS, undefined);
});

test("completions stream while generating and the preview clears afterwards", async () => {
  const snapshots = [];
  const runTurn = async (_messages, _signal, onDelta) => {
    onDelta?.("[CLARIFY_COMP");
    onDelta?.('LETIONS]\n{"completions":[{"text":"帮我');
    onDelta?.('写个脚本，批量"},{"text":"帮我写');
    return FIRST;
  };
  const session = mod.createClarifySessionCore(runTurn);
  session.subscribe(() => snapshots.push(session.getState().streamingCompletions.slice()));
  await session.start(DRAFT);
  assert.ok(
    snapshots.every((list) => list.every((text) => !text.includes("CLARIFY") && !text.includes("{"))),
    "marker fragments and JSON never reach the preview",
  );
  assert.ok(snapshots.some((list) => list.length === 1 && list[0] === "帮我"));
  assert.ok(snapshots.some((list) => list.length === 2 && list[0] === "帮我写个脚本，批量"));
  assert.deepEqual(session.getState().streamingCompletions, []);
});

test("error turn clears the streaming preview", async () => {
  const session = mod.createClarifySessionCore(async (_m, _s, onDelta) => {
    onDelta?.('[CLARIFY_COMPLETIONS]\n{"completions":[{"text":"部分');
    throw new Error("boom");
  });
  await session.start(DRAFT);
  assert.equal(session.getState().status, "error");
  assert.deepEqual(session.getState().streamingCompletions, []);
});

test("close() during in-flight ask leaves state idle and produces no error afterwards", async () => {
  let rejectTurn;
  const runTurn = () =>
    new Promise((_resolve, reject) => {
      rejectTurn = reject;
    });
  const session = mod.createClarifySessionCore(runTurn);
  const pending = session.start(DRAFT);
  session.close();
  const abortLike = new Error("The operation was aborted");
  abortLike.name = "AbortError";
  rejectTurn(abortLike);
  await pending;
  const s = session.getState();
  assert.equal(s.status, "idle");
  assert.equal(s.error, null);
  assert.deepEqual(s.completions, []);
  assert.equal(s.draftText, "");
});

test("second start() aborts the first request and discards its stale completion", async () => {
  const pending = [];
  const signals = [];
  const runTurn = (_messages, signal) =>
    new Promise((resolve) => {
      signals.push(signal);
      pending.push(resolve);
    });
  const session = mod.createClarifySessionCore(runTurn);
  const first = session.start("old");
  const second = session.start(DRAFT);
  assert.equal(signals[0].aborted, true);
  assert.equal(signals[1].aborted, false);
  pending[0](reply(["old 旧候选"]));
  await first;
  assert.equal(session.getState().status, "asking");
  assert.deepEqual(session.getState().completions, []);
  pending[1](FIRST);
  await second;
  assert.equal(session.getState().status, "done");
  assert.equal(session.getState().draftText, DRAFT);
  assert.equal(session.getState().completions.length, 3);
});

test("regenerate keeps the current batch visible until the new one arrives", async () => {
  let resolveSecond;
  let call = 0;
  const runTurn = () => {
    call += 1;
    if (call === 1) return Promise.resolve(FIRST);
    return new Promise((resolve) => {
      resolveSecond = resolve;
    });
  };
  const session = mod.createClarifySessionCore(runTurn);
  await session.start(DRAFT);
  const pending = session.regenerate();
  assert.equal(session.getState().status, "asking");
  assert.equal(session.getState().completions.length, 3);
  resolveSecond(SECOND);
  await pending;
  assert.equal(texts(session.getState())[0], `${DRAFT}，备份数据库`);
});

test("subscribe fires on state changes and unsubscribe stops notifications", async () => {
  const session = mod.createClarifySessionCore(async () => FIRST);
  let calls = 0;
  const unsubscribe = session.subscribe(() => {
    calls += 1;
  });
  await session.start(DRAFT);
  assert.ok(calls > 0);
  const afterStart = calls;
  unsubscribe();
  session.close();
  assert.equal(calls, afterStart);
});

test("an empty draft seeds the session from the previous turn", async () => {
  const seenInputs = [];
  const runTurn = async (messages) => {
    seenInputs.push(messages);
    return reply(["接下来帮我把测试也补上", "顺便更新一下 README", "再跑一遍 lint"]);
  };
  const session = mod.createClarifySessionCore(runTurn);
  await session.start("", {
    background: "<user>\n上一句\n</user>\n\n<assistant>\n上一答\n</assistant>",
  });
  const state = session.getState();
  assert.equal(state.draftText, "");
  assert.equal(state.fromContext, true);
  assert.equal(state.status, "done");
  assert.equal(state.completions.length, 3);
  const userMessage = seenInputs[0].find((message) => message.role === "user");
  assert.match(userMessage.content, /^\[CLARIFY_CONTEXT\]/);
  assert.match(userMessage.content, /上一答/);
  assert.match(seenInputs[0][0].content, /Empty-draft mode/);
});

test("a real draft does not carry the context marker", async () => {
  const seenInputs = [];
  const session = mod.createClarifySessionCore(async (messages) => {
    seenInputs.push(messages);
    return FIRST;
  });
  await session.start(DRAFT);
  assert.equal(session.getState().fromContext, false);
  const userMessage = seenInputs[0].find((message) => message.role === "user");
  assert.doesNotMatch(userMessage.content, /\[CLARIFY_CONTEXT\]/);
});
