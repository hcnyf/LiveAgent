import { useSubagentTranscript } from "@liveagent/adapters/assistantBubble";
import { formatElapsedTime } from "@liveagent/ui/components/chat/AssistantWorkTrace";
import { LazyCollapse } from "@liveagent/ui/components/chat/LazyCollapse";
import { ChevronRight, Loader2, Wrench } from "@liveagent/ui/components/IconSet";
import { Markdown } from "@liveagent/ui/components/Markdown";
import { useLocale } from "@liveagent/ui/i18n/index";
import { safeStringify } from "@liveagent/ui/lib/chat/uiMessages";
import { cn } from "@liveagent/ui/lib/shared/utils";
import type { SubagentDetailTabView } from "@liveagent/ui/lib/subagents/detailTarget";
import type {
  SubagentTranscriptStep,
  SubagentTranscriptTool,
} from "@liveagent/ui/lib/subagents/transcript";
import { useEffect, useState } from "react";

/**
 * 右侧 dock 的「子代理完整会话」（图 2）。
 *
 * 只读：不接审批、不接 composer，只把子代理自己的消息流按步骤摊开。
 * 数据每 1s 轮询（子代理按回合边界落盘），结束后停止。
 */
export function SubagentTranscriptPanel(props: { tab: SubagentDetailTabView }) {
  const { tab } = props;
  const { t } = useLocale();
  // 轮询开关交给数据源：运行结束时它自己停表，面板不必先知道 status。
  const {
    transcript,
    status,
    prompt,
    model,
    rounds,
    toolCalls,
    startedAt,
    durationMs,
    loading,
    error,
  } = useSubagentTranscript({
    key: tab.id,
    parentToolCallId: tab.parentToolCallId,
    agentIndex: tab.agentIndex,
    active: true,
  });
  const running = isActiveStatus(status);
  const now = useNow(running);
  const elapsedMs =
    running && startedAt !== undefined ? Math.max(0, now - startedAt) : (durationMs ?? undefined);
  const elapsed = elapsedMs === undefined ? "" : formatElapsedTime(elapsedMs);
  const steps = transcript?.steps ?? [];
  const usage = transcript?.usage;

  return (
    <div className="flex min-h-0 flex-1 select-text flex-col" data-subagent-transcript={tab.id}>
      <header className="flex shrink-0 flex-col gap-1 border-b border-border/60 px-3 py-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <span className="shrink-0 font-mono text-tiny text-muted-foreground/60">
            #{tab.index}
          </span>
          <span className="min-w-0 truncate text-sm font-medium text-foreground/90">
            {tab.name || t("chat.tool.subagentUnnamed")}
          </span>
          <span
            className={cn(
              "ml-auto flex shrink-0 items-center gap-1 text-tiny",
              status === "failed" ? "text-[hsl(var(--chat-error))]" : "text-muted-foreground/70",
            )}
          >
            {running ? <Loader2 className="size-2.5 animate-spin" /> : null}
            {statusLabel(status, t)}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-tiny text-muted-foreground/65">
          {model ? <span className="truncate">{model}</span> : null}
          <span>{t("chat.tool.subagentToolCalls").replace("{count}", String(toolCalls))}</span>
          {rounds > 0 ? (
            <span>{t("chat.tool.subagentRounds").replace("{count}", String(rounds))}</span>
          ) : null}
          {elapsed ? <span className="tabular-nums">{elapsed}</span> : null}
        </div>
        {prompt ? <TaskPromptBlock text={prompt} /> : null}
        {error ? (
          <div className="break-words text-tiny leading-1p5 text-[hsl(var(--chat-error))]/85">
            {error}
          </div>
        ) : null}
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2">
        {steps.length === 0 ? (
          <div className="py-6 text-center text-tiny text-muted-foreground/60">
            {loading
              ? t("chat.tool.subagentTranscriptLoading")
              : t("chat.tool.subagentTranscriptEmpty")}
          </div>
        ) : (
          <ol className="space-y-3">
            {steps.map((step, index) => (
              <TranscriptStep key={step.key} step={step} index={index} />
            ))}
          </ol>
        )}
      </div>

      <footer className="flex shrink-0 items-center gap-2 border-t border-border/60 px-3 py-1.5 text-tiny text-muted-foreground/60">
        {usage ? (
          <>
            <span className="tabular-nums">↑ {formatTokens(usage.input)}</span>
            <span className="tabular-nums">↓ {formatTokens(usage.output)}</span>
          </>
        ) : (
          <span>{t("chat.tool.subagentTranscriptNoUsage")}</span>
        )}
        <span className="ml-auto tabular-nums">
          {t("chat.tool.subagentToolCalls").replace("{count}", String(toolCalls))}
        </span>
      </footer>
    </div>
  );
}

/**
 * 派发给子代理的任务原文。
 *
 * 默认两行预览：任务常常是一整段甚至多段 prompt（还带 Markdown），全展开会把转录区
 * 挤得只剩一屏；但截断必须可逆，所以提供显式的「展开全文 / 收起」。
 */
function TaskPromptBlock(props: { text: string }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  // 短任务不给展开入口，避免出现点了没变化的按钮。
  const collapsible = props.text.length > 120 || props.text.includes("\n");
  return (
    <div className="rounded-md bg-foreground/[0.03] px-2 py-1">
      <div className="flex items-center gap-1.5">
        <span className="text-tiny font-medium text-foreground/65">
          {t("chat.tool.subagentTask")}
        </span>
        {collapsible ? (
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((current) => !current)}
            className={cn(
              "ml-auto flex cursor-pointer items-center gap-0.5 rounded px-1 py-0.5",
              "text-tiny text-muted-foreground/60 transition-colors",
              "hover:bg-foreground/[0.06] hover:text-foreground/80",
            )}
          >
            <ChevronRight
              className={cn("size-2.5 transition-transform duration-200", open && "rotate-90")}
            />
            {open ? t("chat.tool.subagentTaskCollapse") : t("chat.tool.subagentTaskExpand")}
          </button>
        ) : null}
      </div>
      <div
        className={cn(
          "mt-0.5 whitespace-pre-wrap break-words text-tiny leading-1p5 text-foreground/70",
          open ? "max-h-64 overflow-y-auto" : "line-clamp-2",
        )}
      >
        {props.text}
      </div>
    </div>
  );
}

function TranscriptStep(props: { step: SubagentTranscriptStep; index: number }) {
  const { step, index } = props;
  return (
    <li className="space-y-1.5">
      <div className="flex items-center gap-1.5 text-tiny text-muted-foreground/50">
        <span className="tabular-nums">#{index + 1}</span>
        <span className="h-px flex-1 bg-border/50" />
      </div>
      {step.thinking ? <ThinkingRow text={step.thinking} /> : null}
      {step.text ? (
        <Markdown content={step.text} className="font-chat text-sm text-foreground/88" />
      ) : null}
      {step.tools.map((tool) => (
        <ToolRow key={tool.id} tool={tool} />
      ))}
    </li>
  );
}

function ThinkingRow(props: { text: string }) {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-1">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          "-mx-1 flex w-fit cursor-pointer select-none items-center gap-1 rounded-lg px-1 py-0.5",
          "text-tiny font-medium text-foreground/70 transition-colors hover:bg-foreground/[0.04]",
        )}
      >
        <ChevronRight
          className={cn("size-2.5 transition-transform duration-200", open && "rotate-90")}
        />
        {t("chat.thinkingProcess")}
      </button>
      <LazyCollapse open={open}>
        {() => (
          <div className="whitespace-pre-wrap border-l border-border/55 pl-3 text-tiny leading-1p5 text-muted-foreground/80">
            {props.text}
          </div>
        )}
      </LazyCollapse>
    </div>
  );
}

function ToolRow(props: { tool: SubagentTranscriptTool }) {
  const { tool } = props;
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const hasDetail = Boolean(tool.result) || tool.args !== undefined;
  return (
    <div
      className={cn(
        "rounded-md border border-border/50 bg-foreground/[0.02] px-2 py-1",
        tool.isError && "border-destructive/40",
      )}
    >
      <button
        type="button"
        aria-expanded={open}
        disabled={!hasDetail}
        onClick={() => setOpen((current) => !current)}
        className={cn(
          "flex w-full items-center gap-1.5 text-left text-tiny",
          hasDetail ? "cursor-pointer" : "cursor-default",
        )}
      >
        <ChevronRight
          className={cn(
            "size-2.5 shrink-0 transition-transform duration-200",
            open && "rotate-90",
            !hasDetail && "opacity-0",
          )}
        />
        <Wrench className="size-3 shrink-0 text-muted-foreground/55" />
        <span
          className={cn(
            "min-w-0 truncate font-mono",
            tool.isError ? "text-[hsl(var(--chat-error))]" : "text-foreground/80",
          )}
        >
          {tool.name}
        </span>
        {tool.result ? (
          <span className="ml-auto shrink-0 text-muted-foreground/50">
            {t("chat.tool.subagentToolResult")}
          </span>
        ) : (
          <span className="ml-auto shrink-0 text-muted-foreground/50">
            {t("chat.tool.subagentToolPending")}
          </span>
        )}
      </button>
      <LazyCollapse open={open}>
        {() => (
          <div className="mt-1 space-y-1 border-l border-border/55 pl-3">
            {tool.args !== undefined ? (
              <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-all text-tiny text-muted-foreground/75">
                {typeof tool.args === "string" ? tool.args : safeStringify(tool.args)}
              </pre>
            ) : null}
            {tool.result ? (
              <pre
                className={cn(
                  "max-h-64 overflow-auto whitespace-pre-wrap break-all text-tiny",
                  tool.isError ? "text-[hsl(var(--chat-error))]/90" : "text-foreground/70",
                )}
              >
                {tool.result}
              </pre>
            ) : null}
          </div>
        )}
      </LazyCollapse>
    </div>
  );
}

function isActiveStatus(status: string) {
  // 只有明确是 running 才转圈；空状态（还没取到/已裁剪）不算执行中。
  return status === "running";
}

function statusLabel(status: string, t: (key: string) => string) {
  switch (status) {
    case "completed":
      return t("chat.tool.subagentStatusCompleted");
    case "failed":
      return t("chat.tool.subagentStatusFailed");
    case "cancelled":
      return t("chat.tool.subagentStatusCancelled");
    case "running":
      return t("chat.tool.subagentStatusRunning");
    default:
      return t("chat.tool.subagentStatusUnknown");
  }
}

function formatTokens(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}K`;
  return String(value);
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}
