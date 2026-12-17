import { getTalentSupabaseAdmin } from "@/lib/talentOnboarding/admin";
import { getLlmUsageContext } from "./usageContext";
import {
  getLlmModelPricing,
  getRealtimeModelPricing,
  type LlmModelPricing,
} from "@/lib/llm/pricing";

type OpenAICompatibleUsage = {
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
  completion_tokens?: number | null;
  cost_in_usd_ticks?: number | null;
  input_token_details?: {
    audio_tokens?: number | null;
    cached_tokens?: number | null;
    cached_tokens_details?: {
      audio_tokens?: number | null;
      image_tokens?: number | null;
      text_tokens?: number | null;
    } | null;
    image_tokens?: number | null;
    text_tokens?: number | null;
  } | null;
  input_tokens_details?: {
    cache_write_tokens?: number | null;
    cached_tokens?: number | null;
  } | null;
  input_tokens?: number | null;
  output_token_details?: {
    audio_tokens?: number | null;
    image_tokens?: number | null;
    text_tokens?: number | null;
  } | null;
  output_tokens?: number | null;
  prompt_tokens_details?: {
    cache_write_tokens?: number | null;
    cached_tokens?: number | null;
  } | null;
  prompt_tokens?: number | null;
  total_tokens?: number | null;
};

type LlmTokenUsage = {
  cacheCreationInputTokens: number | null;
  cacheCreationInputTokensIncludedInInput: boolean;
  cacheReadInputTokens: number | null;
  cacheReadInputTokensIncludedInInput: boolean;
  inputTokens: number | null;
  outputTokens: number | null;
  totalProcessedInputTokens: number | null;
  totalTokens: number | null;
};

type RealtimeTokenUsage = {
  cachedAudioInputTokens: number | null;
  cachedImageInputTokens: number | null;
  cachedInputTokens: number | null;
  cachedTextInputTokens: number | null;
  inputAudioTokens: number | null;
  inputImageTokens: number | null;
  inputTextTokens: number | null;
  inputTokens: number | null;
  outputAudioTokens: number | null;
  outputImageTokens: number | null;
  outputTextTokens: number | null;
  outputTokens: number | null;
  totalTokens: number | null;
  unattributedCachedInputTokens: number;
  unattributedInputTokens: number;
  unattributedOutputTokens: number;
};

const LLM_LOG_TOOL_NAMES = [
  "recommend_job_postings",
  "read_recommended_opportunities",
  "get_internal_roles",
  "internal_role_priority_review",
  "request_internal_role_reconsideration",
  "get_role_context",
  "update_recommended_opportunity_feedback",
  "web_search",
  "open_url",
  "research_company",
  "read_talent_activity_events",
  "update_setting",
  "update_talent_profile",
  "record_internal_fit_reevaluation_information",
  // Harper runtime names for the same work (harper/tools/aliases.ts).
  "read",
  "upsert_opportunities",
  "update_settings",
  "update_profile",
] as const;

const LLM_LOG_SOURCES: readonly string[] = [
  "career/profile_ingestion",
  "career/gmail-career-history",
  "career/chat",
  "career/internal-opportunity-call-request",
  "org/intro-email",
  "org/auto-intro",
  "org/slack-router",
  "contents-engine/outreach-reply-triage",
  // gtm agent: search plans and judging, posting picks, reasons and mails (gtm-agent:<step>).
  "gtm-agent",
  ...LLM_LOG_TOOL_NAMES.map((name) => `career_tool:${name}`),
];

const TOOL_LLM_LOG_NAMES = new Set<string>(LLM_LOG_TOOL_NAMES);

function toNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function resolvePricingForUsage(
  pricing: LlmModelPricing,
  usage: LlmTokenUsage,
  useStandardRates = false
) {
  const shouldUseLongContextPricing =
    !useStandardRates &&
    pricing.longContextThresholdTokens !== undefined &&
    (usage.totalProcessedInputTokens ?? 0) >
      pricing.longContextThresholdTokens;

  return {
    cacheReadUsdPerMtok:
      (shouldUseLongContextPricing
        ? pricing.longContextCacheReadUsdPerMtok
        : undefined) ?? pricing.cacheReadUsdPerMtok ?? pricing.inputUsdPerMtok,
    cacheWriteUsdPerMtok:
      (shouldUseLongContextPricing
        ? pricing.longContextCacheWriteUsdPerMtok
        : undefined) ?? pricing.cacheWriteUsdPerMtok ?? pricing.inputUsdPerMtok,
    inputUsdPerMtok:
      shouldUseLongContextPricing &&
      pricing.longContextInputUsdPerMtok !== undefined
        ? pricing.longContextInputUsdPerMtok
        : pricing.inputUsdPerMtok,
    outputUsdPerMtok:
      shouldUseLongContextPricing &&
      pricing.longContextOutputUsdPerMtok !== undefined
        ? pricing.longContextOutputUsdPerMtok
        : pricing.outputUsdPerMtok,
  };
}

function roundCost(value: number) {
  return Number(value.toFixed(8));
}

export function extractLlmTokenUsage(response: any): LlmTokenUsage {
  const usage = (response?.usage ?? null) as OpenAICompatibleUsage | null;
  const responseInputCacheReadTokens = toNullableNumber(
    usage?.input_tokens_details?.cached_tokens ??
      usage?.input_token_details?.cached_tokens
  );
  const chatInputCacheReadTokens = toNullableNumber(
    usage?.prompt_tokens_details?.cached_tokens
  );
  const nestedCacheReadInputTokens =
    responseInputCacheReadTokens ?? chatInputCacheReadTokens;
  const explicitCacheCreationInputTokens = toNullableNumber(
    usage?.cache_creation_input_tokens
  );
  const nestedCacheCreationInputTokens = toNullableNumber(
    usage?.input_tokens_details?.cache_write_tokens ??
      usage?.prompt_tokens_details?.cache_write_tokens
  );
  const cacheCreationInputTokens =
    explicitCacheCreationInputTokens ?? nestedCacheCreationInputTokens;
  const cacheCreationInputTokensIncludedInInput =
    explicitCacheCreationInputTokens === null &&
    nestedCacheCreationInputTokens !== null;
  const explicitCacheReadInputTokens = toNullableNumber(
    usage?.cache_read_input_tokens
  );
  const cacheReadInputTokens =
    explicitCacheReadInputTokens ?? nestedCacheReadInputTokens;
  const cacheReadInputTokensIncludedInInput =
    explicitCacheReadInputTokens === null &&
    nestedCacheReadInputTokens !== null;
  const inputTokens = toNullableNumber(
    usage?.prompt_tokens ?? usage?.input_tokens
  );
  const outputTokens = toNullableNumber(
    usage?.completion_tokens ?? usage?.output_tokens
  );
  const inputTokensAlreadyIncludeCacheRead =
    cacheReadInputTokensIncludedInInput && inputTokens !== null;
  const totalProcessedInputTokens = toNullableNumber(
    (inputTokens ?? 0) +
      (cacheCreationInputTokensIncludedInInput
        ? 0
        : (cacheCreationInputTokens ?? 0)) +
      (inputTokensAlreadyIncludeCacheRead ? 0 : (cacheReadInputTokens ?? 0))
  );
  const totalTokens = toNullableNumber(
    usage?.total_tokens ??
      (totalProcessedInputTokens !== null && outputTokens !== null
        ? totalProcessedInputTokens + outputTokens
        : null)
  );

  return {
    cacheCreationInputTokens,
    cacheCreationInputTokensIncludedInInput,
    cacheReadInputTokens,
    cacheReadInputTokensIncludedInInput,
    inputTokens,
    outputTokens,
    totalProcessedInputTokens,
    totalTokens,
  };
}

export function estimateLlmUsageCost(
  model: string,
  usage: LlmTokenUsage,
  options: { at?: Date; useStandardRates?: boolean } = {}
) {
  const basePricing = getLlmModelPricing(model, options);
  if (!basePricing) return null;

  const pricing = resolvePricingForUsage(
    basePricing, usage, options.useStandardRates
  );
  const cacheCreationInputTokens = usage.cacheCreationInputTokens ?? 0;
  const cacheReadInputTokens = usage.cacheReadInputTokens ?? 0;
  const inputTokens = usage.inputTokens ?? 0;
  const standardInputTokens = Math.max(
    inputTokens -
      (usage.cacheReadInputTokensIncludedInInput ? cacheReadInputTokens : 0) -
      (usage.cacheCreationInputTokensIncludedInInput
        ? cacheCreationInputTokens
        : 0),
    0
  );
  const outputTokens = usage.outputTokens ?? 0;

  const inputCostUsd =
    (standardInputTokens / 1_000_000) * pricing.inputUsdPerMtok;
  const cacheReadCostUsd =
    (cacheReadInputTokens / 1_000_000) * pricing.cacheReadUsdPerMtok;
  const cacheWriteCostUsd =
    (cacheCreationInputTokens / 1_000_000) * pricing.cacheWriteUsdPerMtok;
  const outputCostUsd = (outputTokens / 1_000_000) * pricing.outputUsdPerMtok;

  return {
    cacheReadCostUsd: roundCost(cacheReadCostUsd),
    cacheReadInputTokens,
    cacheReadUsdPerMtok: pricing.cacheReadUsdPerMtok,
    cacheWriteCostUsd: roundCost(cacheWriteCostUsd),
    cacheWriteInputTokens: cacheCreationInputTokens,
    cacheWriteUsdPerMtok: pricing.cacheWriteUsdPerMtok,
    estimatedCostUsd: roundCost(
      inputCostUsd + cacheReadCostUsd + cacheWriteCostUsd + outputCostUsd
    ),
    inputCostUsd: roundCost(inputCostUsd),
    inputTokens: standardInputTokens,
    inputUsdPerMtok: pricing.inputUsdPerMtok,
    outputCostUsd: roundCost(outputCostUsd),
    outputTokens,
    outputUsdPerMtok: pricing.outputUsdPerMtok,
    pricingModel: model,
    pricingSource: basePricing.pricingSource,
    pricingTier: basePricing.pricingTier ?? null,
  };
}

function numberOrZero(value: number | null | undefined) {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export function extractRealtimeLlmTokenUsage(
  response: any
): RealtimeTokenUsage {
  const usage = (response?.usage ??
    response ??
    null) as OpenAICompatibleUsage | null;
  const inputDetails = usage?.input_token_details ?? null;
  const outputDetails = usage?.output_token_details ?? null;
  const cachedDetails = inputDetails?.cached_tokens_details ?? null;

  const inputTokens = toNullableNumber(usage?.input_tokens);
  const outputTokens = toNullableNumber(usage?.output_tokens);
  const totalTokens = toNullableNumber(usage?.total_tokens);
  const inputTextTokens = toNullableNumber(inputDetails?.text_tokens);
  const inputAudioTokens = toNullableNumber(inputDetails?.audio_tokens);
  const inputImageTokens = toNullableNumber(inputDetails?.image_tokens);
  const cachedInputTokens = toNullableNumber(inputDetails?.cached_tokens);
  const cachedTextInputTokens = toNullableNumber(cachedDetails?.text_tokens);
  const cachedAudioInputTokens = toNullableNumber(cachedDetails?.audio_tokens);
  const cachedImageInputTokens = toNullableNumber(cachedDetails?.image_tokens);
  const outputTextTokens = toNullableNumber(outputDetails?.text_tokens);
  const outputAudioTokens = toNullableNumber(outputDetails?.audio_tokens);
  const outputImageTokens = toNullableNumber(outputDetails?.image_tokens);

  const knownInputTokens =
    numberOrZero(inputTextTokens) +
    numberOrZero(inputAudioTokens) +
    numberOrZero(inputImageTokens);
  const knownCachedInputTokens =
    numberOrZero(cachedTextInputTokens) +
    numberOrZero(cachedAudioInputTokens) +
    numberOrZero(cachedImageInputTokens);
  const knownOutputTokens =
    numberOrZero(outputTextTokens) +
    numberOrZero(outputAudioTokens) +
    numberOrZero(outputImageTokens);

  return {
    cachedAudioInputTokens,
    cachedImageInputTokens,
    cachedInputTokens,
    cachedTextInputTokens,
    inputAudioTokens,
    inputImageTokens,
    inputTextTokens,
    inputTokens,
    outputAudioTokens,
    outputImageTokens,
    outputTextTokens,
    outputTokens,
    totalTokens,
    unattributedCachedInputTokens: Math.max(
      numberOrZero(cachedInputTokens) - knownCachedInputTokens,
      0
    ),
    unattributedInputTokens: Math.max(
      numberOrZero(inputTokens) - knownInputTokens,
      0
    ),
    unattributedOutputTokens: Math.max(
      numberOrZero(outputTokens) - knownOutputTokens,
      0
    ),
  };
}

export function estimateRealtimeLlmUsageCost(
  model: string,
  usage: RealtimeTokenUsage
) {
  const pricing = getRealtimeModelPricing(model);
  if (!pricing) return null;

  const cachedTextInputTokens = numberOrZero(usage.cachedTextInputTokens);
  const cachedAudioInputTokens = numberOrZero(usage.cachedAudioInputTokens);
  const cachedImageInputTokens = numberOrZero(usage.cachedImageInputTokens);
  const uncachedTextInputTokens = Math.max(
    numberOrZero(usage.inputTextTokens) - cachedTextInputTokens,
    0
  );
  const uncachedAudioInputTokens = Math.max(
    numberOrZero(usage.inputAudioTokens) - cachedAudioInputTokens,
    0
  );
  const uncachedImageInputTokens = Math.max(
    numberOrZero(usage.inputImageTokens) - cachedImageInputTokens,
    0
  );

  const textInputCostUsd =
    (uncachedTextInputTokens / 1_000_000) * pricing.textInputUsdPerMtok;
  const audioInputCostUsd =
    (uncachedAudioInputTokens / 1_000_000) * pricing.audioInputUsdPerMtok;
  const imageInputCostUsd =
    (uncachedImageInputTokens / 1_000_000) * pricing.imageInputUsdPerMtok;
  const cachedTextInputCostUsd =
    (cachedTextInputTokens / 1_000_000) * pricing.textCachedInputUsdPerMtok;
  const cachedAudioInputCostUsd =
    (cachedAudioInputTokens / 1_000_000) * pricing.audioCachedInputUsdPerMtok;
  const cachedImageInputCostUsd =
    (cachedImageInputTokens / 1_000_000) * pricing.imageCachedInputUsdPerMtok;
  const unattributedInputCostUsd =
    (usage.unattributedInputTokens / 1_000_000) * pricing.textInputUsdPerMtok;
  const unattributedCachedInputCostUsd =
    (usage.unattributedCachedInputTokens / 1_000_000) *
    pricing.textCachedInputUsdPerMtok;
  const textOutputCostUsd =
    (numberOrZero(usage.outputTextTokens) / 1_000_000) *
    pricing.textOutputUsdPerMtok;
  const audioOutputCostUsd =
    (numberOrZero(usage.outputAudioTokens) / 1_000_000) *
    pricing.audioOutputUsdPerMtok;
  const unattributedOutputCostUsd =
    (usage.unattributedOutputTokens / 1_000_000) * pricing.textOutputUsdPerMtok;

  const estimatedCostUsd =
    textInputCostUsd +
    audioInputCostUsd +
    imageInputCostUsd +
    cachedTextInputCostUsd +
    cachedAudioInputCostUsd +
    cachedImageInputCostUsd +
    unattributedInputCostUsd +
    unattributedCachedInputCostUsd +
    textOutputCostUsd +
    audioOutputCostUsd +
    unattributedOutputCostUsd;

  return {
    audioInputCostUsd: roundCost(audioInputCostUsd),
    audioInputTokens: uncachedAudioInputTokens,
    audioInputUsdPerMtok: pricing.audioInputUsdPerMtok,
    audioOutputCostUsd: roundCost(audioOutputCostUsd),
    audioOutputTokens: numberOrZero(usage.outputAudioTokens),
    audioOutputUsdPerMtok: pricing.audioOutputUsdPerMtok,
    cachedAudioInputCostUsd: roundCost(cachedAudioInputCostUsd),
    cachedAudioInputTokens,
    cachedAudioInputUsdPerMtok: pricing.audioCachedInputUsdPerMtok,
    cachedImageInputCostUsd: roundCost(cachedImageInputCostUsd),
    cachedImageInputTokens,
    cachedImageInputUsdPerMtok: pricing.imageCachedInputUsdPerMtok,
    cachedTextInputCostUsd: roundCost(cachedTextInputCostUsd),
    cachedTextInputTokens,
    cachedTextInputUsdPerMtok: pricing.textCachedInputUsdPerMtok,
    estimatedCostUsd: roundCost(estimatedCostUsd),
    imageInputCostUsd: roundCost(imageInputCostUsd),
    imageInputTokens: uncachedImageInputTokens,
    imageInputUsdPerMtok: pricing.imageInputUsdPerMtok,
    textInputCostUsd: roundCost(textInputCostUsd),
    textInputTokens: uncachedTextInputTokens,
    textInputUsdPerMtok: pricing.textInputUsdPerMtok,
    textOutputCostUsd: roundCost(textOutputCostUsd),
    textOutputTokens: numberOrZero(usage.outputTextTokens),
    textOutputUsdPerMtok: pricing.textOutputUsdPerMtok,
    pricingSource: pricing.pricingSource,
    unattributedCachedInputCostUsd: roundCost(unattributedCachedInputCostUsd),
    unattributedCachedInputTokens: usage.unattributedCachedInputTokens,
    unattributedInputCostUsd: roundCost(unattributedInputCostUsd),
    unattributedInputTokens: usage.unattributedInputTokens,
    unattributedOutputCostUsd: roundCost(unattributedOutputCostUsd),
    unattributedOutputTokens: usage.unattributedOutputTokens,
  };
}

type LlmUsageLogArgs = {
  durationMs?: number;
  extraEstimatedCostUsd?: number;
  label?: string;
  meta?: Record<string, unknown>;
  model: string;
  providerCostUsd?: number | null;
  response: any;
};

function validProviderCost(value: unknown) {
  const cost = toNullableNumber(value);
  return cost !== null && cost >= 0 ? cost : null;
}

/**
 * OpenRouter bills each response and returns the amount as usage.cost. Its token fields cannot be priced for Gemini
 * with an explicit cache marker: the first call reports the whole prompt as both cache write and cache read
 * (2026-12-17: 20,671 tokens each, billed $0.0024, priced from the tokens $0.0188). On our own key (is_byok false)
 * the amount is what was charged.
 */
function providerCostOf(args: LlmUsageLogArgs) {
  if (args.providerCostUsd !== undefined && args.providerCostUsd !== null) return validProviderCost(args.providerCostUsd);
  const usage = args.response?.usage;
  return usage?.is_byok === false ? validProviderCost(usage.cost) : null;
}

/** A content-free console receipt for one provider request, including unregistered labels. */
export function logLlmUsageToConsole(
  args: LlmUsageLogArgs,
  options: {
    usageScope?: "request" | "agent_turn" | "agent_session";
    sessionId?: string;
    turnId?: string;
  } = {}
) {
  if (getLlmUsageContext()?.previewUsage) return;
  const usage = extractLlmTokenUsage(args.response);
  const model = typeof args.response?.model === "string"
    ? args.response.model : args.model;
  const pricingModel = resolveConfiguredPricingTier(args.model, model, args.response) ?? model;
  const aggregate = Boolean(options.usageScope && options.usageScope !== "request");
  const hasUsage = usage.inputTokens !== null && usage.outputTokens !== null;
  // Agent aggregates do not reveal each call's context size or cache writes.
  const cost = hasUsage
    ? estimateLlmUsageCost(pricingModel, usage, { useStandardRates: aggregate })
    : null;
  const extra =
    typeof args.extraEstimatedCostUsd === "number" &&
    Number.isFinite(args.extraEstimatedCostUsd) ? args.extraEstimatedCostUsd : 0;
  const context = getLlmUsageContext();
  const providerCostUsd = providerCostOf(args);
  console.log("[llm-usage]", JSON.stringify({
    label: args.label ?? "unlabeled",
    model,
    configuredModel: args.model,
    responseId: typeof args.response?.id === "string" ? args.response.id : null,
    requestId: context?.requestId ?? null,
    conversationId: context?.conversationId ?? null,
    sourceMessageId: context?.sourceMessageId ?? null,
    usageScope: options.usageScope ?? "request",
    ...(aggregate
      ? {
          aggregation: "cumulative_snapshot_do_not_sum",
          sessionId: options.sessionId,
          turnId: options.turnId,
          costLimitations: [
            "cache_write_tokens_unavailable", "per_call_context_size_unavailable",
          ],
        }
      : {}),
    ...usage,
    ...(args.durationMs !== undefined ? { durationMs: args.durationMs } : {}),
    costStatus: providerCostUsd !== null ? "provider_reported"
      : !hasUsage ? "usage_unavailable" : !cost ? "unpriced"
        : aggregate ? "estimated_partial" : "estimated",
    estimatedCostUsd: providerCostUsd !== null || cost
      ? Number(((providerCostUsd ?? cost?.estimatedCostUsd ?? 0) + extra).toFixed(8))
      : null,
    extraEstimatedCostUsd: extra,
    costBreakdown: providerCostUsd !== null
      ? { source: "provider_reported", estimatedCostUsd: providerCostUsd }
      : cost,
  }));
}

export function logLlmTokenUsage(args: LlmUsageLogArgs) {
  const previewUsage = getLlmUsageContext()?.previewUsage;
  if (previewUsage) {
    const usage = extractLlmTokenUsage(args.response);
    const model = resolvePricingModel(args.model, args.response);
    const providerCost = providerCostOf(args);
    const hasUsage = usage.inputTokens !== null && usage.outputTokens !== null;
    const cost = hasUsage ? estimateLlmUsageCost(model, usage) : null;
    previewUsage.push({
      model, step: args.label ?? "assistant", durationMs: args.durationMs,
      inputTokens: usage.inputTokens ?? 0, outputTokens: usage.outputTokens ?? 0,
      totalTokens: usage.totalTokens ?? 0, processedInputTokens: usage.totalProcessedInputTokens ?? 0,
      cacheReadInputTokens: usage.cacheReadInputTokens ?? 0,
      cacheCreationInputTokens: usage.cacheCreationInputTokens ?? 0,
      estimatedCostUsd: providerCost ?? cost?.estimatedCostUsd ?? null,
      pricingStatus: providerCost !== null ? "provider_reported" :
        !hasUsage ? "usage_unavailable" : cost ? "estimated" : "unpriced",
    });
    return;
  }
  logLlmUsageToConsole(args);
  if (!args.label) return;

  const usage = extractLlmTokenUsage(args.response);
  const pricingModel = resolvePricingModel(args.model, args.response);
  const hasUsage = usage.inputTokens !== null && usage.outputTokens !== null;
  const cost = hasUsage ? estimateLlmUsageCost(pricingModel, usage) : null;
  const extraEstimatedCostUsd =
    typeof args.extraEstimatedCostUsd === "number" &&
    Number.isFinite(args.extraEstimatedCostUsd)
      ? args.extraEstimatedCostUsd
      : 0;
  const target = resolveLlmLogTarget(args.label);
  if (!target) return;
  const providerCostUsd = providerCostOf(args);
  const costStatus =
    providerCostUsd !== null ? "provider_reported" :
      cost || extraEstimatedCostUsd > 0 ? "estimated" : "unpriced";

  void insertLlmLog({
    costStatus,
    estimatedCostUsd: (providerCostUsd ?? cost?.estimatedCostUsd ?? 0) + extraEstimatedCostUsd,
    meta: {
      ...(args.meta ?? {}),
      ...(extraEstimatedCostUsd > 0 ? { extraEstimatedCostUsd } : {}),
      ...(args.durationMs !== undefined ? { durationMs: args.durationMs } : {}),
      costBreakdown: providerCostUsd !== null
        ? { source: "provider_reported", estimatedCostUsd: providerCostUsd }
        : cost ?? { source: "unpriced" },
      costKind: costStatus,
      costStatus,
      label: args.label,
      pricingModel,
      step: target.step,
      usage,
    },
    model: args.model,
    source: target.source,
  });
}

export function logLlmTokenUsageForToolCalls(args: {
  baseLabel?: string | null;
  model: string;
  response: any;
  step: string;
  toolNames: readonly string[];
}) {
  const toolNames = Array.from(
    new Set(
      args.toolNames
        .map((name) => String(name ?? "").trim())
        .filter((name) => TOOL_LLM_LOG_NAMES.has(name))
    )
  );
  if (toolNames.length === 0) return;

  const usage = extractLlmTokenUsage(args.response);
  const pricingModel = resolvePricingModel(args.model, args.response);
  const cost = estimateLlmUsageCost(pricingModel, usage);
  const costStatus = cost ? "estimated" : "unpriced";
  const attributedEstimatedCostUsd =
    (cost?.estimatedCostUsd ?? 0) / toolNames.length;

  for (const toolName of toolNames) {
    const source = `career_tool:${toolName}`;
    void insertLlmLog({
      costStatus,
      estimatedCostUsd: attributedEstimatedCostUsd,
      meta: {
        attributedEstimatedCostUsd,
        attributionCount: toolNames.length,
        costBreakdown: cost ?? { source: "unpriced" },
        costKind: "attribution",
        costStatus,
        label: `${source}:${args.step}`,
        parentLabel: args.baseLabel ?? null,
        pricingModel,
        step: args.step,
        toolName,
        usage,
      },
      model: args.model,
      source,
    });
  }
}

function resolveConfiguredPricingTier(configuredModel: string, responseModel: string, response: any) {
  const pricing = getLlmModelPricing(configuredModel);
  return pricing?.pricingTier &&
    pricing.effectiveModel === responseModel &&
    pricing.pricingTier === response?.service_tier
    ? configuredModel
    : null;
}

function resolvePricingModel(configuredModel: string, response: any) {
  const responseModel =
    typeof response?.model === "string" ? response.model.trim() : "";
  const configuredTier = resolveConfiguredPricingTier(configuredModel, responseModel, response);
  if (configuredTier) return configuredTier;
  return responseModel && getLlmModelPricing(responseModel)
    ? responseModel
    : configuredModel;
}

export async function insertRealtimeLlmUsageLog(args: {
  meta?: Record<string, unknown>;
  model: string;
  response: any;
}) {
  const usage = extractRealtimeLlmTokenUsage(args.response);
  const estimatedCost = estimateRealtimeLlmUsageCost(args.model, usage);
  const providerCostTicks = toNullableNumber(
    args.response?.usage?.cost_in_usd_ticks
  );
  const providerCostUsd =
    providerCostTicks === null ? null : providerCostTicks / 10_000_000_000;
  const costStatus =
    providerCostUsd !== null
      ? "provider_reported"
      : estimatedCost !== null
        ? "estimated"
        : "unpriced";

  await insertLlmLog({
    costStatus,
    estimatedCostUsd: providerCostUsd ?? estimatedCost?.estimatedCostUsd ?? 0,
    meta: {
      costKind: providerCostUsd !== null ? "provider_reported" : costStatus,
      costStatus,
      label: "career/realtime:response",
      step: "response",
      usage,
      costBreakdown:
        providerCostUsd === null
          ? (estimatedCost ?? { source: "unpriced" })
          : {
              estimatedCostUsd: providerCostUsd,
              providerCostTicks,
              source: "provider_reported",
            },
      ...(args.meta ?? {}),
    },
    model: args.model,
    source: "career/realtime",
  });
}

export async function insertLiveLlmUsageLog(args: {
  audioSeconds?: number | null;
  meta?: Record<string, unknown>;
  model: string;
  response?: any;
  usageKind: "audio" | "delegation";
}) {
  const usage = extractLlmTokenUsage(args.response ?? {});
  const cost =
    args.usageKind === "delegation"
      ? estimateLlmUsageCost(args.model, usage)
      : null;
  const costStatus = cost ? "estimated" : "unpriced";

  await insertLlmLog({
    costStatus,
    estimatedCostUsd: cost?.estimatedCostUsd ?? 0,
    meta: {
      audioSeconds:
        typeof args.audioSeconds === "number" &&
        Number.isFinite(args.audioSeconds) &&
        args.audioSeconds >= 0
          ? args.audioSeconds
          : null,
      costBreakdown: cost ?? { source: "unpriced" },
      costKind: costStatus,
      costStatus,
      label: `career/live:${args.usageKind}`,
      step: args.usageKind,
      usage,
      usageKind: args.usageKind,
      ...(args.meta ?? {}),
    },
    model: args.model,
    source: "career/live",
  });
}

function resolveLlmLogTarget(label: string) {
  const normalized = label.trim();
  for (const source of LLM_LOG_SOURCES) {
    const prefix = `${source}:`;
    if (normalized.startsWith(prefix)) {
      return {
        source,
        step: normalized.slice(prefix.length) || null,
      };
    }
  }
  return null;
}

async function insertLlmLog(args: {
  costStatus?: "priced" | "estimated" | "provider_reported" | "unpriced";
  estimatedCostUsd: number;
  meta: Record<string, unknown>;
  model: string;
  source: string;
}) {
  try {
    const context = getLlmUsageContext();
    if (context?.previewUsage) return;
    const admin = getTalentSupabaseAdmin() as any;
    const { error } = await admin.from("llm_logs").insert({
      cost_status: args.costStatus ?? "priced",
      estimated_cost_usd: Number.isFinite(args.estimatedCostUsd)
        ? args.estimatedCostUsd
        : 0,
      ...(context?.userId ? { user_id: context.userId } : {}),
      meta: { ...context, ...args.meta },
      model: args.model,
      source: args.source,
    });
    if (error) {
      console.warn("[llm-logs] insert skipped:", error.message);
    }
  } catch (error) {
    console.warn(
      "[llm-logs] insert skipped:",
      error instanceof Error ? error.message : String(error)
    );
  }
}
