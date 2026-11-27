import type { ComponentProps } from "react";
import type { ExtraProps } from "streamdown";

/**
 * 聊天 markdown 里图片的**文字降级**：不加载图片，只把 alt/title 显示成一行斜体说明。
 *
 * 什么时候走到这里：图片地址不是 `http(s)`（相对路径、`liveagent-file:` 等，聊天文本没有
 * 可信的基准目录），或者远端图加载失败（死链 / 防盗链 / 反代取不到）。保留这一层是为了
 * 让"图挂了"退化成一句可读的文字，而不是一块空白。
 */
export function MarkdownImageFallback(props: ComponentProps<"img"> & ExtraProps) {
  const { alt, title } = props;
  const label =
    typeof alt === "string" && alt.trim()
      ? alt.trim()
      : typeof title === "string" && title.trim()
        ? title.trim()
        : "";
  if (!label) return null;
  return (
    <span
      className="text-xs italic text-muted-foreground"
      data-liveagent-markdown-image="text-fallback"
      title={label}
    >
      {label}
    </span>
  );
}
