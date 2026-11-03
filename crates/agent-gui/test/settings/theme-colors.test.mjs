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
