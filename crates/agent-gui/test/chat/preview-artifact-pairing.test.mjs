import assert from "node:assert/strict";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const {
  collectWorkPreviewItems,
  dropRasterizedSvgPreviews,
  isHiddenDisplayImage,
} = loader.loadModule("@liveagent/ui/components/chat/assistant-bubble/assistantBubbleUtils.ts");

function imageItem(id, images, extraDetails = {}) {
  return {
    toolCall: { id, name: "Image", arguments: {} },
    toolResult: {
      role: "toolResult",
      toolCallId: id,
      toolName: "Image",
      isError: false,
      details: { kind: "display_image", loadMode: "inline", images, ...extraDetails },
      content: [],
    },
  };
}

function displayable(id, path, mimeType) {
  return imageItem(id, [{ path, mimeType }]);
}

function toolEntry(item) {
  return { key: item.toolCall.id, block: { kind: "tool", key: item.toolCall.id, item } };
}

test("a rasterized preview of a displayed SVG is dropped from the artifact row", () => {
  const svg = displayable("c1", "pelican-sunset-bike.svg", "image/svg+xml");
  const screenshot = displayable("c2", "_preview.png", "image/png");

  // 这一轮的真实形态：先 Image(svg)，再 Image(headless Chrome 截的 _preview.png)。
  assert.deepEqual(
    dropRasterizedSvgPreviews([svg, screenshot]).map((item) => item.toolCall.id),
    ["c1"],
  );
  // 反过来（截图先出现）同样只保留 SVG。
  assert.deepEqual(
    dropRasterizedSvgPreviews([screenshot, svg]).map((item) => item.toolCall.id),
    ["c1"],
  );
});

test("same-stem and suffixed raster previews are treated as the SVG's bitmap", () => {
  const svg = displayable("c1", "charts/sunset.svg", "image/svg+xml");
  const sameStem = displayable("c2", "charts/sunset.png", "image/png");
  const suffixed = displayable("c3", "charts/Sunset_Preview.png", "image/png");

  assert.deepEqual(
    dropRasterizedSvgPreviews([svg, sameStem, suffixed]).map((item) => item.toolCall.id),
    ["c1"],
  );
});

test("unrelated bitmaps and other directories are kept", () => {
  const svg = displayable("c1", "charts/sunset.svg", "image/svg+xml");
  const photo = displayable("c2", "charts/photo.png", "image/png");
  const otherDir = displayable("c3", "screenshots/_preview.png", "image/png");

  assert.deepEqual(
    dropRasterizedSvgPreviews([svg, photo, otherDir]).map((item) => item.toolCall.id),
    ["c1", "c2", "c3"],
  );
  // 没有 SVG 时不做任何删减。
  assert.deepEqual(
    dropRasterizedSvgPreviews([photo, otherDir]).map((item) => item.toolCall.id),
    ["c2", "c3"],
  );
});

test("collectWorkPreviewItems skips hidden Image results and pairs the rest", () => {
  const svg = displayable("c1", "drawing.svg", "image/svg+xml");
  const screenshot = displayable("c2", "_preview.png", "image/png");
  const hidden = imageItem("c3", [{ path: "check.png", mimeType: "image/png" }], {
    hidden: true,
  });

  assert.equal(isHiddenDisplayImage(hidden.toolResult), true);
  assert.equal(isHiddenDisplayImage(svg.toolResult), false);

  const entries = [toolEntry(svg), toolEntry(screenshot), toolEntry(hidden)];
  assert.deepEqual(
    collectWorkPreviewItems(entries).map((item) => item.toolCall.id),
    ["c1"],
  );

  // 分组里的工具项也走同一套规则：SVG 与它的截图同组时只留 SVG。
  const grouped = [
    { key: "g", block: { kind: "toolGroup", key: "g", items: [svg, screenshot] } },
  ];
  assert.deepEqual(
    collectWorkPreviewItems(grouped).map((item) => item.toolCall.id),
    ["c1"],
  );
});
