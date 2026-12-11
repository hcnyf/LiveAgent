import { ChevronDown } from "@liveagent/ui/components/IconSet";
import { useLocale } from "@liveagent/ui/i18n/index";
import {
  readWorkTraceDurationMs,
  rememberWorkTraceDurationMs,
} from "@liveagent/ui/lib/chat/workTraceDurations";
import { isDocumentHidden } from "@liveagent/ui/lib/shared/documentVisibility";
import { cn } from "@liveagent/ui/lib/shared/utils";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { LazyCollapse } from "./LazyCollapse";
import { useReaderDetached } from "./TranscriptReadingContext";
import { useAttentionDisclosure } from "./useAttentionDisclosure";

const PIXEL_KEYS = [
  "top-start",
  "top",
  "top-end",
  "start",
  "center",
  "end",
  "bottom-start",
  "bottom",
  "bottom-end",
] as const;

function WorkPixelGrid({ active }: { active: boolean }) {
  return (
    // 3×4px + 2×1.5px = 15px，比下方活动行的 12px 图标列宽：居中溢出到图标列
    // 宽度的盒子里，表头的像素格才和思考/工具图标共用同一条竖中轴。
    <span
      aria-hidden="true"
      className="flex w-3 shrink-0 items-center justify-center"
      data-chat-work-grid=""
    >
      <span className="grid shrink-0 grid-cols-activity-dots gap-1p5px">
        {PIXEL_KEYS.map((key) => (
          <span
            key={key}
            className={cn("size-1 bg-foreground opacity-15", "data-paused:opacity-45")}
            data-paused={active ? undefined : ""}
          />
        ))}
      </span>
    </span>
  );
}

export function formatElapsedTime(elapsedMs: number) {
  const totalSeconds = Math.floor(elapsedMs / 1_000);
  if (totalSeconds < 1) return "";
  const hours = Math.floor(totalSeconds / 3_600);
  const minutes = Math.floor((totalSeconds % 3_600) / 60);
  const seconds = totalSeconds % 60;
  return [hours > 0 ? `${hours}h` : "", minutes > 0 ? `${minutes}m` : "", `${seconds}s`]
    .filter(Boolean)
    .join("");
}

export function AssistantWorkTrace({
  children,
  collapsedTail,
  className,
  durationMs,
  hasDetails,
  attentionRequired = false,
  awaitingDecision = false,
  running,
  startedAtMs,
  trackKey,
  collapseAfterAnswer = false,
}: {
  children: ReactNode;
  /**
   * 当前正在进行的活动区块（运行中的工具组 / 思考中 / 正在流式输出的
   * 进度文本）。仅在「运行中且用户手动折叠了本区块」时渲染在折叠头下方，
   * 这样折叠后外面不至于空无一物；展开时内容本就可见，不再重复。
   */
  collapsedTail?: ReactNode;
  className?: string;
  durationMs?: number;
  hasDetails: boolean;
  attentionRequired?: boolean;
  /**
   * 回合停在用户决策上（提问 / 计划审批 / 工具审批）：进度还在，但没有任何
   * 东西在跑。此时像素格与标题冻结成静态，避免用闪烁把「等你」误报成「在忙」。
   */
  awaitingDecision?: boolean;
  running: boolean;
  /**
   * 回合真实起点（epoch ms，通常是触发本回合的用户消息时间戳）。组件会随
   * 切换会话、虚拟列表回收而卸载重挂；只靠挂载时刻计时会让「处理中」归零。
   * 缺省时退回挂载时刻。
   */
  startedAtMs?: number;
  /**
   * 回合键（宿主的行键）。用来在虚拟化卸载后仍能读回这一轮的**实测**用时；
   * 缺省时落定后退回历史代理 durationMs。
   */
  trackKey?: string;
  /** 回复有总结文案（answer）时：回合结束（流停止）后自动折叠一次。 */
  collapseAfterAnswer?: boolean;
}) {
  const { t } = useLocale();
  const [expanded, setExpanded] = useAttentionDisclosure(attentionRequired, running);

  // 有总结文案时，回合完成（running 变 false）后自动折叠「处理中」区块一次；
  // 之后 disclosure 所有权交还给用户，手动展开/折叠不再被强制收回，
  // 也不会和 attentionRequired（待用户交互的卡片）的强制展开打架。
  const readerDetached = useReaderDetached();

  useEffect(() => {
    // 读者停在历史里时先不折，回到底部再补——否则他正在看的那一段会被抽走。
    if (!running && !attentionRequired && collapseAfterAnswer && !readerDetached) {
      setExpanded(false);
    }
  }, [running, attentionRequired, collapseAfterAnswer, readerDetached, setExpanded]);
  const [elapsedMs, setElapsedMs] = useState(() =>
    running
      ? startedAtMs !== undefined
        ? Math.max(0, Date.now() - startedAtMs)
        : 0
      : (readWorkTraceDurationMs(trackKey) ?? durationMs ?? 0),
  );
  const startedAtRef = useRef<number | null>(running ? (startedAtMs ?? Date.now()) : null);
  const frozenRef = useRef(false);

  useEffect(() => {
    if (running) {
      frozenRef.current = false;
      if (startedAtMs !== undefined) startedAtRef.current = startedAtMs;
      else if (startedAtRef.current === null) startedAtRef.current = Date.now();
      const updateElapsed = () => {
        const startedAt = startedAtRef.current;
        if (startedAt !== null) setElapsedMs(Math.max(0, Date.now() - startedAt));
      };
      updateElapsed();
      // 不可见时停表：work trace 的秒表只服务于"看着它跑"的观感，隐藏窗口里的
      // 每秒重渲染纯属白烧 CPU；重新可见时 effect 重跑，读数立即补上。
      const timer = window.setInterval(() => {
        if (isDocumentHidden()) return;
        updateElapsed();
      }, 1_000);
      return () => window.clearInterval(timer);
    }

    // 落定：冻结一次读数。**实测优先**——`durationMs` 是从消息时间戳推出来的
    // 历史代理（只算到最后一轮开始），单轮思考的回合里它恰好等于思考时长，
    // 光看它会把"已处理"显示成"思考"（见 workTraceDurations 注释）。
    if (frozenRef.current) return;
    frozenRef.current = true;
    const measured =
      startedAtRef.current !== null ? Math.max(0, Date.now() - startedAtRef.current) : undefined;
    if (measured !== undefined) {
      setElapsedMs(measured);
      if (trackKey) rememberWorkTraceDurationMs(trackKey, measured);
      return;
    }
    // 同一轮之前观测过（虚拟化卸载后重挂）：缓存比代理值可信。
    const remembered = readWorkTraceDurationMs(trackKey);
    if (remembered !== undefined) {
      setElapsedMs(remembered);
      return;
    }
    if (durationMs !== undefined) setElapsedMs(Math.max(0, durationMs));
  }, [durationMs, running, startedAtMs, trackKey]);

  const elapsedLabel = formatElapsedTime(elapsedMs);
  const label = `${running ? t("chat.work.running") : t("chat.work.activity")}${
    elapsedLabel ? ` ${elapsedLabel}` : ""
  }`;
  const header = (
    <>
      {running ? <WorkPixelGrid active={!awaitingDecision} /> : null}
      <span className={cn(running && !awaitingDecision ? "shimmer" : "text-foreground/65")}>
        {label}
      </span>
      {hasDetails ? (
        <ChevronDown
          className={cn(
            "size-3 shrink-0 text-foreground/40 opacity-0 transition-[opacity,transform] duration-150",
            "group-hover/work-trace:opacity-100 group-focus-visible/work-trace:opacity-100 motion-reduce:transition-none",
            !expanded && "-rotate-90",
          )}
        />
      ) : null}
      <span aria-hidden="true" className="h-px min-w-8 flex-1 bg-foreground/10" />
    </>
  );

  return (
    <section
      className={cn("my-0 text-foreground/60", className)}
      aria-label={t("chat.work.activity")}
      aria-busy={running && !awaitingDecision}
      data-chat-work-trace=""
    >
      {hasDetails ? (
        <button
          type="button"
          className={cn(
            "group/work-trace flex w-full items-center gap-2 rounded-lg py-1",
            "text-sm font-[450] transition-colors",
            "hover:text-foreground/75 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
          )}
          aria-expanded={expanded}
          onClick={() => setExpanded((current) => !current)}
        >
          {header}
        </button>
      ) : (
        <div className="flex items-center gap-2 py-1 text-sm font-[450]">{header}</div>
      )}

      {hasDetails ? (
        <LazyCollapse className="[contain:layout_paint]" open={expanded}>
          {() => (
            // 行距由本容器统一负责：各行组件不再自带 pb/my，
            // 否则不同行类型会凑出不同的间隙。
            <div className="mt-1 space-y-2 [scrollbar-gutter:stable]">{children}</div>
          )}
        </LazyCollapse>
      ) : null}
      {running && hasDetails && !expanded && collapsedTail ? (
        <div className="mt-1" data-chat-work-collapsed-tail="">
          {collapsedTail}
        </div>
      ) : null}
    </section>
  );
}
