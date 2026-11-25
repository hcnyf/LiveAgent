import type { SubagentReportDetails } from "@liveagent/ui/lib/subagents/protocol";

const MAX_SUMMARY_CHARS = 1_200;

/**
 * 后台子代理结束后的「续跑消息」正文。
 *
 * 它会作为一条普通用户消息进入会话（可持久化、可回看），所以：
 * - 明确标注这是系统生成的结果回传，不是用户新提的要求；
 * - 只带摘要，不带完整转录（完整内容在右侧 dock 里）；
 * - 告诉主会话「都完成了就直接给最终答复」，避免它再空转一轮。
 */
export function buildSubagentCompletionMessage(params: {
  reports: readonly SubagentReportDetails[];
  cancelled: boolean;
  title: string;
  hint: string;
  cancelledLabel: string;
}): string {
  const lines = params.reports.map((report) => {
    const role = report.role ? ` (${report.role})` : "";
    const status =
      report.status === "completed"
        ? ""
        : ` [${report.status === "cancelled" ? params.cancelledLabel : report.status}]`;
    // 降级说明（例如没有 git 仓库、只读执行）必须跟着结果一起回传，
    // 否则主会话会以为改动已经落地。
    const note = report.statusText?.trim();
    const summary = report.summary.trim();
    const clipped =
      summary.length > MAX_SUMMARY_CHARS ? `${summary.slice(0, MAX_SUMMARY_CHARS)}…` : summary;
    return `- ${report.name}${role}${status}${note ? ` (${note})` : ""}${clipped ? `:\n${clipped}` : ""}`;
  });
  return [params.title, params.hint, "", ...lines].join("\n");
}
