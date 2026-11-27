import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

/**
 * 回归点：模型在回答里直接贴网络图（`![x](https://…)`）时，用户既看不到图，
 * 产物行也空着——聊天 markdown 的 `img` 只做文字降级，产物行又只收工具结果。
 *
 * 现在两侧同时补上：markdown 真渲染网络图（走本地反代，失败降级），产物行把正文里的
 * 图片 URL 合成为 `display_image`。这里钉住"怎么认 URL"与"怎么接线"。
 */

const loader = createTsModuleLoader();
const { extractTextImageUrls } = loader.loadModule("@liveagent/ui/lib/chat/textImageArtifacts.ts");
const { collectWorkPreviewItems } = loader.loadModule(
  "@liveagent/ui/components/chat/assistant-bubble/assistantBubbleUtils.ts",
);

function readSource(relative) {
  return readFileSync(new URL(relative, import.meta.url), "utf8");
}

function textEntry(key, text) {
  return {
    key,
    roundKey: "round-1",
    block: { kind: "text", key, text },
    runningToolCallIds: [],
    thinkingOpen: false,
  };
}

function toolEntry(key, url) {
  return {
    key,
    roundKey: "round-1",
    block: {
      kind: "tool",
      key,
      item: {
        toolCall: { type: "toolCall", id: key, name: "Image", arguments: { url } },
        toolResult: {
          role: "toolResult",
          toolCallId: key,
          toolName: "Image",
          isError: false,
          content: [{ type: "text", text: url }],
          details: {
            kind: "display_image",
            path: url,
            sourceType: "url",
            renderMode: "proxy",
            sourceUrl: url,
            images: [{ path: url, sourceType: "url", renderMode: "proxy", sourceUrl: url }],
          },
        },
      },
    },
    runningToolCallIds: [],
    thinkingOpen: false,
  };
}

test("text images are recognised in markdown images and bare image links", () => {
  const refs = extractTextImageUrls(
    [
      "看图：![架构图](https://cdn.example.com/a.png)",
      "",
      '![带标题](https://cdn.example.com/b.jpg "标题")',
      "",
      "https://cdn.example.com/c.webp",
      "",
      "这不是图片：https://example.com/page",
    ].join("\n"),
  );
  assert.deepEqual(
    refs.map((ref) => ref.url),
    [
      "https://cdn.example.com/a.png",
      "https://cdn.example.com/b.jpg",
      "https://cdn.example.com/c.webp",
    ],
  );
  // alt 保留给灯箱与无障碍；裸链接没有 alt。
  assert.equal(refs[0].alt, "架构图");
  assert.equal(refs[2].alt, undefined);
});

test("code blocks, relative paths and duplicates are not collected", () => {
  const refs = extractTextImageUrls(
    [
      "```md",
      "![示例](https://cdn.example.com/inside-code.png)",
      "```",
      "",
      "行内代码 `![x](https://cdn.example.com/inline-code.png)` 不算。",
      "相对路径 ![本地](./local.png) 与 data URL ![d](data:image/png;base64,AAA) 都不算。",
      "同一个地址只收一次：![a](https://cdn.example.com/same.png) 再看 ![b](https://cdn.example.com/same.png)",
    ].join("\n"),
  );
  assert.deepEqual(
    refs.map((ref) => ref.url),
    ["https://cdn.example.com/same.png"],
  );
});

test("escaped ampersands are normalised and the list is capped", () => {
  const escaped = extractTextImageUrls("![q](https://cdn.example.com/a.png?x=1&amp;y=2)");
  assert.equal(escaped[0].url, "https://cdn.example.com/a.png?x=1&y=2");

  const many = Array.from(
    { length: 12 },
    (_, index) => `![i${index}](https://cdn.example.com/${index}.png)`,
  ).join("\n");
  assert.equal(extractTextImageUrls(many).length, 8);
});

test("extensionless image links are still recognised", () => {
  // 回归点：Unsplash 这类 CDN 的图片地址没有扩展名，格式写在查询里
  // （`?fm=jpg&auto=format`）。只按扩展名判断会把整整一类图漏掉。
  assert.deepEqual(
    extractTextImageUrls(
      "https://images.unsplash.com/photo-1509635022432-0220ac12960b?fm=jpg&q=60&w=3000",
    ).map((ref) => ref.url),
    ["https://images.unsplash.com/photo-1509635022432-0220ac12960b?fm=jpg&q=60&w=3000"],
  );
  // 连查询都没有，但主机就是图片专用域。
  assert.equal(
    extractTextImageUrls("https://images.unsplash.com/photo-1567688993206-43c34131b21f").length,
    1,
  );
  // 普通网页链接不能被当成图片（否则产物行会多出一张「图片不可用」）。
  assert.deepEqual(extractTextImageUrls("https://example.com/news/2026/11/27"), []);
  assert.deepEqual(extractTextImageUrls("https://example.com/report?id=42"), []);
});

test("the answer layer feeds network images into the preview artifacts", () => {
  const items = collectWorkPreviewItems([], [
    textEntry("answer-1", "结果如下：\n\n![图](https://cdn.example.com/result.png)"),
  ]);
  assert.equal(items.length, 1);
  const details = items[0].toolResult.details;
  assert.equal(details.kind, "display_image");
  // 必须是 proxy 模式：产物行据此走本地反代，而不是让 WebView 直连第三方。
  assert.equal(details.renderMode, "proxy");
  assert.equal(details.sourceType, "url");
  assert.deepEqual(details.images, [
    {
      path: "https://cdn.example.com/result.png",
      sourceType: "url",
      renderMode: "proxy",
      sourceUrl: "https://cdn.example.com/result.png",
    },
  ]);
});

test("a URL already shown by the Image tool is not duplicated", () => {
  const url = "https://cdn.example.com/same.png";
  const items = collectWorkPreviewItems(
    [toolEntry("call-1", url)],
    [textEntry("answer-1", `如图 ![图](${url})`)],
  );
  assert.equal(items.length, 1);
  assert.equal(items[0].toolCall.id, "call-1");
});

test("text images never appear in the work layer alone", () => {
  // 工具层没有产物、答案层有图：仍然要出产物行（否则"什么都没产出"）。
  assert.equal(collectWorkPreviewItems([], [textEntry("answer-1", "![x](https://a.example/x.png)")])
    .length, 1);
  // 没有图就是空数组，别让产物行凭空出现。
  assert.deepEqual(collectWorkPreviewItems([], [textEntry("answer-1", "纯文字回答")]), []);
});

test("chat markdown renders remote images through the host image channel", () => {
  const markdown = readSource("../../../agent-ui/src/components/Markdown.tsx");
  assert.match(markdown, /img: MarkdownImage,/);

  const image = readSource("../../../agent-ui/src/components/markdown/MarkdownImage.tsx");
  // http(s) 走反代；取不到就直连；仍失败才降级成文字。
  assert.match(image, /prepareImageProxyUrl\(raw\)/);
  assert.match(image, /\.catch\(\(\) => \{\s*if \(!cancelled\) setImageSrc\(raw\);/);
  assert.match(image, /imageSrc !== raw/);
  // 点图只做原位展开：图片可能嵌在链接里，不能再套一个可点击元素。
  assert.match(image, /setExpanded\(\(value\) => !value\)/);
  // 非 http(s)（相对路径等）保持文字降级。
  assert.match(image, /if \(!remote && !inline\) return <MarkdownImageFallback \{\.\.\.props\} \/>;/);
});

test("jpeg and png aliases are recognised alongside the canonical names", () => {
  // Windows 上 jfif/pjpeg 很常见，apng 也是合法 PNG；这些别名不能漏。
  for (const ext of ["apng", "jfif", "pjpeg", "avif", "ico"]) {
    assert.equal(extractTextImageUrls(`https://cdn.example.com/a.${ext}`).length, 1, ext);
  }
  assert.equal(extractTextImageUrls("https://cdn.example.com/a?fm=pjpeg").length, 1);

  // 另存到工作区时的文件名扩展名表也要覆盖 avif/apng，否则会存成 `image.image`。
  const toolImages = readSource(
    "../../../agent-ui/src/components/chat/assistant-bubble/ToolImages.tsx",
  );
  assert.match(toolImages, /case "image\/avif":/);
  assert.match(toolImages, /case "image\/apng":/);
  assert.match(toolImages, /case "image\/vnd\.microsoft\.icon":/);
});

test("both transcript renderers pass the answer layer to the artifact collector", () => {
  const round = readSource(
    "../../../agent-ui/src/components/chat/assistant-bubble/RoundContent.tsx",
  );
  assert.match(round, /collectWorkPreviewItems\(layout\.work, layout\.answer\)/);

  const desktop = readSource("../../src/pages/chat/transcript/AssistantRenderUnit.tsx");
  assert.match(desktop, /collectWorkPreviewItems\(layout\.work, layout\.answer\)/);

  const rowModel = readSource("../../src/pages/chat/transcript/rowModel.ts");
  assert.match(rowModel, /collectWorkPreviewItems\(layout\.work, layout\.answer\)/);
});
