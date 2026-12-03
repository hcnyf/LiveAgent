import type { SubagentRole } from "@liveagent/ui/lib/settings";

/**
 * 角色路由：把「主会话接到的任务」映射到配置里的某个角色。
 *
 * 两条路径：
 * 1. 显式点名（`Agent(role: "大肥鱼")`）——模型自己按 roster 决定，这里只做 id/名字解析；
 * 2. 强项匹配（兜底）——模型没点名时按强项标签给任务打分，唯一最高分才采用。
 *
 * 为什么兜底不做「关键词→角色」的硬映射：强项是用户写的自然语言标签（前端/后端/图像…），
 * 任务描述也是自然语言，子串命中已经够用；真正的语义判断交给主模型（它能看到完整 roster）。
 * 兜底只在模型没给 role 时兜一手，避免"没人接活"退化成主会话自己干。
 */

export type RoleMatch = {
  role: SubagentRole;
  score: number;
  /** 命中的强项标签（或描述关键词），用于在卡片/状态里解释为什么选它。 */
  matchedStrengths: string[];
};

/**
 * 把角色描述拆成可用作匹配信号的短语。
 *
 * 为什么需要第二路信号：强项是用户手填的标签（"网络搜索/搜图"），而任务提示词是自然
 * 语言（"核实双色球开奖时间"），两者常常一个字都不重合，于是"没人接活"。描述里往往
 * 写着更具体的范围（"查询天气、找店、找图"），拆成短语当弱信号能补上这段差距。
 *
 * 只取 2–12 字的片段：太短（"的"）会误命中，太长（整句）几乎不可能被包含。
 */
export function roleDescriptionKeywords(description: string): string[] {
  if (!description.trim()) return [];
  const parts = description
    .split(/[、，,。.；;：:!！?？/|·\s()（）【】[\]"'“”]+/)
    .map((part) => part.trim())
    .filter((part) => part.length >= 2 && part.length <= 12);
  return [...new Set(parts)];
}

/** 按 id 或显示名解析角色（大小写不敏感，只认启用的）。 */
export function resolveRoleRef(
  roles: readonly SubagentRole[] | undefined,
  ref: string | undefined,
): SubagentRole | undefined {
  const key = ref?.trim().toLowerCase() ?? "";
  if (!key) return undefined;
  return (roles ?? []).find(
    (role) => role.enabled && (role.id.toLowerCase() === key || role.name.toLowerCase() === key),
  );
}

/**
 * 按强项给任务打分，返回唯一最高分的角色。
 *
 * 计分：名字被点名 +10；每个命中的强项 +3；每个命中的描述关键词 +1（弱信号）。
 * 并列最高分视为"分不清"，返回 undefined——宁可让主会话自己干，也不要在两个角色之间瞎猜。
 */
export function routeRoleByStrengths(
  roles: readonly SubagentRole[] | undefined,
  prompt: string,
): RoleMatch | undefined {
  const text = prompt.trim().toLowerCase();
  if (!text) return undefined;

  let best: RoleMatch | undefined;
  let tie = false;
  for (const role of roles ?? []) {
    if (!role.enabled) continue;
    let score = 0;
    const matchedStrengths: string[] = [];
    for (const strength of role.strengths) {
      const tag = strength.trim().toLowerCase();
      if (!tag) continue;
      if (text.includes(tag)) {
        score += 3;
        matchedStrengths.push(strength);
      }
    }
    for (const keyword of roleDescriptionKeywords(role.description)) {
      // 强项已经命中过同一个词就不重复计分（描述里常把强项再写一遍）。
      if (matchedStrengths.some((hit) => hit.trim().toLowerCase() === keyword.toLowerCase())) {
        continue;
      }
      if (text.includes(keyword.toLowerCase())) {
        score += 1;
        matchedStrengths.push(keyword);
      }
    }
    const name = role.name.trim().toLowerCase();
    if (name && text.includes(name)) score += 10;
    if (score <= 0) continue;
    if (!best || score > best.score) {
      best = { role, score, matchedStrengths };
      tie = false;
    } else if (score === best.score) {
      tie = true;
    }
  }

  return tie ? undefined : best;
}

/**
 * 角色选择入口：
 * - 显式 role 引用了配置角色 → 用它；
 * - 显式 role 是自由文本 → 不覆盖（尊重模型写的标签）；
 * - 没给 role → 按强项兜底路由。
 */
export function resolveSubagentRole(params: {
  roles: readonly SubagentRole[] | undefined;
  roleRef?: string;
  prompt: string;
}): { role: SubagentRole; match?: RoleMatch } | undefined {
  const explicit = resolveRoleRef(params.roles, params.roleRef);
  if (explicit) return { role: explicit };
  if (params.roleRef?.trim()) return undefined;
  const match = routeRoleByStrengths(params.roles, params.prompt);
  return match ? { role: match.role, match } : undefined;
}
