import assert from "node:assert/strict";
import test from "node:test";
import { createDomTestEnv } from "../helpers/dom-test-env.mjs";

const EmptyIcon = () => null;
const LazyCollapseStub = ({ open, children }) => (open ? children() : null);

const env = await createDomTestEnv({
  mocks: {
    "@liveagent/ui/components/chat/LazyCollapse": { LazyCollapse: LazyCollapseStub },
    "./LazyCollapse": { LazyCollapse: LazyCollapseStub },
    "@liveagent/ui/components/IconSet": { ChevronDown: EmptyIcon },
    "@liveagent/ui/i18n/index": {
      useLocale: () => ({
        locale: "zh-CN",
        t: (key) =>
          ({
            "chat.work.running": "处理中",
            "chat.work.activity": "已处理",
          })[key] ?? key,
      }),
    },
    "@liveagent/ui/lib/shared/utils": {
      cn: (...values) => values.filter(Boolean).join(" "),
    },
  },
});

const { React, act, createRoot } = env;
const { AssistantWorkTrace } = env.loadModule(
  "@liveagent/ui/components/chat/AssistantWorkTrace.tsx",
);
const durations = env.loadModule("@liveagent/ui/lib/chat/workTraceDurations");

// 组件里的秒表读 Date.now()：接管时钟才能断言落定读数。
const realDateNow = Date.now;
let clock = 1_700_000_000_000;
Date.now = () => clock;
test.after(() => {
  Date.now = realDateNow;
});

function renderTrace(root, props) {
  act(() => {
    root.render(
      React.createElement(AssistantWorkTrace, {
        children: null,
        hasDetails: true,
        running: false,
        ...props,
      }),
    );
  });
}

function mount() {
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  return {
    container,
    root,
    label: () => container.querySelector("button")?.textContent ?? container.textContent ?? "",
    unmount: () => act(() => root.unmount()),
  };
}

test("a settled turn reports the measured elapsed, not the round-start proxy", () => {
  // 单轮思考：最后一轮在思考结束后才开始，于是 durationMs（只算到最后一轮开始）
  // 恰好≈思考时长。看着它跑完的回合必须用实测值。
  durations.clearWorkTraceDurationMs();
  const view = mount();
  const startedAt = 900_000_000_000;
  clock = startedAt;
  renderTrace(view.root, {
    running: true,
    startedAtMs: startedAt,
    trackKey: "turn-a:work-trace",
  });
  clock = startedAt + 60_000;
  renderTrace(view.root, {
    running: false,
    startedAtMs: undefined,
    durationMs: 5_000,
    trackKey: "turn-a:work-trace",
  });
  assert.match(view.label(), /已处理 1m0s/);
  view.unmount();
});

test("a turn only ever read from history falls back to the transcript proxy", () => {
  durations.clearWorkTraceDurationMs();
  const view = mount();
  renderTrace(view.root, {
    running: false,
    durationMs: 5_000,
    trackKey: "turn-b:work-trace",
  });
  assert.match(view.label(), /已处理 5s/);
  view.unmount();
});

test("a remount after settle reads the measured value back from the cache", () => {
  durations.clearWorkTraceDurationMs();
  durations.rememberWorkTraceDurationMs("turn-c:work-trace", 90_000);
  const view = mount();
  renderTrace(view.root, {
    running: false,
    durationMs: 5_000,
    trackKey: "turn-c:work-trace",
  });
  assert.match(view.label(), /已处理 1m30s/);
  view.unmount();
});

test("work trace durations are keyed, trimmed, and never invented without a key", () => {
  durations.clearWorkTraceDurationMs();
  assert.equal(durations.readWorkTraceDurationMs(undefined), undefined);
  assert.equal(durations.readWorkTraceDurationMs("missing"), undefined);
  durations.rememberWorkTraceDurationMs("k1", 1_234.7);
  assert.equal(durations.readWorkTraceDurationMs("k1"), 1_234);
  for (let index = 0; index < 300; index += 1) {
    durations.rememberWorkTraceDurationMs(`bulk-${index}`, index);
  }
  // 上限 256：最早的键被挤掉，最近的还在。
  assert.equal(durations.readWorkTraceDurationMs("bulk-0"), undefined);
  assert.equal(durations.readWorkTraceDurationMs("bulk-299"), 299);
});
