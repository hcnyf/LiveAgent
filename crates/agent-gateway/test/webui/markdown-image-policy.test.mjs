import assert from "node:assert/strict";
import test from "node:test";

import { createWebModuleLoader } from "../helpers/load-web-module.mjs";

const loader = createWebModuleLoader({
  mocks: {
    "@streamdown/cjk": {
      cjk: {},
    },
    "@streamdown/code": {
      code: {},
    },
    "@streamdown/math": {
      math: {},
    },
    "@streamdown/mermaid": {
      mermaid: {},
    },
    streamdown: {
      Streamdown(props) {
        return { type: "Streamdown", props };
      },
      defaultRemarkPlugins: {},
      defaultRehypePlugins: {},
    },
    "./ui/button": {
      Button(props) {
        return { type: "Button", props };
      },
    },
    "../lib/shared/utils": {
      cn: (...parts) => parts.filter(Boolean).join(" "),
    },
  },
});

const markdownModule = loader.loadModule("@liveagent/ui/components/Markdown.tsx");
const imageFallbackModule = loader.loadModule(
  "@liveagent/ui/components/markdown/MarkdownImageFallback.tsx",
);

test("webui markdown image syntax also falls back to alt text", () => {
  // `markdownComponents.img` 现在是远程图渲染器（带 hook，不能当纯函数调用）；
  // 没有可信地址时的文字降级由 MarkdownImageFallback 承担。
  assert.equal(typeof markdownModule.markdownComponents.img, "function");
  const node = imageFallbackModule.MarkdownImageFallback({
    alt: "东门老街",
    title: "深圳夜景",
  });

  assert.ok(node);
  assert.equal(node.type, "span");
  assert.equal(node.props["data-liveagent-markdown-image"], "text-fallback");
  assert.equal(node.props.title, "东门老街");
  assert.equal(node.props.children, "东门老街");

  const empty = imageFallbackModule.MarkdownImageFallback({});
  assert.equal(empty, null);
});
