// crates/agent-ui/src/components/chat/clarify/ClarifyPanel.tsx
// 输入补全候选面板：像代码补全一样一次给出 3 条候选（草稿原文 + 续写，或空输入
// 时「你可能想说的下一句」），点一条即写回输入框；「换一批」重新生成不同方向的候选。
import { Loader2, RefreshCw, WandSparkles, X } from "@liveagent/ui/components/IconSet";
import { useLocale } from "@liveagent/ui/i18n/index";
import { cn } from "@liveagent/ui/lib/shared/utils";
import { useLayoutEffect, useRef } from "react";
import { isClarifyListFollowing, pinClarifyListIfFollowing } from "./clarifyPanelScroll";
import { CLARIFY_EMPTY_COMPLETIONS_ERROR, type ClarifySessionState } from "./useClarifySession";

type ClarifyPanelProps = {
  state: ClarifySessionState;
  /** 用户点中一条候选：宿主把完整 text 写回输入框（只替换文本段）并关闭面板。 */
  onPick: (text: string) => void;
  /** 换一批：带上已给过的候选重新生成。 */
  onRegenerate: () => void;
  onRetry: () => void;
  onClose: () => void;
};

/**
 * 把候选拆成「草稿前缀」与「续写部分」：前缀弱化展示，续写正常色，让用户一眼看到
 * 补了什么。候选不以草稿开头（空草稿模式）时整条都算续写。
 */
function splitCompletion(text: string, draftText: string): { prefix: string; addition: string } {
  const draft = draftText.trim();
  if (draft && text.startsWith(draft)) {
    return { prefix: draft, addition: text.slice(draft.length) };
  }
  return { prefix: "", addition: text };
}

function CompletionText({ text, draftText }: { text: string; draftText: string }) {
  const { prefix, addition } = splitCompletion(text, draftText);
  return (
    <span className="min-w-0 flex-1 whitespace-pre-wrap break-words text-xs leading-relaxed">
      {prefix ? <span className="text-muted-foreground/65">{prefix}</span> : null}
      <span className="text-foreground/90">{addition}</span>
    </span>
  );
}

/** 浮在输入卡片正上方的补全面板：草稿引用 + 候选列表 + 底部「换一批」。 */
export function ClarifyPanel(props: ClarifyPanelProps) {
  const { state, onPick, onRegenerate, onRetry, onClose } = props;
  const { t } = useLocale();
  const listRef = useRef<HTMLDivElement>(null);
  const followRef = useRef(true);
  const asking = state.status === "asking";

  // 流式增量必须在绘制前钉底，否则最新行会闪一帧裁切。max-h 钳制后滚动
  // 容器自身不再长高，ResizeObserver 盯内部内容盒（换行/页脚挤占）。
  // biome-ignore lint/correctness/useExhaustiveDependencies: 候选/流式/状态是钉底触发信号，effect 体只写 scrollTop。
  useLayoutEffect(() => {
    pinClarifyListIfFollowing(listRef.current, followRef.current);
  }, [state.completions, state.streamingCompletions, state.status, state.error]);

  useLayoutEffect(() => {
    const viewport = listRef.current;
    if (!viewport || typeof ResizeObserver === "undefined") return;
    const content = viewport.firstElementChild;
    const observer = new ResizeObserver(() => {
      pinClarifyListIfFollowing(viewport, followRef.current);
    });
    observer.observe(viewport);
    if (content instanceof Element) observer.observe(content);
    return () => observer.disconnect();
  }, []);

  const errorText =
    state.error === CLARIFY_EMPTY_COMPLETIONS_ERROR ? t("chat.clarify.empty") : state.error;

  return (
    // 独立浮层：宽度与队列面板对齐（左右各收 0.75rem），与输入卡片留出间隙；
    // shrink-0 兜展开态——面板高度只受 max-h-[50vh] 钳制，不参与压缩。
    <div
      data-clarify-panel=""
      className={cn(
        "relative z-30 mx-auto mb-1.5 flex max-h-50vh min-h-0 w-inset-1p5rem",
        "max-w-720px shrink-0 flex-col overflow-hidden",
        "rounded-2xl border border-black/[0.055] bg-white/80 shadow-ui-clarifypanel-22 backdrop-blur-2xl backdrop-saturate-[165%]",
        "dark:border-white/[0.10] dark:bg-white/[0.06] dark:shadow-ui-clarifypanel-23",
      )}
    >
      <div className="flex shrink-0 items-center justify-between gap-2 px-3 py-1.5">
        <span className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <WandSparkles className="size-3.5 shrink-0" />
          <span className="shrink-0">{t("chat.clarify.title")}</span>
          {state.draftText ? (
            <span className="shrink-0 rounded-md bg-primary/10 px-1.5 py-0.5 text-tiny font-medium text-muted-foreground/80">
              {t("chat.clarify.draftLabel")}
            </span>
          ) : state.fromContext ? (
            // 空输入框模式：没有草稿，明确告诉用户候选是根据上一轮对话推断的。
            <span className="shrink-0 rounded-md bg-primary/10 px-1.5 py-0.5 text-tiny font-medium text-muted-foreground/80">
              {t("chat.clarify.fromContext")}
            </span>
          ) : null}
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label={t("chat.clarify.close")}
          title={t("chat.clarify.close")}
          className={cn(
            "inline-flex size-6 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors",
            "hover:bg-muted/60 hover:text-foreground",
          )}
        >
          <X className="size-3.5" />
        </button>
      </div>

      <div
        ref={listRef}
        data-clarify-messages=""
        className={cn(
          "chat-queue-scroll min-h-0 overflow-y-auto overscroll-contain px-3 pb-2",
          "[overflow-anchor:none] [scrollbar-width:none] [-ms-overflow-style:none] [&::-webkit-scrollbar]:hidden [&::-webkit-scrollbar]:size-0",
        )}
        onScroll={() => {
          const el = listRef.current;
          if (!el) return;
          followRef.current = isClarifyListFollowing(el);
        }}
      >
        <div className="flex flex-col gap-1.5">
          {state.status === "done"
            ? state.completions.map((completion) => (
                <button
                  key={completion.text}
                  type="button"
                  data-clarify-completion=""
                  onClick={() => onPick(completion.text)}
                  title={t("chat.clarify.useCompletion")}
                  className={cn(
                    "flex w-full items-start gap-2 rounded-xl border px-2.5 py-1.5 text-left transition-colors",
                    "border-border/40 bg-white/45 dark:border-white/[0.07] dark:bg-white/[0.03]",
                    "hover:border-primary/40 hover:bg-primary/[0.06] focus-visible:border-primary/45 focus-visible:outline-hidden",
                    "dark:hover:border-primary/40 dark:hover:bg-primary/[0.1]",
                  )}
                >
                  <CompletionText text={completion.text} draftText={state.draftText} />
                </button>
              ))
            : null}

          {asking
            ? state.streamingCompletions.map((text, index) => (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: 流式候选只在末尾增长，索引 key 稳定。
                  key={index}
                  className={cn(
                    "flex w-full items-start gap-2 rounded-xl border border-dashed px-2.5 py-1.5",
                    "border-border/40 opacity-75 dark:border-white/[0.08]",
                  )}
                >
                  <CompletionText text={text} draftText={state.draftText} />
                </div>
              ))
            : null}
          {asking ? (
            <div
              className={cn(
                "flex items-center gap-1.5 self-start rounded-xl bg-muted/60 px-2.5 py-1.5",
                "text-xs text-muted-foreground",
              )}
            >
              <Loader2 className="size-3 animate-spin" />
              {t("chat.clarify.thinking")}
            </div>
          ) : null}

          {state.status === "error" && errorText ? (
            <div
              className={cn(
                "flex items-center gap-2 self-start rounded-xl bg-destructive/10 px-2.5 py-1.5",
                "text-xs text-destructive",
              )}
            >
              <span className="min-w-0 flex-1">
                {t("chat.clarify.errorPrefix")}: {errorText}
              </span>
              <button
                type="button"
                onClick={onRetry}
                className={cn(
                  "inline-flex h-6 items-center gap-1 rounded-md px-1.5 text-xs font-medium",
                  "transition-colors hover:bg-destructive/15",
                )}
              >
                <RefreshCw className="size-3" />
                {t("chat.clarify.retry")}
              </button>
            </div>
          ) : null}
        </div>
      </div>

      {state.status === "done" || (asking && state.completions.length > 0) ? (
        <div
          className={cn(
            "flex shrink-0 items-center justify-end gap-2 border-t border-black/[0.05]",
            "px-2.5 py-1.5 dark:border-white/[0.08]",
          )}
        >
          <button
            type="button"
            data-clarify-regenerate=""
            disabled={asking}
            onClick={onRegenerate}
            className={cn(
              "inline-flex h-7 items-center gap-1",
              "rounded-full border border-black/[0.06] px-2.5",
              "text-xs font-medium text-muted-foreground transition-colors",
              "hover:bg-muted/60 hover:text-foreground dark:border-white/[0.12]",
              "disabled:pointer-events-none disabled:opacity-40",
            )}
          >
            <RefreshCw className={cn("size-3", asking && "animate-spin")} />
            <span className="whitespace-nowrap">{t("chat.clarify.regenerate")}</span>
          </button>
        </div>
      ) : null}
    </div>
  );
}
