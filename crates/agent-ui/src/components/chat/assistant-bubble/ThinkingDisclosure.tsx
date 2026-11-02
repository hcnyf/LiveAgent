import { formatElapsedTime } from "@liveagent/ui/components/chat/AssistantWorkTrace";
import { LazyCollapse } from "@liveagent/ui/components/chat/LazyCollapse";
import { Markdown } from "@liveagent/ui/components/Markdown";
import { useLocale } from "@liveagent/ui/i18n/index";
import type { ChatFileLink } from "@liveagent/ui/lib/chat/chatFileLinks";
import { sliceStreamingMarkdownTail } from "@liveagent/ui/lib/chat/streamingRenderPolicy";
import { resolveThinkingDurationMs } from "@liveagent/ui/lib/chat/thinkingDurations";
import { useScrollFollow } from "@liveagent/ui/lib/chat-scroll/useScrollFollow";
import { cn } from "@liveagent/ui/lib/shared/utils";
import { useEffect, useRef, useState } from "react";
import { Brain, ChevronRight } from "../../IconSet";
import { useReaderDetached } from "../TranscriptReadingContext";
import { WORK_DISCLOSURE_MAX_HEIGHT_CLASS } from "./assistantBubbleUtils";

/**
 * One reasoning segment in the processing trace. Streams visibly while the
 * model is thinking ("思考中"), then settles into a collapsed "思考了 Xs" /
 * "思考过程" row whose body stays unmounted until the user expands it — the
 * reasoning text is never dropped from the transcript, only folded.
 */
export function ThinkingDisclosure(props: {
  text: string;
  /** Transcript-stable identity used to time the segment across remounts. */
  trackKey: string;
  /** Whether this segment is the one currently receiving reasoning deltas. */
  active: boolean;
  renderMode?: "streaming" | "static";
  readOnly?: boolean;
  workdir?: string;
  onOpenFileLink?: (link: ChatFileLink) => void;
}) {
  const {
    text,
    trackKey,
    active,
    renderMode = "static",
    readOnly = false,
    workdir,
    onOpenFileLink,
  } = props;
  const { t } = useLocale();
  // A segment born streaming starts open so the reasoning is watchable; once
  // it settles it folds back down — unless the user toggled it, after which
  // disclosure ownership stays with them.
  const [open, setOpen] = useState(active);
  const userOwnsDisclosureRef = useRef(false);
  const readerDetached = useReaderDetached();

  useEffect(() => {
    // 读者停在历史里时不折：折起来会把他正在看的内容抽走；等回到底部再补
    // （`readerDetached` 变化会重跑这个 effect）。
    if (!active && !userOwnsDisclosureRef.current && !readerDetached) setOpen(false);
  }, [active, readerDetached]);

  // Callback ref → state so the follow engine re-binds whenever LazyCollapse
  // mounts a fresh body (the element identity changes on every reopen).
  const [scrollViewport, setScrollViewport] = useState<HTMLDivElement | null>(null);
  const [scrollContent, setScrollContent] = useState<HTMLDivElement | null>(null);

  // Same reducer engine as the transcript viewport, minus the reattach zone
  // (there is no reserve band inside the scroller). A pure-CSS pin via
  // `flex-direction: column-reverse` was tried first, but WebKit does not keep
  // a reverse scroller anchored at the bottom while content streams in, and a
  // reverse scroller's scrollTop is always <= 0, so the transcript's
  // nested-wheel detection (scrollTop > 0) never let it consume wheel-up and
  // the block read as unscrollable. The ResizeObserver target must be the
  // inner content wrapper: once max-h clamps the scroller its border box stops
  // resizing while scrollHeight keeps growing. Follow only runs while the
  // segment streams; a settled segment reads top-down.
  // 读者已经翻到历史里（不在底部）时停止内部跟随：否则思考框会在他读旧内容
  // 的同时把新推理滚进来，滚动过程看起来就是内容在闪/在跑。
  useScrollFollow({
    viewport: scrollViewport,
    content: scrollContent,
    enabled: active && open && !readerDetached,
    config: { reattachZonePx: 0 },
  });

  // 传文本长度作为「还在出字」的证据：工具执行期间 active 仍为真，但那段时间
  // 不算思考（否则会显示几十分钟）。
  const durationMs = resolveThinkingDurationMs(trackKey, active, Date.now(), text.length);

  // 流式中只把尾部窗口交给 Markdown：视口高度上限（见 WORK_DISCLOSURE_MAX_HEIGHT_CLASS）
  // 本来只看得到尾部，而全文重排是 O(累计思考长度)/帧。落定后展开渲染全文。
  const displayText =
    active && renderMode === "streaming" ? sliceStreamingMarkdownTail(text) : text;
  const durationLabel = durationMs !== null ? formatElapsedTime(durationMs) : "";
  const settledLabel = durationLabel
    ? `${t("chat.thoughtFor")} ${durationLabel}`
    : t("chat.thinkingProcess");

  return (
    <div
      className="group/thinking min-w-0 max-w-full"
      data-thinking-disclosure=""
      data-thinking-active={active ? "" : undefined}
    >
      <button
        type="button"
        aria-expanded={open}
        aria-label={t("chat.thinkingProcess")}
        className={cn(
          "-mx-1.5 flex w-fit max-w-bleed-0p75rem cursor-pointer select-none items-center gap-1.5",
          "rounded-lg px-1.5 py-1",
          "text-left text-sm font-[450] text-foreground/60 transition-colors duration-150 hover:bg-foreground/[0.04] hover:text-foreground/75",
        )}
        onClick={() => {
          userOwnsDisclosureRef.current = true;
          setOpen((prev) => !prev);
        }}
      >
        <Brain className="size-3 shrink-0 text-foreground/45" />
        <span className={cn("min-w-0 truncate", active && "shimmer")}>
          {active ? t("chat.thinking") : settledLabel}
        </span>
        <ChevronRight
          className={cn(
            "size-3 shrink-0 text-foreground/40 opacity-0",
            "transition-[opacity,transform] duration-150 ease-out group-hover/thinking:opacity-100 group-focus-within/thinking:opacity-100",
            open ? "rotate-90" : "",
          )}
        />
      </button>

      <LazyCollapse open={open}>
        {() => (
          <div className="-mx-3 overflow-hidden px-3 pb-1 pt-1">
            <div
              ref={setScrollViewport}
              data-thinking-scroll=""
              className={WORK_DISCLOSURE_MAX_HEIGHT_CLASS}
            >
              <div ref={setScrollContent} className="border-l border-border/55 pl-3">
                <Markdown
                  content={displayText}
                  className="font-chat thinking-markdown"
                  renderMode={renderMode}
                  readOnly={readOnly}
                  workdir={workdir}
                  onOpenFileLink={onOpenFileLink}
                />
              </div>
            </div>
          </div>
        )}
      </LazyCollapse>
    </div>
  );
}
