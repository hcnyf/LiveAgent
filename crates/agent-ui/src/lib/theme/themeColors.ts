/**
 * 自定义主题配色。
 *
 * 只让用户选「背景 / 前景」两个颜色，其余表面（卡片、弹层、muted、设置面板底色、
 * 边框）用 HSL 混色从这两个值派生——否则只换底色，卡片和侧栏还是白的，看起来很脏。
 *
 * 配色按浅/深两套分别保存：用户在浅色下挑的颜色不该影响深色下的阅读。
 */

export type ThemeMode = "light" | "dark";

export type ThemePalette = { background: string; foreground: string };

export type ThemeColors = {
  /** 预设 id；`custom` 表示用户手调过。 */
  preset?: string;
  light?: ThemePalette;
  dark?: ThemePalette;
};

export const THEME_PRESET_IDS = ["default", "sage", "sepia", "mist", "slate", "midnight"] as const;

export type ThemePresetId = (typeof THEME_PRESET_IDS)[number];

export const THEME_COLOR_PRESETS: ReadonlyArray<{
  id: ThemePresetId;
  light: ThemePalette | null;
  dark: ThemePalette | null;
}> = [
  { id: "default", light: null, dark: null },
  {
    id: "sage",
    light: { background: "#cce8cf", foreground: "#1f2a24" },
    dark: { background: "#16211a", foreground: "#d7e6db" },
  },
  {
    id: "sepia",
    light: { background: "#f7efdd", foreground: "#2b2419" },
    dark: { background: "#221d15", foreground: "#eadfcb" },
  },
  {
    id: "mist",
    light: { background: "#e6f2f1", foreground: "#1b2a2a" },
    dark: { background: "#14201f", foreground: "#d5e6e4" },
  },
  {
    id: "slate",
    light: { background: "#eff1f3", foreground: "#333a40" },
    dark: { background: "#1a1d20", foreground: "#c9cfd4" },
  },
  {
    id: "midnight",
    light: { background: "#e9eef4", foreground: "#243040" },
    dark: { background: "#101820", foreground: "#cbd8e4" },
  },
];

const HEX_COLOR = /^#[0-9a-f]{6}$/i;

export function normalizeThemeColor(input: unknown): string | undefined {
  return typeof input === "string" && HEX_COLOR.test(input.trim())
    ? input.trim().toLowerCase()
    : undefined;
}

function normalizePalette(input: unknown): ThemePalette | undefined {
  if (!input || typeof input !== "object") return undefined;
  const record = input as { background?: unknown; foreground?: unknown };
  const background = normalizeThemeColor(record.background);
  const foreground = normalizeThemeColor(record.foreground);
  return background && foreground ? { background, foreground } : undefined;
}

export function normalizeThemeColors(input: unknown): ThemeColors | undefined {
  if (!input || typeof input !== "object") return undefined;
  const record = input as { preset?: unknown; light?: unknown; dark?: unknown };
  // `custom` 不是可选预设项，但它是合法的存储状态（手调过颜色），必须保留。
  const preset =
    record.preset === "custom" ||
    (typeof record.preset === "string" &&
      (THEME_PRESET_IDS as readonly string[]).includes(record.preset))
      ? record.preset
      : undefined;
  const light = normalizePalette(record.light);
  const dark = normalizePalette(record.dark);
  if (!light && !dark && !preset) return undefined;
  return {
    ...(preset ? { preset } : {}),
    ...(light ? { light } : {}),
    ...(dark ? { dark } : {}),
  };
}

/**
 * 当前模式实际生效的调色板。
 *
 * `preset === "custom"` 才使用保存的自定义色；选的是具名预设就用预设色；`default`
 * （或缺失 preset）一律回内置色——即使工具栏里还留着上一次的自定义色，也不能在
 * 「默认」状态下偷偷生效。
 */
export function resolveThemePalette(
  colors: ThemeColors | undefined,
  mode: ThemeMode,
): ThemePalette | undefined {
  if (!colors) return undefined;
  if (colors.preset === "custom") return colors[mode];
  if (colors.preset) {
    const preset = THEME_COLOR_PRESETS.find((entry) => entry.id === colors.preset);
    return preset?.[mode] ?? undefined;
  }
  return undefined;
}

export function withThemePalette(
  colors: ThemeColors | undefined,
  mode: ThemeMode,
  palette: ThemePalette,
): ThemeColors {
  return {
    ...colors,
    preset: "custom",
    [mode]: { ...palette },
  };
}

/**
 * 切换预设：**保留**已保存的自定义色，这样之后再选「自定义」能回到上次手调的颜色。
 * 「默认」只清掉 preset（外观回内置色），自定义色仍留在存储里备用。
 */
export function withThemePreset(
  colors: ThemeColors | undefined,
  preset: ThemePresetId,
): ThemeColors | undefined {
  const next: ThemeColors = {
    ...colors,
    ...(preset === "default" ? { preset: undefined } : { preset }),
  };
  const hasCustom = Boolean(next.light || next.dark);
  if (!hasCustom && !next.preset) return undefined;
  return next;
}

/** 选中「自定义」：已有自定义色就用它，否则把当前生效的颜色存成自定义起点。 */
export function withCustomPreset(
  colors: ThemeColors | undefined,
  mode: ThemeMode,
  fallback: ThemePalette,
): ThemeColors {
  if (colors?.[mode]) return { ...colors, preset: "custom" };
  return withThemePalette(colors, mode, resolveThemePalette(colors, mode) ?? fallback);
}

type Hsl = { h: number; s: number; l: number };

function hexToHsl(hex: string): Hsl {
  const value = hex.replace("#", "");
  const r = Number.parseInt(value.slice(0, 2), 16) / 255;
  const g = Number.parseInt(value.slice(2, 4), 16) / 255;
  const b = Number.parseInt(value.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  if (max === min) return { h: 0, s: 0, l };
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h: number;
  if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
  else if (max === g) h = ((b - r) / d + 2) / 6;
  else h = ((r - g) / d + 4) / 6;
  return { h: h * 360, s, l };
}

/** 生成 Tailwind token 需要的 "H S% L%" 形式（tokens.css 用 hsl(var(--x)) 消费）。 */
function hslToken({ h, s, l }: Hsl): string {
  return `${Math.round(h)} ${Math.round(s * 100)}% ${Math.round(l * 100)}%`;
}

/** 在 HSL 空间里把 `base` 朝 `toward` 混 `ratio`（0~1）。 */
function mix(base: Hsl, toward: Hsl, ratio: number): Hsl {
  const hueDelta = ((toward.h - base.h + 540) % 360) - 180;
  return {
    h: (base.h + hueDelta * ratio + 360) % 360,
    s: base.s + (toward.s - base.s) * ratio,
    l: base.l + (toward.l - base.l) * ratio,
  };
}

const DARK_SURFACE_RATIO = { card: 0.07, muted: 0.09, border: 0.26, mutedForeground: 0.3 };
const LIGHT_SURFACE_RATIO = { card: 0, muted: 0.05, border: 0.12, mutedForeground: 0.35 };

/**
 * 把一对前景/背景色展开成整套 CSS 变量。返回的键不带 `--`，方便直接 setProperty。
 * 只覆盖会决定"表面观感"的 token：卡片、弹层、muted、设置面板、边框。
 */
export function buildThemeCssVars(palette: ThemePalette, mode: ThemeMode): Record<string, string> {
  const background = hexToHsl(palette.background);
  const foreground = hexToHsl(palette.foreground);
  const ratio = mode === "dark" ? DARK_SURFACE_RATIO : LIGHT_SURFACE_RATIO;

  const card = ratio.card === 0 ? background : mix(background, foreground, ratio.card);
  const muted = mix(background, foreground, ratio.muted);
  const active = mix(background, foreground, mode === "dark" ? 0.18 : 0.14);
  const tileHover = mix(background, foreground, mode === "dark" ? 0.12 : 0.08);
  const rail = mix(background, foreground, mode === "dark" ? 0.02 : 0.04);
  const border = mix(background, foreground, ratio.border);
  const mutedForeground = mix(foreground, background, ratio.mutedForeground);

  return {
    background: hslToken(background),
    foreground: hslToken(foreground),
    card: hslToken(card),
    "card-foreground": hslToken(foreground),
    popover: hslToken(card),
    "popover-foreground": hslToken(foreground),
    secondary: hslToken(muted),
    "secondary-foreground": hslToken(foreground),
    muted: hslToken(muted),
    "muted-foreground": hslToken(mutedForeground),
    accent: hslToken(muted),
    "accent-foreground": hslToken(foreground),
    "settings-rail": hslToken(rail),
    "settings-tile": hslToken(card),
    "settings-tile-hover": hslToken(tileHover),
    "settings-active": hslToken(active),
    "control-surface": hslToken(card),
    "segmented-track": hslToken(active),
    "segmented-selected": hslToken(background),
    border: hslToken(border),
    input: hslToken(border),
  };
}

const MANAGED_VARS = Object.keys(
  buildThemeCssVars({ background: "#ffffff", foreground: "#000000" }, "light"),
);

/** 把配色写到 <html>；`undefined` = 恢复内置主题（清掉我们写过的变量）。 */
export function applyThemeColors(
  root: HTMLElement | null,
  colors: ThemeColors | undefined,
  mode: ThemeMode,
): void {
  if (!root) return;
  const palette = resolveThemePalette(colors, mode);
  if (!palette) {
    for (const name of MANAGED_VARS) root.style.removeProperty(`--${name}`);
    return;
  }
  const vars = buildThemeCssVars(palette, mode);
  for (const [name, value] of Object.entries(vars)) {
    root.style.setProperty(`--${name}`, value);
  }
}
