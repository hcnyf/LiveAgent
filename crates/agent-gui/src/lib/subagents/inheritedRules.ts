/**
 * 父会话规则下传。
 *
 * 子代理的 system prompt 由 `buildSubagentSystemPrompt` 独立构造：它看不到父会话的
 * system prompt、全局 AGENTS 模板，也看不到工作区规则文件。这意味着一句「把这个检索
 * 任务派给某角色」，实际是把活交给了一个不知道检索路由、停止条件、输出格式的执行者——
 * 只能靠主模型自觉把规范抄进任务描述，抄漏了就没有兜底。
 *
 * 这里把父会话**实际生效**的规则文本（全局模板 + 工作区提示词，与主会话同一个来源）
 * 作为固定段落随 system prompt 下发：主会话不必再复述规则手册，子代理也不会因为一次
 * 转手而丢掉标准。
 *
 * 纯函数：同样输入恒等输出，可用于 system prompt 前缀缓存。
 */

/** 下传上限：正常规则模板在 3–6KB；超过这个量级多半是资料而不是规则。 */
export const MAX_INHERITED_RULES_CHARS = 8_000;

const TRUNCATION_NOTE = "… (rules truncated: the parent's rule text exceeded the handoff budget)";

const PREAMBLE = [
  "Parent rules inherited: the parent conversation runs under the rules below, and they travel with this job.",
  "- They bind how you work: tool choice and order, fallbacks and stopping conditions, output language and format, and anything you must not fabricate or invent.",
  "- They never override this subagent contract: you report to the parent agent rather than the end user, you do not ask the user questions, and you do not delegate further.",
  "- The current task sets the scope. A clause that cannot apply to a one-shot delegated job is simply out of scope; the rest still applies.",
  "",
].join("\n");

export function buildInheritedRulesSection(rules: string | undefined): string {
  const text = (rules ?? "").trim();
  if (!text) return "";
  const body =
    text.length > MAX_INHERITED_RULES_CHARS
      ? `${text.slice(0, MAX_INHERITED_RULES_CHARS).trimEnd()}\n${TRUNCATION_NOTE}`
      : text;
  return `${PREAMBLE}${body}`;
}
