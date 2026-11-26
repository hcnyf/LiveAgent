import { Bot, ChevronDown, ChevronUp } from "@liveagent/ui/components/IconSet";
import { Markdown } from "@liveagent/ui/components/Markdown";
import { useLocale } from "@liveagent/ui/i18n/index";
import { cn } from "@liveagent/ui/lib/shared/utils";
import { useLayoutEffect, useRef, useState } from "react";

/**
 * 折叠高度：约 9 行正文。够看清结果摘要，又不让一条后台结果把整个会话撑长。
 * 只按像素裁切、不按字符截断——展开后必须是完整正文。
 */
const COLLAPSED_MAX_HEIGHT_PX = 220;

/**
 * 后台子代理结果卡片。
 *
 * 位置与产物预览/代码块同级（普通内容区），不是用户气泡：这条消息是系统为了续跑
 * 自动生成的，用户并没有说这句话。正文里已经带了「系统回传」的标题与说明。
 *
 * 默认只露出前一段（超出折叠高度就收起），并给一个展开/收起按钮：结果常常是
 * 多段结构化文本，全文铺开会把后续对话挤出视野。
 */
export function SubagentResultsCard(props: { text: string }) {
  const { t } = useLocale();
  const [expanded, setExpanded] = useState(false);
  const [overflows, setOverflows] = useState(false);
  const bodyRef = useRef<HTMLDivElement | null>(null);

  useLayoutEffect(() => {
    const element = bodyRef.current;
    // 展开状态下不要再量：此时没有高度限制，scrollHeight 等于自身高度，
    // 会把 overflows 判成 false，按钮就自己消失了。
    if (!element || expanded) return;
    const measure = () => {
      setOverflows(element.scrollHeight > COLLAPSED_MAX_HEIGHT_PX + 2);
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [expanded]);

  return (
    <div
      className="w-full max-w-full rounded-xl border border-border/60 bg-foreground/[0.02] px-3 py-2"
      data-subagent-results=""
    >
      <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-foreground/80">
        <Bot className="size-3.5 shrink-0 text-foreground/50" />
        {t("chat.subagentResultsTitle")}
      </div>
      <div
        ref={bodyRef}
        className={cn("overflow-hidden", !expanded && "relative")}
        style={expanded ? undefined : { maxHeight: COLLAPSED_MAX_HEIGHT_PX }}
      >
        <Markdown content={props.text} className="font-chat text-sm text-foreground/85" />
      </div>
      {overflows ? (
        <button
          type="button"
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
          className={cn(
            "mt-1 flex w-fit cursor-pointer items-center gap-1 rounded px-1 py-0.5",
            "text-tiny font-medium text-muted-foreground/80 transition-colors",
            "hover:bg-foreground/[0.04] hover:text-foreground",
          )}
        >
          {expanded ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
          {expanded ? t("chat.subagentResultsCollapse") : t("chat.subagentResultsExpand")}
        </button>
      ) : null}
    </div>
  );
}
