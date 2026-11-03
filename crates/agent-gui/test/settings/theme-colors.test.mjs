import assert from "node:assert/strict";
import test from "node:test";
import { createTsModuleLoader } from "../helpers/load-ts-module.mjs";

const theme = createTsModuleLoader().loadModule("@liveagent/ui/lib/theme/themeColors.ts");

function fakeRoot() {
  const vars = new Map();
  return {
    vars,
    root: {
      style: {
        setProperty: (name, value) => vars.set(name, value),
        removeProperty: (name) => vars.delete(name),
      },
    },
  };
}

test("theme colors normalize to #rrggbb palettes and known presets", () => {
  assert.deepEqual(
    theme.normalizeThemeColors({
      preset: "sage",
      light: { background: "#CCE8CF", foreground: "#1F2A24" },
    }),
    { preset: "sage", light: { background: "#cce8cf", foreground: "#1f2a24" } },
  );
  // 非法颜色整块丢弃；未知预设也不保留。
  assert.equal(
    theme.normalizeThemeColors({ preset: "nope", light: { background: "red", foreground: "#000" } }),
    undefined,
  );
  assert.equal(theme.normalizeThemeColors(null), undefined);
});

test("presets apply per mode and custom palettes win only when selected", () => {
  const sage = theme.resolveThemePalette({ preset: "sage" }, "dark");
  assert.equal(sage.background, "#16211a");

  const custom = { preset: "custom", light: { background: "#fafafa", foreground: "#111111" } };
  assert.deepEqual(theme.resolveThemePalette(custom, "light"), {
    background: "#fafafa",
    foreground: "#111111",
  });
  // 深色没有自定义值时返回 undefined，回落到内置深色主题。
  assert.equal(theme.resolveThemePalette(custom, "dark"), undefined);
  assert.equal(theme.resolveThemePalette(undefined, "light"), undefined);
});

test("derived surfaces follow the palette instead of staying white", () => {
  const light = theme.buildThemeCssVars({ background: "#cce8cf", foreground: "#1f2a24" }, "light");
  assert.notEqual(light.background, light.foreground);
  assert.equal(light.card, light.background, "浅色卡片与背景同色");
  assert.notEqual(light["muted-foreground"], light.foreground);
  assert.notEqual(light.border, light.background);

  const dark = theme.buildThemeCssVars({ background: "#16211a", foreground: "#d7e6db" }, "dark");
  // 深色卡片要比背景亮一点，而不是回到默认的灰。
  assert.notEqual(dark.card, dark.background);
  assert.equal(dark["card-foreground"], dark.foreground);
});

test("applying a palette writes CSS variables and clears them on reset", () => {
  const { root, vars } = fakeRoot();
  theme.applyThemeColors(root, { preset: "sage" }, "light");
  assert.ok(vars.get("--background"));
  assert.ok(vars.get("--card"));
  assert.equal(vars.size > 5, true);

  theme.applyThemeColors(root, undefined, "light");
  assert.equal(vars.size, 0);
});

test("theme colors survive the local UI settings projection", async () => {
  // 反漂移锁：themeColors 是 UI 本地设置，必须同时出现在读取、返回与写入投影里，
  // 否则重进设置时会被静默丢弃（曾出现：回主页再进设置，预设被重置为默认）。
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(
    new URL("../../../agent-gui/src/lib/settings/storage.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /themeColors\?: unknown;/);
  assert.match(source, /themeColors: normalizeThemeColors\(parsed\?\.themeColors\)/);
  assert.match(source, /themeColors: localUi\.themeColors/);
  assert.match(source, /themeColors: settings\.themeColors/);
  // 只有配色变化也要触发落盘（否则改完颜色不保存）。
  assert.match(source, /hasChanged\(prev\.themeColors, next\.themeColors\)/);
  assert.match(source, /themeColors: next\.themeColors/);
});

test("switching presets remembers the last custom palette", () => {
  const custom = { preset: "custom", light: { background: "#fafafa", foreground: "#111111" } };

  // 切到预设：自定义色仍保留在存储里，之后再选「自定义」能回到它。
  const sage = theme.withThemePreset(custom, "sage");
  assert.equal(sage.preset, "sage");
  assert.deepEqual(sage.light, custom.light);

  // 「默认」只清 preset，外观回内置色，但自定义色照样留着。
  const reset = theme.withThemePreset(custom, "default");
  assert.equal(reset.preset, undefined);
  assert.deepEqual(reset.light, custom.light);
  assert.equal(theme.resolveThemePalette(reset, "light"), undefined);

  // 选回「自定义」：直接恢复上次的颜色。
  const restored = theme.withCustomPreset(sage, "light", { background: "#ffffff", foreground: "#000000" });
  assert.equal(restored.preset, "custom");
  assert.deepEqual(theme.resolveThemePalette(restored, "light"), custom.light);

  // 没有历史自定义色时，以当前生效色作为起点。
  const seeded = theme.withCustomPreset(undefined, "light", {
    background: "#123456",
    foreground: "#abcdef",
  });
  assert.equal(seeded.preset, "custom");
  assert.deepEqual(seeded.light, { background: "#123456", foreground: "#abcdef" });
});

test("the custom preset state survives settings normalization", async () => {
  // 关键回归：`custom` 不在可选预设列表里，归一化时曾被当成非法值丢掉，
  // 表现为「手动取色后下拉回到默认、颜色也不生效」。
  const normalized = theme.normalizeThemeColors({
    preset: "custom",
    light: { background: "#fafafa", foreground: "#111111" },
  });
  assert.equal(normalized.preset, "custom");

  const settingsLoader = createTsModuleLoader().loadModule("src/lib/settings/index.ts");
  const settings = settingsLoader.normalizeSettings({
    themeColors: { preset: "custom", light: { background: "#fafafa", foreground: "#111111" } },
  });
  assert.equal(settings.themeColors.preset, "custom");
  assert.deepEqual(theme.resolveThemePalette(settings.themeColors, "light"), {
    background: "#fafafa",
    foreground: "#111111",
  });
});

test("theme background normalizes the path and clamps opacity", () => {
  const settingsLoader = createTsModuleLoader().loadModule("src/lib/settings/index.ts");
  const kept = settingsLoader.normalizeSettings({
    themeBackground: { path: " C:/pics/bg.png ", opacity: 3 },
  });
  assert.deepEqual(kept.themeBackground, { path: "C:/pics/bg.png", opacity: 1 });

  const clamped = settingsLoader.normalizeSettings({
    themeBackground: { path: "C:/pics/bg.png", opacity: -1 },
  });
  assert.equal(clamped.themeBackground.opacity, 0);

  // 没有路径 = 关闭背景，不保留半截配置。
  const dropped = settingsLoader.normalizeSettings({ themeBackground: { opacity: 0.5 } });
  assert.equal("themeBackground" in dropped, false);
});

test("theme background survives the local UI settings projection", async () => {
  const { readFileSync } = await import("node:fs");
  const source = readFileSync(
    new URL("../../../agent-gui/src/lib/settings/storage.ts", import.meta.url),
    "utf8",
  );
  assert.match(source, /themeBackground\?: unknown;/);
  assert.match(source, /themeBackground: settings\.themeBackground/);
  assert.match(source, /hasChanged\(prev\.themeBackground \?\? null, next\.themeBackground \?\? null\)/);
  assert.match(source, /themeBackground: localUi\.themeBackground/);
});
