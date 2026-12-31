import { ChatEmptyState } from "@liveagent/ui/components/chat/ChatEmptyState";
import { ReaderDetachedProvider } from "@liveagent/ui/components/chat/TranscriptReadingContext";
import { ChevronDown, Copy } from "@liveagent/ui/components/IconSet";
import { ContextMenuItem, ContextMenuPopup } from "@liveagent/ui/components/ui/context-menu";
import { useLocale } from "@liveagent/ui/i18n/index";
import { buildFloorEntries } from "@liveagent/ui/lib/chat-floor-nav/floorModel";
import { BOTTOM_REATTACH_ZONE_PX } from "@liveagent/ui/lib/chat-scroll/scrollFollowCore";
import { useScrollFollow } from "@liveagent/ui/lib/chat-scroll/useScrollFollow";
import { cn } from "@liveagent/ui/lib/shared/utils";
import { FloorNavRail } from "@liveagent/ui/pages/chat/transcript/FloorNavRail";
import { TranscriptWidthControls } from "@liveagent/ui/pages/chat/transcript/TranscriptWidthControls";
import {
  memo,
  type MouseEvent as ReactMouseEvent,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  isVerticalScrollRegion,
  nestedScrollerCanConsumeWheel,
  wheelDeltaToPx,
} from "./canvasDockWheel";
import { RowInteractionProvider, useRowInteractionStore } from "./rowInteraction";
import { TranscriptList, type TranscriptNavHandle } from "./TranscriptList";
import { HistorySwitchLoadingOverlay } from "./TranscriptLoadingStates";
import type { ChatTranscriptProps } from "./transcriptTypes";
import {
  resolveTranscriptSelectionText,
  type TranscriptContextMenuState,
  writeTextToClipboard,
} from "./transcriptUtils";

export type { ChatTranscriptProps } from "./transcriptTypes";

// Short and medium conversations paint directly. Only large transcripts keep
// the convergence gate that prevents a visible estimate-to-measure jump.
const DEFER_REVEAL_HISTORY_ITEM_THRESHOLD = 120;

export const ChatTranscript = memo(function ChatTranscript(props: ChatTranscriptProps) {
  const {
    conversationId,
    workspaceRoot,
    gitClient,
    followRef,
    hasModels,
    historyItems,
    hasMoreHistory,
    onLoadEarlierHistory,
    isHistorySwitching,
    isSending,
    showUsage,
    usageContextWindow,
    liveTranscriptStore,
    isCompactionRunning,
    bottomReservePx = 0,
    floatingOverhangPx = 0,
    composerCenterOffsetPx = 0,
    contentWidth,
    onContentWidthChange,
    onOpenFileLink,
    onResendFromEdit,
    onBranchConversation,
    branchPendingMessageId,
    onOpenSettings,
    onSuggestionSelect,
  } = props;
  const { locale } = useLocale();
  const showNoModelsState = !hasModels;
  const showStartChatState = hasModels && historyItems.length === 0 && !isSending;
  const shouldReserveTranscriptBottomSpace = !(showNoModelsState || showStartChatState);
  // The native viewport arrives via a callback ref → state so scroll-follow
  // and the virtualizer re-bind on identity changes. Keeping the transcript
  // off Base UI's custom ScrollArea also removes its per-scroll geometry,
  // computed-style and inherited CSS-variable work from WebKit's hot path.
  const [scrollViewport, setScrollViewport] = useState<HTMLDivElement | null>(null);
  const transcriptRootRef = useRef<HTMLDivElement | null>(null);
  // 底部停靠区：最新回复的子代理画布通过 portal 渲染在这里（正文滚动视口之外）。
  // 它的实测高度决定正文视口缩短多少、输入区让位多少。
  const [canvasDockEl, setCanvasDockEl] = useState<HTMLDivElement | null>(null);
  const [canvasDockHeight, setCanvasDockHeight] = useState(0);

  useLayoutEffect(() => {
    if (!canvasDockEl) {
      setCanvasDockHeight(0);
      return;
    }
    const measure = () => {
      const next = Math.ceil(canvasDockEl.getBoundingClientRect().height);
      setCanvasDockHeight((current) => (current === next ? current : next));
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(canvasDockEl);
    return () => observer.disconnect();
  }, [canvasDockEl]);

  // The reserve minimum doubles as the scroll-follow reattach zone: stopping
  // anywhere inside the reserve looks like "the bottom" to the user, so the
  // zone must stay >= this minimum for scroll-back-to-bottom to re-stick.
  // 底部停靠子代理画布时，正文视口在画布上方结束（画布 + 输入区占位都移到
  // 滚动视口之外），正文不再需要为输入区留一大段空白，只留一点呼吸间距。
  const hasCanvasDock = canvasDockHeight > 0;
  // 停靠区与输入区之间的占位：输入区浮层盖住的高度（含任务药丸的额外上探）。
  const composerSpacerPx = hasCanvasDock
    ? Math.ceil(bottomReservePx) + Math.ceil(floatingOverhangPx)
    : 0;
  const transcriptBottomReservePx = shouldReserveTranscriptBottomSpace
    ? hasCanvasDock
      ? 16
      : Math.max(BOTTOM_REATTACH_ZONE_PX, Math.ceil(bottomReservePx) + 12)
    : 0;

  const [transcriptContextMenu, setTranscriptContextMenu] =
    useState<TranscriptContextMenuState | null>(null);

  const closeTranscriptContextMenu = useCallback(() => {
    setTranscriptContextMenu(null);
  }, []);

  const { handle: scrollFollowHandle, following } = useScrollFollow({
    viewport: scrollViewport,
    listenerRoot: scrollViewport,
    trackKeys: true,
    // 回贴区为 0：只有真正到达底部（8px 容差内）才恢复跟随。192px 回贴区会在
    // 滚轮下行进入该区间的那一 tick 直接 pin 到底，读者看到的是正文突然上跳；
    // 到达底部后向下滚轮、手势落底、指针在底部释放仍会重新贴底。底部预留带
    // 仍以 BOTTOM_REATTACH_ZONE_PX 为最小值（见 transcriptBottomReservePx）。
    config: { reattachZonePx: 0 },
  });

  // 子代理画布停靠区（以及输入区让位等）在正文滚动视口之外：鼠标停在停靠区
  // 留白或周围滚轮时，原生滚轮事件不会落到正文视口，会话就滚不动。这里把
  // 视口之外、仍属于转录区域的滚轮转发成正文的滚动手势，并统一处理正文里的
  // 内层滚动区（代码块、思考/工具输出窗口）到边界后的链式滚动：
  // - 正文视口内的嵌套滚动区先自行滚动，滚到顶/底后继续滚外层正文；
  // - 停靠区留白/周围滚轮直接转发正文；
  // - 卡片内部还能滚的嵌套区域（画布内容）在对应方向优先自行滚动；
  // - 鼠标在子代理画布卡片内时滚到边界也不再转发正文，避免翻卡片时把会话滚走；
  // - Ctrl/⌘+滚轮留给画布缩放，不拦截；
  // - 在正文视口上派发一次合成的 wheel（不带冒泡，避免触发外层无关监听），让
  //   滚动跟随引擎按真实用户手势处理「用户接管/贴底/加载更早历史」，再同步滚
  //   scrollTop。
  useEffect(() => {
    const root = transcriptRootRef.current;
    if (!root || !scrollViewport) return;
    const handleTranscriptWheel = (event: WheelEvent) => {
      if (event.defaultPrevented || event.ctrlKey || event.metaKey) return;
      if (event.deltaY === 0) return;
      const target = event.target instanceof Element ? event.target : null;
      // 正文视口内：只有嵌套滚动区（代码块/思考/工具输出等）滚到边界时才接管，
      // 显式把余量滚给外层正文，防止不同内核对链式滚动处理不一致。
      if (target && scrollViewport.contains(target)) {
        let node: Element | null = target;
        let insideNestedScroller = false;
        while (node && node !== scrollViewport) {
          if (node instanceof HTMLElement) {
            const style = getComputedStyle(node);
            if (isVerticalScrollRegion(style.overflowY, node.clientHeight, node.scrollHeight)) {
              if (
                nestedScrollerCanConsumeWheel(
                  style.overflowY,
                  node.scrollTop,
                  node.clientHeight,
                  node.scrollHeight,
                  event.deltaY,
                )
              ) {
                return;
              }
              insideNestedScroller = true;
            }
          }
          node = node.parentElement;
        }
        if (!insideNestedScroller) return;
        const deltaPx = wheelDeltaToPx(event.deltaY, event.deltaMode, scrollViewport.clientHeight);
        if (deltaPx === 0) return;
        event.preventDefault();
        scrollViewport.scrollTop += deltaPx;
        return;
      }
      let node: Element | null = target;
      while (node && node !== root) {
        if (node instanceof HTMLElement) {
          const style = getComputedStyle(node);
          if (
            nestedScrollerCanConsumeWheel(
              style.overflowY,
              node.scrollTop,
              node.clientHeight,
              node.scrollHeight,
              event.deltaY,
            )
          ) {
            return;
          }
        }
        node = node.parentElement;
      }
      // 鼠标在画布卡片内：滚到顶/底也不把滚轮链给正文（同时阻止链式滚动）。
      if (target?.closest("[data-subagent-canvas]")) {
        event.preventDefault();
        return;
      }
      const deltaPx = wheelDeltaToPx(event.deltaY, event.deltaMode, scrollViewport.clientHeight);
      if (deltaPx === 0) return;
      event.preventDefault();
      scrollViewport.dispatchEvent(
        new WheelEvent("wheel", {
          deltaX: event.deltaX,
          deltaY: event.deltaY,
          deltaMode: event.deltaMode,
          bubbles: false,
          cancelable: true,
        }),
      );
      scrollViewport.scrollTop += deltaPx;
    };
    root.addEventListener("wheel", handleTranscriptWheel, { passive: false });
    return () => root.removeEventListener("wheel", handleTranscriptWheel);
  }, [scrollViewport]);

  // Earlier-history paging lives in TranscriptList next to the virtualizer:
  // a prepended page is anchored by the virtualizer's origin (the row under
  // the viewport keeps its position with no scrollTop write from here), and
  // the "near the top" trigger has to read the virtualizer's settled offset
  // rather than the parked DOM scrollTop.

  // 楼层导航：从时间线派生用户消息楼层；当前楼层由 TranscriptList 上报。
  // 不在此处按 conversationId 重置——TranscriptList 按会话重挂载后其挂载
  // effect 会先于本组件的 effect 执行并上报新会话锚点，这里再置 null 会把
  // 刚上报的值清掉且被子组件的去重永久抑制。行 key 含 segmentId，跨会话
  // 不会误匹配，等待子组件上报即可。
  const floors = useMemo(() => buildFloorEntries(historyItems), [historyItems]);
  const [activeFloorKey, setActiveFloorKey] = useState<string | null>(null);
  const transcriptNavRef = useRef<TranscriptNavHandle | null>(null);
  const saveReadingPositionRef = useRef<(() => void) | null>(null);
  const handleFloorJump = useCallback(
    (rowKey: string) => {
      // 粘底跟随激活时程序化滚动会被立即拽回底部——先按「跳入历史」语义解除
      // 跟随，再执行跳转。
      scrollFollowHandle.breakFollow();
      transcriptNavRef.current?.scrollToRowKey(rowKey);
    },
    [scrollFollowHandle],
  );

  // Run-scoped state reaches row action bars through this store instead of
  // row props, so settled rows stay memo-stable across run start/settle.
  const rowInteractionStore = useRowInteractionStore({
    isSending,
    branchPendingMessageId: branchPendingMessageId ?? null,
  });

  // Large conversations stay behind the loading overlay until their first
  // layout settles. Ordinary conversations paint immediately instead of
  // paying a second loading-state transition after history is already ready.
  const shouldDeferTranscriptReveal =
    !isSending && historyItems.length >= DEFER_REVEAL_HISTORY_ITEM_THRESHOLD;
  const [settledConversationId, setSettledConversationId] = useState<string | null>(null);
  const handleFirstLayoutSettled = useCallback(() => {
    setSettledConversationId(conversationId);
  }, [conversationId]);
  const isTranscriptSettling =
    shouldReserveTranscriptBottomSpace &&
    shouldDeferTranscriptReveal &&
    settledConversationId !== conversationId;
  // Loading overlays own the stage while mounted. The width handles suspend
  // behind them (an opaque skeleton leaves nothing to grab, and a focusable
  // separator must not hide under a blocking layer) and come back in the very
  // commit the overlay leaves, re-measured against the pane as it is then —
  // no unrelated layout change is needed to wake them (#749).
  const isTranscriptBusy = isHistorySwitching || isTranscriptSettling;

  useLayoutEffect(() => {
    const handle = {
      ...scrollFollowHandle,
      saveReadingPosition: () => saveReadingPositionRef.current?.(),
    };
    followRef.current = handle;
    return () => {
      if (followRef.current === handle) {
        followRef.current = null;
      }
    };
  }, [followRef, scrollFollowHandle]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: conversationId intentionally closes any menu left open by the previous transcript.
  useEffect(() => {
    closeTranscriptContextMenu();
  }, [closeTranscriptContextMenu, conversationId]);

  const handleTranscriptContextMenu = useCallback(
    (event: ReactMouseEvent<HTMLDivElement>) => {
      event.preventDefault();
      const selectedText = resolveTranscriptSelectionText(transcriptRootRef.current);
      if (!selectedText) {
        closeTranscriptContextMenu();
        return;
      }
      setTranscriptContextMenu({
        x: event.clientX,
        y: event.clientY,
        selectedText,
      });
    },
    [closeTranscriptContextMenu],
  );

  const copySelectedTextLabel = locale === "en-US" ? "Copy selected text" : "复制选中文本";
  const jumpToBottomLabel = locale === "en-US" ? "Scroll to bottom" : "回到底部";
  const resizeTranscriptLabel =
    locale === "en-US" ? "Resize conversation content" : "调整对话正文宽度";
  const resetTranscriptWidthLabel =
    locale === "en-US" ? "Double-click to reset" : "双击恢复默认宽度";

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: The transcript surface exposes a pointer context menu; transcript content and menu items retain their own keyboard semantics.
    <div
      ref={transcriptRootRef}
      // `@container`: transcript overlays (FloorNavRail 等) size against the
      // pane, not the viewport — a narrow pane in a wide split window must
      // degrade like a narrow window.
      className="@container relative flex min-h-0 flex-1 flex-col"
      onContextMenu={handleTranscriptContextMenu}
    >
      <div
        ref={setScrollViewport}
        data-scroll-viewport
        className="chat-transcript-scrollbar mx-1.5 min-h-0 flex-1 overflow-y-auto [overflow-anchor:none] [scrollbar-gutter:stable_both-edges]"
      >
        <div
          className={cn(
            // The assistant rows no longer reserve a 40px avatar column, so the
            // transcript column gives that width back instead of widening the
            // reading measure. Keeps assistant text at its original width and
            // aligned with the composer, which is tuned off the same variable.
            "mx-auto w-full max-w-transcript-web px-5 py-4 [overflow-anchor:none]",
            // Empty states center against the scroll viewport (the pane), not
            // the window: a viewport-height min-height overflows half-height
            // panes in vertical splits and shifts the hero content.
            (showNoModelsState || showStartChatState) && "flex min-h-full flex-col",
          )}
        >
          {showNoModelsState || showStartChatState ? (
            <div className="flex flex-1 flex-col items-center justify-center pb-24">
              {/* Keyed per conversation so the hero entrance replays when
                  switching between empty conversations, not just on mount. */}
              <ChatEmptyState
                key={conversationId ?? "empty"}
                variant={showNoModelsState ? "no-models" : "start-chat"}
                onOpenSettings={onOpenSettings}
                onSuggestionSelect={onSuggestionSelect}
              />
            </div>
          ) : null}

          <div className={cn("select-text", isTranscriptSettling && "invisible")}>
            {/* 读者停在历史里（未跟随底部）时，冻结转录里的自动展开/收起，
                免得把他正在看的那一段顶走；回到底部再一次性生效。 */}
            <ReaderDetachedProvider detached={!following}>
              <RowInteractionProvider value={rowInteractionStore}>
                {/* Keyed remount per conversation: per-conversation state
                  (row model, entrance registry, virtualizer measurements)
                  initializes fresh, and row keys can never collide across
                  conversations in the virtualizer's itemSizeCache. */}
                <TranscriptList
                  key={conversationId}
                  conversationId={conversationId}
                  historyItems={historyItems}
                  hasMoreHistory={hasMoreHistory}
                  onLoadEarlierHistory={onLoadEarlierHistory}
                  isHistorySwitching={isHistorySwitching}
                  liveTranscriptStore={liveTranscriptStore}
                  scrollViewport={scrollViewport}
                  layoutWidth={contentWidth}
                  isViewportFollowing={scrollFollowHandle.isFollowing}
                  viewportFollowing={following}
                  onRestoreFollowing={scrollFollowHandle.restoreFollowing}
                  isSending={isSending}
                  isCompactionRunning={isCompactionRunning}
                  showUsage={showUsage}
                  usageContextWindow={usageContextWindow}
                  workspaceRoot={workspaceRoot}
                  onOpenFileLink={onOpenFileLink}
                  gitClient={gitClient}
                  navRef={transcriptNavRef}
                  saveReadingPositionRef={saveReadingPositionRef}
                  onAnchorUserRowChange={setActiveFloorKey}
                  onResendFromEdit={onResendFromEdit}
                  onBranchConversation={onBranchConversation}
                  onFirstLayoutSettled={
                    shouldDeferTranscriptReveal ? handleFirstLayoutSettled : undefined
                  }
                  canvasDockTarget={canvasDockEl}
                />
              </RowInteractionProvider>
            </ReaderDetachedProvider>
          </div>

          <div style={{ height: transcriptBottomReservePx }} />
        </div>
      </div>
      {/* 子代理画布停靠区 + 输入区让位：都在正文滚动视口之外，画布出现时正文
          视口整体缩短，消息滚动/流式增长不再把卡片顶上去再落回来。 */}
      <div ref={setCanvasDockEl} className="mx-1.5 shrink-0 empty:hidden" />
      {hasCanvasDock ? (
        <div aria-hidden="true" className="shrink-0" style={{ height: composerSpacerPx }} />
      ) : null}
      <TranscriptWidthControls
        hostRef={transcriptRootRef}
        width={contentWidth}
        onWidthChange={onContentWidthChange}
        resizeLabel={resizeTranscriptLabel}
        resetLabel={resetTranscriptWidthLabel}
        suspended={isTranscriptBusy}
      />
      {!showNoModelsState && !showStartChatState && !isTranscriptSettling ? (
        <FloorNavRail
          conversationId={conversationId}
          floors={floors}
          activeRowKey={activeFloorKey}
          bottomOffset={`${
            (hasCanvasDock
              ? canvasDockHeight + composerSpacerPx
              : Math.ceil(transcriptBottomReservePx)) + 8
          }px`}
          scrollViewport={scrollViewport}
          onJump={handleFloorJump}
        />
      ) : null}
      {!following ? (
        <button
          type="button"
          aria-label={jumpToBottomLabel}
          title={jumpToBottomLabel}
          onClick={() => scrollFollowHandle.jumpToBottom()}
          className={cn(
            "chat-jump-to-bottom absolute z-10 flex size-8 -translate-x-1/2 items-center justify-center",
            "rounded-full border border-border/55 bg-background/45 text-muted-foreground shadow-[inset_0_var(--spacing-1px)_0_color-mix(in_oklab,_var(--color-white)_45%,_transparent),0_var(--spacing-8px)_var(--spacing-24px)_var(--spacing-minus-14px)_color-mix(in_oklab,_var(--color-black)_35%,_transparent)] backdrop-blur-18px backdrop-saturate-[180%]",
            "transition-colors hover:bg-background/65 hover:text-foreground dark:border-white/[0.12] dark:bg-white/[0.06] dark:shadow-[inset_0_var(--spacing-1px)_0_color-mix(in_oklab,_var(--color-white)_8%,_transparent),0_var(--spacing-8px)_var(--spacing-24px)_var(--spacing-minus-14px)_color-mix(in_oklab,_var(--color-black)_60%,_transparent)] dark:hover:bg-white/[0.11]",
          )}
          // Centered on the composer card (not the pane) and stacked above
          // the task-progress pill / queue panel: the composer layer paints
          // over the transcript, so any overlap would hide the button.
          style={{
            left: `calc(50% + ${Math.round(composerCenterOffsetPx)}px)`,
            bottom: hasCanvasDock
              ? canvasDockHeight + composerSpacerPx + 16
              : Math.ceil(bottomReservePx) + Math.ceil(floatingOverhangPx) + 16,
          }}
        >
          <ChevronDown className="size-4" />
        </button>
      ) : null}
      {typeof document !== "undefined" && transcriptContextMenu ? (
        <ContextMenuPopup
          point={transcriptContextMenu}
          onClose={closeTranscriptContextMenu}
          className="min-w-38"
        >
          {transcriptContextMenu ? (
            <ContextMenuItem
              onClick={() => {
                writeTextToClipboard(transcriptContextMenu.selectedText);
                closeTranscriptContextMenu();
              }}
            >
              <Copy className="size-3.5 shrink-0" />
              <span className="min-w-0 flex-1 truncate">{copySelectedTextLabel}</span>
            </ContextMenuItem>
          ) : null}
        </ContextMenuPopup>
      ) : null}
      {isTranscriptBusy ? <HistorySwitchLoadingOverlay /> : null}
    </div>
  );
});
