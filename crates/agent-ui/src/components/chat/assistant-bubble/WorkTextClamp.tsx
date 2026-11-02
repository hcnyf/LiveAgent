import { useLocale } from "@liveagent/ui/i18n/index";
import { cn } from "@liveagent/ui/lib/shared/utils";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { WORK_DISCLOSURE_MAX_HEIGHT_CLASS } from "./assistantBubbleUtils";

/**
 * 处理过程中的正文（work 层里后面还有别的 entry 的 text）。
 *
 * 这类正文本来只给一个 213px 的内层滚动窗口——模型在工具调用前写的那一段话会被
 * 视觉上「截断」，用户既看不出还有内容，也不知道里面能滚。现在保留限高（work
 * trace 仍需紧凑），但溢出时给一个显式的展开/收起开关，内容不再被永久裁掉。
 */
export function WorkTextClamp(props: { children: ReactNode; className?: string }) {
  const { children, className } = props;
  const { t } = useLocale();
  const [expanded, setExpanded] = useState(false);
  const [overflowing, setOverflowing] = useState(false);
  const contentRef = useRef<HTMLDivElement | null>(null);

  // 每次渲染后量一次（正文在流式时会持续变高）；只在结论变化时写 state。
  useLayoutEffect(() => {
    const element = contentRef.current;
    if (!element || expanded) return;
    const next = element.scrollHeight > element.clientHeight + 4;
    setOverflowing((prev) => (prev === next ? prev : next));
  });

  return (
    <div className={cn("relative", className)}>
      <div
        ref={contentRef}
        className={expanded ? undefined : WORK_DISCLOSURE_MAX_HEIGHT_CLASS}
        data-work-text-clamp={expanded ? "expanded" : "clamped"}
      >
        {children}
      </div>
      {overflowing || expanded ? (
        <button
          type="button"
          onClick={() => setExpanded((prev) => !prev)}
          className={cn(
            "mt-1 rounded-md px-1.5 py-0.5 text-xs text-foreground/55",
            "transition-colors hover:bg-foreground/[0.05] hover:text-foreground/80",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
          )}
        >
          {expanded ? t("chat.work.collapseText") : t("chat.work.expandText")}
        </button>
      ) : null}
    </div>
  );
}
