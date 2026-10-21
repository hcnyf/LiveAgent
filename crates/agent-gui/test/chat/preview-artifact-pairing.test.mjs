import assert from "node:assert/strict";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const loader = createTsModuleLoader();
const {
  collectWorkPreviewItems,
  filterPreviewArtifacts,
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
    filterPreviewArtifacts([svg, screenshot]).map((item) => item.toolCall.id),
    ["c1"],
  );
  // 反过来（截图先出现）同样只保留 SVG。
  assert.deepEqual(
    filterPreviewArtifacts([screenshot, svg]).map((item) => item.toolCall.id),
    ["c1"],
  );
});

test("same-stem and suffixed raster previews are treated as the SVG's bitmap", () => {
  const svg = displayable("c1", "charts/sunset.svg", "image/svg+xml");
  const sameStem = displayable("c2", "charts/sunset.png", "image/png");
  const suffixed = displayable("c3", "charts/Sunset_Preview.png", "image/png");

  assert.deepEqual(
    filterPreviewArtifacts([svg, sameStem, suffixed]).map((item) => item.toolCall.id),
    ["c1"],
  );
});

test("unrelated bitmaps and other directories are kept", () => {
  const svg = displayable("c1", "charts/sunset.svg", "image/svg+xml");
  const photo = displayable("c2", "charts/photo.png", "image/png");
  const otherDir = displayable("c3", "screenshots/overview.png", "image/png");

  assert.deepEqual(
    filterPreviewArtifacts([svg, photo, otherDir]).map((item) => item.toolCall.id),
    ["c1", "c2", "c3"],
  );
  // 没有 SVG 时不做配对删减。
  assert.deepEqual(
    filterPreviewArtifacts([photo, otherDir]).map((item) => item.toolCall.id),
    ["c2", "c3"],
  );
});

test("internal underscore previews never become artifacts, even across turns", () => {
  // 模型在后续回合重渲染后截的自检图：本回合没有 SVG 可配对，也不能当产物。
  const screenshot = displayable("c1", "_preview.png", "image/png");
  assert.deepEqual(filterPreviewArtifacts([screenshot]), []);
  assert.deepEqual(
    collectWorkPreviewItems([{ key: "e", block: { kind: "tool", key: "e", item: screenshot } }]),
    [],
  );
  // 不是下划线约定的同名文件仍按普通位图展示（可能是用户要的截图）。
  const named = displayable("c2", "preview.png", "image/png");
  assert.deepEqual(
    filterPreviewArtifacts([named]).map((item) => item.toolCall.id),
    ["c2"],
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

test("a screenshot-only turn falls back to the SVG it just wrote", () => {
  const svgSource = '<svg xmlns="http://www.w3.org/2000/svg"><rect width="10" height="10"/></svg>';
  const write = {
    toolCall: { id: "w1", name: "Write", arguments: { path: "pelican.svg", content: svgSource } },
    toolResult: {
      role: "toolResult",
      toolCallId: "w1",
      toolName: "Write",
      isError: false,
      details: { kind: "write", path: "pelican.svg", displayPath: "pelican.svg" },
      content: [],
    },
  };
  const screenshot = displayable("c1", "_preview.png", "image/png");

  const items = collectWorkPreviewItems([toolEntry(write), toolEntry(screenshot)]);
  assert.equal(items.length, 1);
  const [item] = items;
  assert.equal(item.toolCall.name, "Image");
  assert.equal(item.toolResult.details.images[0].path, "pelican.svg");
  assert.equal(item.toolResult.details.mimeType, "image/svg+xml");
  assert.equal(
    Buffer.from(item.toolResult.content[0].data, "base64").toString("utf8"),
    svgSource,
  );

  // 别的目录里的写入不算同一份产物。
  const otherDirWrite = {
    ...write,
    toolCall: { ...write.toolCall, id: "w2", arguments: { path: "other/pelican.svg", content: svgSource } },
    toolResult: { ...write.toolResult, details: { kind: "write", path: "other/pelican.svg", displayPath: "other/pelican.svg" } },
  };
  assert.deepEqual(collectWorkPreviewItems([toolEntry(otherDirWrite), toolEntry(screenshot)]), []);
});
