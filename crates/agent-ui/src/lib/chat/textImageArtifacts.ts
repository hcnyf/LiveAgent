/**
 * 从 assistant 正文里认出网络图片。
 *
 * 背景：聊天 markdown 的 `img` 只做**文字降级**（历史安全策略），正文里的
 * `![图](https://…)` 从来不会被当作图片加载；产物行又只收 `display_image` 工具结果。
 * 两头都不认，用户就会看到「模型明明给了图，产物区什么都没有」。
 *
 * 这里只负责"认出 URL"，不取图：真正的加载仍由本地反代（桌面）或浏览器（WebUI）
 * 完成，产物行把它合成为一条 `display_image`，复用已有的预览与灯箱。
 *
 * 只认 http/https：`data:` 走不了反代、相对路径在这里没有基准目录，两者都留给
 * markdown 的文字降级。
 */

/** 一条正文图片：URL 优先，alt 用于无障碍与灯箱标题。 */
export type TextImageRef = {
  url: string;
  alt?: string;
};

/** 单个回合最多收这么多张：正文里的图通常是个位数，防的是病态输出拖垮预览行。 */
const MAX_TEXT_IMAGES = 8;

/** markdown 图片：`![alt](url)`，允许 `<url>` 与 `"title"` 两种常见变体。 */
const MARKDOWN_IMAGE =
  /!\[([^\]]*)\]\(\s*<?(https?:\/\/[^\s<>()]+)>?(?:\s+(?:"[^"]*"|'[^']*'|\([^)]*\)))?\s*\)/gi;

/** 独立成行、且整行只有一个 URL：先按形态捕获，再判断像不像图片。 */
const BARE_URL_LINE = /^[ \t]*<?(https?:\/\/[^\s<>"']+)>?[ \t]*$/gim;

const IMAGE_EXTENSION = /\.(?:png|apng|jpe?g|jfif|pjpeg|gif|webp|avif|bmp|svg|ico)$/;
/** 图床常见形态：把格式放在查询里（Unsplash `?fm=jpg`、部分 CDN `?format=webp`）。 */
const IMAGE_FORMAT_KEYS = ["fm", "format", "ext", "type", "f"] as const;
const IMAGE_FORMAT_VALUE = /^(?:png|apng|jpe?g|jfif|pjpeg|gif|webp|avif|bmp|svg|ico)$/i;
/** 图片专用的主机前缀（`images.unsplash.com/photo-…` 这种连扩展名都没有）。 */
const IMAGE_HOST_PREFIX = /^(?:images?|img|photos?|pics?)\./i;

/**
 * 一条裸链接是不是图片。
 *
 * 判据刻意保守：扩展名、查询里的格式声明、图片专用主机前缀。三者都不占就当作普通
 * 链接——宁可不显示，也不要把一篇网页当成「加载失败的图片」塞进产物行。
 */
export function looksLikeImageUrl(raw: string): boolean {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    return false;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
  if (IMAGE_EXTENSION.test(parsed.pathname.toLowerCase())) return true;
  for (const key of IMAGE_FORMAT_KEYS) {
    const value = parsed.searchParams.get(key)?.trim() ?? "";
    if (IMAGE_FORMAT_VALUE.test(value)) return true;
  }
  return IMAGE_HOST_PREFIX.test(parsed.hostname);
}

/**
 * 去掉代码块与行内代码：文档里贴的示例 URL 不是"模型给我看的图"，
 * 收进产物行会凭空多出一堆无意义的图片。
 */
function stripCode(text: string) {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/~~~[\s\S]*?~~~/g, " ")
    .replace(/`[^`\n]*`/g, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
}

/** 常见转义（`&amp;`）还原成可请求的 URL；其余字符原样保留。 */
function normalizeUrl(raw: string) {
  return raw
    .trim()
    .replace(/&amp;/gi, "&")
    .replace(/[.,;:]+$/, "");
}

/**
 * 抽取正文里的网络图片（按出现顺序、按 URL 去重）。
 *
 * 纯函数、无依赖：产物行、行高估算与测试都直接调它。
 */
export function extractTextImageUrls(text: string): TextImageRef[] {
  // 绝大多数正文没有图片：先做一次廉价判断，别让每行都跑正则。
  if (!text?.includes("http")) return [];
  const source = stripCode(text);
  const found: TextImageRef[] = [];
  const seen = new Set<string>();

  const push = (rawUrl: string, alt?: string) => {
    if (found.length >= MAX_TEXT_IMAGES) return;
    const url = normalizeUrl(rawUrl);
    if (!/^https?:\/\//i.test(url) || seen.has(url)) return;
    seen.add(url);
    const label = alt?.replace(/\s+/g, " ").trim();
    found.push(label ? { url, alt: label } : { url });
  };

  for (const match of source.matchAll(MARKDOWN_IMAGE)) {
    push(match[2] ?? "", match[1]);
  }
  for (const match of source.matchAll(BARE_URL_LINE)) {
    const candidate = normalizeUrl(match[1] ?? "");
    if (looksLikeImageUrl(candidate)) push(candidate);
  }

  return found;
}
