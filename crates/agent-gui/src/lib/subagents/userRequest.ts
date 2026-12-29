import type { SubagentRole } from "@liveagent/ui/lib/settings";

/**
 * 宿主侧的「用户原话」提取与角色点名识别。
 *
 * 为什么放在宿主而不是提示词：模型（尤其较弱或经中转截断的模型）经常漏传 role，
 * 或直接忽略了用户点名要哪个角色。宿主拿到本轮用户原话就能确定性地把角色绑定上，
 * 不依赖模型遵守提示词。
 */

/** 从消息 content 里抽出纯文本（string 或 text block 数组）。 */
export function extractMessageText(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const parts: string[] = [];
  for (const block of content) {
    if (!block || typeof block !== "object") continue;
    const record = block as { type?: unknown; text?: unknown };
    if (record.type === "text" && typeof record.text === "string") parts.push(record.text);
  }
  return parts.join("\n");
}

/**
 * 最近一条**真实用户消息**的原文（跳过系统合成的结果回传 / 内部续跑消息）。
 * 只用于识别用户点名的角色，不落库、不进提示词。
 */
export function latestUserRequestFromState(
  state: { segments?: readonly { messages?: readonly unknown[] }[] } | null | undefined,
): string {
  const segments = state?.segments ?? [];
  for (let segmentIndex = segments.length - 1; segmentIndex >= 0; segmentIndex -= 1) {
    const messages = segments[segmentIndex]?.messages ?? [];
    for (let index = messages.length - 1; index >= 0; index -= 1) {
      const message = messages[index] as { role?: unknown; content?: unknown } | undefined;
      if (!message || message.role !== "user") continue;
      const text = extractMessageText(message.content).trim();
      if (!text) continue;
      // 系统回传/内部续跑消息以 [[liveagent:...]] 开头，不是用户原话。
      if (text.startsWith("[[liveagent:")) continue;
      return text;
    }
  }
  return "";
}

/** 用户原话是否点名了这个角色（按名字或 id，大小写不敏感）。 */
export function userRequestMentionsRole(
  userRequest: string | undefined,
  role: Pick<SubagentRole, "id" | "name">,
): boolean {
  const haystack = (userRequest ?? "").trim().toLowerCase();
  if (!haystack) return false;
  const name = (role.name ?? "").trim().toLowerCase();
  if (name.length >= 2 && haystack.includes(name)) return true;
  const id = (role.id ?? "").trim().toLowerCase();
  // id 一般是 UUID，避免把很短的 id 子串误判成点名。
  return id.length >= 8 && haystack.includes(id);
}

/** 用户原话里点名的全部启用角色（去重，保持角色表顺序）。 */
export function rolesNamedInUserRequest(
  userRequest: string | undefined,
  roles: readonly SubagentRole[] | undefined,
): SubagentRole[] {
  const named: SubagentRole[] = [];
  for (const role of roles ?? []) {
    if (!role.enabled) continue;
    if (userRequestMentionsRole(userRequest, role)) named.push(role);
  }
  return named;
}
