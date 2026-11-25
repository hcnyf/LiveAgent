import { Bot } from "@liveagent/ui/components/IconSet";
import { Markdown } from "@liveagent/ui/components/Markdown";
import { useLocale } from "@liveagent/ui/i18n/index";
import { cn } from "@liveagent/ui/lib/shared/utils";

/**
 * 后台子代理结果卡片。
 *
 * 位置与产物预览/代码块同级（普通内容区），不是用户气泡：这条消息是系统为了续跑
 * 自动生成的，用户并没有说这句话。正文里已经带了「系统回传」的标题与说明。
 */
export function SubagentResultsCard(props: { text: string }) {
  const { t } = useLocale();
  return (
    <div
      className={cn(
        "w-full max-w-full rounded-xl border border-border/60 bg-foreground/[0.02] px-3 py-2",
      )}
      data-subagent-results=""
    >
      <div className="mb-1 flex items-center gap-1.5 text-xs font-medium text-foreground/80">
        <Bot className="size-3.5 shrink-0 text-foreground/50" />
        {t("chat.subagentResultsTitle")}
      </div>
      <Markdown content={props.text} className="font-chat text-sm text-foreground/85" />
    </div>
  );
}
