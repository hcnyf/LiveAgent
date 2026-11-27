import { prepareImageProxyUrl } from "@liveagent/ui/lib/providers/proxy";
import { cn } from "@liveagent/ui/lib/shared/utils";
import { type ComponentProps, useEffect, useState } from "react";
import type { ExtraProps } from "streamdown";
import { MarkdownImageFallback } from "./MarkdownImageFallback";

/**
 * 聊天 markdown 里的 `<img>`。
 *
 * 历史行为：正文图片一律降级成一行斜体说明（不替用户向任意第三方发起请求）。代价是
 * 模型直接在回答里贴图（搜索结果、图床链接，很常见）时，用户什么也看不到。
 *
 * 现在的策略：`http(s)` 图片**照常显示**，但统一走宿主的加载通道——桌面端是本地反代
 * （`/image-proxy`：走应用代理、补 Referer 绕防盗链、有大小上限与短期缓存），WebUI
 * 没有反代时退回直连。失败仍然回到文字降级，不让一个死链把答案撑成一块空白。
 *
 * 交互取舍：点一下在原位展开/收起（纯 CSS 高度切换），不再往 markdown 里塞按钮——
 * 图片可能嵌在链接里，嵌套可点击元素既不合法也会抢走外链点击。需要灯箱、复制、另存时
 * 走答案下方「产物预览」那一行：同一张图在那里有完整的预览与操作菜单。
 *
 * 非 http(s)（相对路径、`liveagent-file:` 等）保持原样降级：聊天文本没有可信的
 * 基准目录，猜错了反而会显示一张不相干的图。
 */
type MarkdownImageProps = ComponentProps<"img"> & ExtraProps;

/** 折叠态高度上限：一屏内先看构图，点开再看细节。 */
const COLLAPSED_MAX_HEIGHT_CLASS = "max-h-136";

export function MarkdownImage(props: MarkdownImageProps) {
  const { src, alt, title } = props;
  const raw = typeof src === "string" ? src.trim() : "";
  const remote = /^https?:\/\//i.test(raw);
  const inline = /^data:image\//i.test(raw);
  const altText = typeof alt === "string" ? alt : undefined;
  const titleText = typeof title === "string" ? title : undefined;

  // 解析出来的可渲染地址：桌面端是反代 URL，WebUI 是原 URL。
  const [imageSrc, setImageSrc] = useState<string | null>(inline ? raw : null);
  const [failed, setFailed] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useEffect(() => {
    if (!remote) {
      setImageSrc(inline ? raw : null);
      setFailed(false);
      return;
    }
    let cancelled = false;
    setImageSrc(null);
    setFailed(false);
    void prepareImageProxyUrl(raw)
      .then((prepared) => {
        if (!cancelled) setImageSrc(prepared);
      })
      // 没有本地反代（WebUI / 反代未就绪）：退回直连，由浏览器自己取图。
      .catch(() => {
        if (!cancelled) setImageSrc(raw);
      });
    return () => {
      cancelled = true;
    };
  }, [inline, raw, remote]);

  if (!remote && !inline) return <MarkdownImageFallback {...props} />;
  if (failed) return <MarkdownImageFallback {...props} />;
  if (!imageSrc) {
    // 解析反代地址是一跳本地 IPC，通常一帧内完成；先占位，避免整段文字跳动。
    return (
      <span
        aria-hidden="true"
        className="my-2 inline-block h-24 w-40 animate-pulse rounded-xl bg-muted/40 align-middle"
        data-liveagent-markdown-image="loading"
      />
    );
  }

  return (
    <img
      src={imageSrc}
      alt={altText ?? ""}
      title={titleText ?? (altText ? undefined : raw)}
      loading="lazy"
      decoding="async"
      data-liveagent-markdown-image="remote"
      className={cn(
        "my-2 block h-auto w-auto max-w-full rounded-xl",
        "border border-border/60 bg-muted/10 object-contain",
        expanded ? "cursor-zoom-out" : cn(COLLAPSED_MAX_HEIGHT_CLASS, "cursor-zoom-in"),
      )}
      onClick={(event) => {
        // 图片可能嵌在 markdown 链接里（`[![图](src)](href)`）：点图只做展开，
        // 别顺手把外链也打开。
        event.stopPropagation();
        setExpanded((value) => !value);
      }}
      onError={() => {
        // 反代取不到（上游 403/防盗链/超时）时给直连一次机会，再失败才降级成文字。
        if (remote && imageSrc !== raw) {
          setImageSrc(raw);
          return;
        }
        setFailed(true);
      }}
    />
  );
}
