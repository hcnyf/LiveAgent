import type { CustomProvider, SubagentRole } from "@liveagent/ui/lib/settings";
import { createProviderRuntimeConfig } from "../providers/runtime/providerRuntimeConfig";
import type { SubagentRoleRuntime } from "./agentTool";

/**
 * 把角色配置翻成每个角色的模型 runtime。
 *
 * 只处理「不跟随主会话」且供应商/模型都填了的角色：跟随主会话的角色不产生 override，
 * 子代理沿用当前会话的 provider/model/runtime。供应商被删掉或模型为空时跳过（卡片上
 * 会显示原模型名但实际跟随会话——宁可退化也不要在派发时抛错）。
 *
 * 换模型必须连带换 runtime：协议、端点、鉴权都挂在 `ProviderRuntimeConfig` 上，
 * 只换 model 字符串等于拿 A 家的密钥去请求 B 家。
 */
export function buildSubagentRoleRuntimes(
  roles: readonly SubagentRole[] | undefined,
  providers: readonly CustomProvider[] | undefined,
): Map<string, SubagentRoleRuntime> {
  const runtimes = new Map<string, SubagentRoleRuntime>();
  if (!roles || !providers) return runtimes;
  const providersById = new Map(providers.map((provider) => [provider.id, provider]));
  for (const role of roles) {
    if (!role.enabled || role.followSessionModel) continue;
    const providerId = role.providerId.trim();
    const model = role.model.trim();
    if (!providerId || !model) continue;
    const provider = providersById.get(providerId);
    if (!provider) continue;
    runtimes.set(role.id, {
      providerId: provider.type,
      model,
      runtime: createProviderRuntimeConfig(provider, model, undefined),
    });
  }
  return runtimes;
}
