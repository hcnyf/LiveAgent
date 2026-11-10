import type { CustomProvider, ProviderModelConfig } from "@liveagent/app/lib/settings";
import {
  findProviderModelConfig,
  GEMINI_IMAGE_ASPECT_RATIOS,
  imageRatioToCodexSize,
  imageTierToCodexQuality,
  imageTierToGeminiSize,
  isAgnesImageEndpoint,
  isImageGenerationProviderId,
  normalizeImageRatio,
  normalizeImageTier,
  type ResolvedImageGenerationParams,
  resolveImageGenerationParams,
} from "@liveagent/app/lib/settings";

/**
 * 一次生图调用的目标：用哪个供应商实例的哪个模型。
 *
 * 生图**没有用户发起的入口**（spec 决策 Q=甲）：模型只能通过工具请求生图，
 * 因此"用哪个供应商"必须有一条确定性规则，而不是弹窗问用户。
 */
export type ImageGenerationTarget = {
  provider: CustomProvider;
  model: string;
  modelConfig: ProviderModelConfig;
};

/** 全部可用目标：生图类别 + 生图协议子集 + 已启用的模型，按设置里的顺序。 */
export function listImageGenerationTargets(
  providers: readonly CustomProvider[] | undefined,
): ImageGenerationTarget[] {
  const targets: ImageGenerationTarget[] = [];
  for (const provider of providers ?? []) {
    if (provider.kind !== "image") continue;
    if (!isImageGenerationProviderId(provider.type)) continue;
    for (const model of provider.activeModels) {
      targets.push({ provider, model, modelConfig: findProviderModelConfig(provider, model) });
    }
  }
  return targets;
}

/**
 * 解析本次调用该用哪个目标。优先级（每一级都要求命中已配置的生图目标）：
 * 1. `model` 参数精确匹配模型 id（多供应商同名模型时取设置顺序里第一个）；
 * 2. `provider` 参数匹配供应商 id 或名称（大小写不敏感）；
 * 3. 第一个可用目标。
 *
 * 都不匹配时返回 `null`——调用方据此给出"没有配置生图供应商"的明确报错，
 * 而不是悄悄换一个供应商去花用户的钱。
 */
export function resolveImageGenerationTarget(
  providers: readonly CustomProvider[] | undefined,
  args?: { provider?: unknown; model?: unknown },
): ImageGenerationTarget | null {
  const targets = listImageGenerationTargets(providers);
  if (targets.length === 0) return null;

  const modelArg = typeof args?.model === "string" ? args.model.trim() : "";
  if (modelArg) {
    const byModel = targets.find((target) => target.model === modelArg);
    if (byModel) return byModel;
  }

  const providerArg = typeof args?.provider === "string" ? args.provider.trim().toLowerCase() : "";
  if (providerArg) {
    const byProvider = targets.find(
      (target) =>
        target.provider.id.toLowerCase() === providerArg ||
        target.provider.name.trim().toLowerCase() === providerArg,
    );
    if (byProvider) return byProvider;
  }

  return targets[0] ?? null;
}

/** 解析后的目标参数：`ratio`/`tier` 只在 Agnes 端点上出现（它的协议字段）。 */
export type ResolvedTargetImageParams = ResolvedImageGenerationParams & {
  ratio?: string;
  tier?: string;
};

/** 参数解析：调用参数 ?? 模型配置默认值 ?? 协议默认值（规则在共享模块里）。
 *
 * 注意：非法取值在这里一律按"未传"处理（对落库配置是正确语义）。**调用参数**的
 * 越界不能靠这里发现——那会静默回落到默认值；调用方必须在原始入参上先校验
 * （见 `lib/tools/imageTools.ts` 的张数校验）。 */
export function resolveTargetImageParams(
  target: ImageGenerationTarget,
  callOverrides?: {
    size?: unknown;
    quality?: unknown;
    ratio?: unknown;
    tier?: unknown;
    count?: unknown;
  },
): ResolvedTargetImageParams {
  const base = resolveImageGenerationParams(
    target.provider.type as Parameters<typeof resolveImageGenerationParams>[0],
    target.modelConfig,
    callOverrides,
    target.provider.baseUrl,
  );
  const ratioArg = normalizeImageRatio(callOverrides?.ratio);
  const tierArg = normalizeImageTier(callOverrides?.tier);

  if (isAgnesImageEndpoint(target.provider.baseUrl)) {
    // Agnes 的 `size`/`ratio` 是两个轴：把写在 size/quality 里的 Agnes 词汇提到显式
    // 字段，适配器就不会把 `size:"2K"` 当成"认不出的精确尺寸"而掉回 1:1。
    return {
      ...base,
      ratio:
        ratioArg ??
        normalizeImageRatio(callOverrides?.size) ??
        normalizeImageRatio(callOverrides?.quality) ??
        normalizeImageRatio(base.size) ??
        normalizeImageRatio(base.quality),
      tier:
        tierArg ??
        normalizeImageTier(callOverrides?.size) ??
        normalizeImageTier(callOverrides?.quality) ??
        normalizeImageTier(base.size) ??
        normalizeImageTier(base.quality),
    };
  }

  // 非 Agnes 协议：`size`/`quality` 是它们自己的字段，把「比例 + 档位」折叠成
  // 该协议真正支持的取值。归一化器对比例是放宽的（Agnes 词汇也放行），所以这里
  // 必须显式折叠，否则 16:9 会被原样发给只认 WxH 的 OpenAI Images。
  let size = base.size;
  let quality = base.quality;
  const sizeAsRatio = normalizeImageRatio(size);
  if (sizeAsRatio) size = foldRatioForProtocol(target.provider.type, sizeAsRatio) ?? size;
  const qualityAsTier = normalizeImageTier(quality);
  if (qualityAsTier) quality = foldTierForProtocol(target.provider.type, qualityAsTier) ?? quality;
  if (ratioArg) size = foldRatioForProtocol(target.provider.type, ratioArg) ?? size;
  if (tierArg) quality = foldTierForProtocol(target.provider.type, tierArg) ?? quality;
  return { ...base, size, quality };
}

function foldRatioForProtocol(providerId: string, ratio: string): string | undefined {
  if (providerId === "codex") return imageRatioToCodexSize(ratio);
  // gemini 的 aspectRatio 就是比例本身；不在表内的值交给归一化器兜底。
  return (GEMINI_IMAGE_ASPECT_RATIOS as readonly string[]).includes(ratio) ? ratio : undefined;
}

function foldTierForProtocol(providerId: string, tier: string): string | undefined {
  if (providerId === "codex") return imageTierToCodexQuality(tier);
  return imageTierToGeminiSize(tier);
}
