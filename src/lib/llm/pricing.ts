/**
 * Authoritative LLM price registry for harper_beta.
 *
 * Token prices, provider redirects, and time-based tiers belong here only.
 * Logging code consumes these resolvers and stores the selected pricing source
 * with each record so historical estimates remain explainable.
 */

export type LlmModelPricing = {
  cacheReadUsdPerMtok?: number;
  cacheWriteUsdPerMtok?: number;
  cacheWrite12hUsdPerMtok?: number;
  effectiveModel?: string;
  inputUsdPerMtok: number;
  longContextInputUsdPerMtok?: number;
  longContextCacheReadUsdPerMtok?: number;
  longContextCacheWriteUsdPerMtok?: number;
  longContextCacheWrite12hUsdPerMtok?: number;
  longContextOutputUsdPerMtok?: number;
  longContextThresholdTokens?: number;
  outputUsdPerMtok: number;
  pricingSource: string;
  pricingTier?: string;
};

export type RealtimeModelPricing = {
  audioCachedInputUsdPerMtok: number;
  audioInputUsdPerMtok: number;
  audioOutputUsdPerMtok: number;
  imageCachedInputUsdPerMtok: number;
  imageInputUsdPerMtok: number;
  textCachedInputUsdPerMtok: number;
  textInputUsdPerMtok: number;
  textOutputUsdPerMtok: number;
  pricingSource: string;
};

const STATIC_MODEL_PRICING_USD_PER_MTOK: Record<string, LlmModelPricing> = {
  // https://platform.claude.com/docs/en/models/haiku-5-5/overview
  "claude-haiku-5-5": {
    cacheReadUsdPerMtok: 0.01,
    cacheWriteUsdPerMtok: 0.125,
    inputUsdPerMtok: 0.1,
    longContextCacheReadUsdPerMtok: 0.05,
    longContextCacheWriteUsdPerMtok: 0.625,
    longContextInputUsdPerMtok: 0.5,
    longContextOutputUsdPerMtok: 2.5,
    longContextThresholdTokens: 100_000,
    outputUsdPerMtok: 0.5,
    pricingSource: "anthropic_api_pricing_2026_10",
  },
  "claude-sonnet-5-5": {
    cacheReadUsdPerMtok: 0.1,
    cacheWriteUsdPerMtok: 2.5,
    inputUsdPerMtok: 2,
    outputUsdPerMtok: 10,
    pricingSource: "anthropic_api_pricing_2026_10",
  },
  "claude-sonnet-5": {
    cacheReadUsdPerMtok: 0.2,
    cacheWriteUsdPerMtok: 2.5,
    inputUsdPerMtok: 2,
    outputUsdPerMtok: 10,
    pricingSource: "anthropic_api_pricing_2026_09",
  },
  "gpt-4.1-mini": {
    cacheReadUsdPerMtok: 0.1,
    inputUsdPerMtok: 0.4,
    outputUsdPerMtok: 1.6,
    pricingSource: "openai_api_pricing_2026_09",
  },
  "gpt-5-mini": {
    cacheReadUsdPerMtok: 0.025,
    inputUsdPerMtok: 0.25,
    outputUsdPerMtok: 2,
    pricingSource: "openai_api_pricing_2026_09",
  },
  "gpt-5.6-luna": {
    cacheReadUsdPerMtok: 0.02,
    cacheWriteUsdPerMtok: 0.25,
    inputUsdPerMtok: 0.2,
    outputUsdPerMtok: 1.2,
    pricingSource: "openai_api_pricing_2026_09",
  },
  "gpt-6-luna": {
    cacheReadUsdPerMtok: 0.01,
    cacheWriteUsdPerMtok: 0.125,
    cacheWrite12hUsdPerMtok: 0.25,
    inputUsdPerMtok: 0.1,
    longContextCacheReadUsdPerMtok: 0.02,
    longContextCacheWriteUsdPerMtok: 0.25,
    longContextCacheWrite12hUsdPerMtok: 0.5,
    longContextInputUsdPerMtok: 0.2,
    longContextOutputUsdPerMtok: 0.75,
    longContextThresholdTokens: 272_000,
    outputUsdPerMtok: 0.5,
    pricingSource: "openai_api_pricing_2026_10",
  },
  "gpt-5.6-terra": {
    cacheReadUsdPerMtok: 0.2,
    cacheWriteUsdPerMtok: 2.5,
    inputUsdPerMtok: 2,
    outputUsdPerMtok: 12,
    pricingSource: "openai_api_pricing_2026_09",
  },
  // https://developers.openai.com/api/docs/models/gpt-6-astra (Standard)
  "gpt-6-astra": {
    cacheReadUsdPerMtok: 1,
    cacheWriteUsdPerMtok: 12.5,
    inputUsdPerMtok: 10,
    outputUsdPerMtok: 50,
    longContextThresholdTokens: 272_000,
    longContextInputUsdPerMtok: 20,
    longContextCacheReadUsdPerMtok: 2,
    longContextCacheWriteUsdPerMtok: 25,
    longContextOutputUsdPerMtok: 75,
    pricingSource: "openai_api_pricing_2026_10",
  },
  // https://developers.openai.com/api/docs/models/gpt-6.1-sol (Standard)
  "gpt-6.1-sol": {
    cacheReadUsdPerMtok: 0.1,
    cacheWriteUsdPerMtok: 2.5,
    inputUsdPerMtok: 2,
    outputUsdPerMtok: 10,
    longContextThresholdTokens: 272_000,
    longContextInputUsdPerMtok: 4,
    longContextCacheReadUsdPerMtok: 0.2,
    longContextCacheWriteUsdPerMtok: 5,
    longContextOutputUsdPerMtok: 15,
    pricingSource: "openai_gpt_6_1_sol_pricing_2026_10_09",
  },
  // OpenRouter model list, 2026-12-02. Ultrafast and long-context rates not yet confirmed.
  "gpt-6.2-sol": {
    cacheReadUsdPerMtok: 0.1,
    inputUsdPerMtok: 2,
    outputUsdPerMtok: 10,
    pricingSource: "openrouter_pricing_2026_12_02",
  },
  // https://developers.openai.com/api/docs/pricing?latest-pricing=ultrafast
  "gpt-6.1-sol-ultrafast": {
    effectiveModel: "gpt-6.1-sol",
    pricingTier: "ultrafast",
    cacheReadUsdPerMtok: 0.6,
    cacheWriteUsdPerMtok: 15,
    cacheWrite12hUsdPerMtok: 30,
    inputUsdPerMtok: 12,
    outputUsdPerMtok: 60,
    longContextThresholdTokens: 272_000,
    longContextInputUsdPerMtok: 24,
    longContextCacheReadUsdPerMtok: 1.2,
    longContextCacheWriteUsdPerMtok: 30,
    longContextCacheWrite12hUsdPerMtok: 60,
    longContextOutputUsdPerMtok: 90,
    pricingSource: "openai_api_pricing_2026_11",
  },
  // https://developers.openai.com/api/docs/models/gpt-6.1-terra (Standard)
  "gpt-6.1-terra": {
    cacheReadUsdPerMtok: 0.05,
    cacheWriteUsdPerMtok: 1.25,
    cacheWrite12hUsdPerMtok: 2.5,
    inputUsdPerMtok: 1,
    outputUsdPerMtok: 5,
    longContextThresholdTokens: 272_000,
    longContextInputUsdPerMtok: 2,
    longContextCacheReadUsdPerMtok: 0.1,
    longContextCacheWriteUsdPerMtok: 2.5,
    longContextCacheWrite12hUsdPerMtok: 5,
    longContextOutputUsdPerMtok: 7.5,
    pricingSource: "openai_api_pricing_2026_11",
  },
  "grok-build-0.1": {
    cacheReadUsdPerMtok: 0.2,
    inputUsdPerMtok: 1,
    outputUsdPerMtok: 2,
    pricingSource: "xai_api_pricing_2026_09",
  },
  "grok-4.3": {
    cacheReadUsdPerMtok: 0.2,
    effectiveModel: "grok-4.3",
    inputUsdPerMtok: 1.25,
    outputUsdPerMtok: 2.5,
    pricingSource: "xai_grok_4_3_pricing_2026_09",
  },
  "grok-4-fast-reasoning": {
    cacheReadUsdPerMtok: 0.2,
    effectiveModel: "grok-4.3",
    inputUsdPerMtok: 1.25,
    outputUsdPerMtok: 2.5,
    pricingSource: "xai_retired_slug_redirect_2026_05_15",
  },
  "grok-4-fast-non-reasoning": {
    cacheReadUsdPerMtok: 0.2,
    effectiveModel: "grok-4.3",
    inputUsdPerMtok: 1.25,
    outputUsdPerMtok: 2.5,
    pricingSource: "xai_retired_slug_redirect_2026_05_15",
  },
  // https://openrouter.ai/typesafe/jev-1.13 (Decisions API)
  "typesafe/jev-1.13": {
    inputUsdPerMtok: 0.042,
    outputUsdPerMtok: 0,
    pricingSource: "openrouter_jev_pricing_2026_10_15",
  },
  "deepseek/deepseek-v4-flash-0731": {
    cacheReadUsdPerMtok: 0.013,
    inputUsdPerMtok: 0.05,
    outputUsdPerMtok: 0.16,
    pricingSource: "openrouter_pricing_2026_09_13",
  },
  "deepseek/deepseek-v4.1-flash": {
    cacheReadUsdPerMtok: 0.027,
    inputUsdPerMtok: 0.027,
    outputUsdPerMtok: 0.6,
    pricingSource: "openrouter_pricing_2026_10_02",
  },
  "z-ai/glm-5.3-flash": {
    cacheReadUsdPerMtok: 0.03,
    inputUsdPerMtok: 0.15,
    outputUsdPerMtok: 0.5,
    pricingSource: "openrouter_zai_pricing_2026_10_02",
  },
  "google/gemini-4-hydrogen": {
    cacheReadUsdPerMtok: 0.075,
    inputUsdPerMtok: 1.5,
    outputUsdPerMtok: 7.5,
    pricingSource: "openrouter_pricing_2026_12_02",
  },
  "meta/muse-wonder": {
    cacheReadUsdPerMtok: 0.2,
    inputUsdPerMtok: 4,
    outputUsdPerMtok: 20,
    pricingSource: "openrouter_pricing_2026_12_02",
  },
  "meta/muse-ember-1.1:free": {
    cacheReadUsdPerMtok: 0,
    inputUsdPerMtok: 0,
    outputUsdPerMtok: 0,
    pricingSource: "openrouter_pricing_2026_12_15",
  },
  "meta/muse-spark-1.3": {
    cacheReadUsdPerMtok: 0.15,
    inputUsdPerMtok: 1.25,
    outputUsdPerMtok: 4.25,
    pricingSource: "openrouter_pricing_2026_09_15",
  },
  "xiaomi/mimo-v2.6-pro": {
    cacheReadUsdPerMtok: 0.0036,
    inputUsdPerMtok: 0.435,
    outputUsdPerMtok: 0.87,
    pricingSource: "openrouter_pricing_2026_09_22",
  },
  // OpenRouter model list prices, 2026-12-16. The provider a request is routed to can charge differently.
  // Weekday peak rate; off-peak hours and weekends are half.
  "deepseek/deepseek-v4.1-flash-1214": {
    cacheReadUsdPerMtok: 0.009,
    inputUsdPerMtok: 0.034,
    outputUsdPerMtok: 0.46,
    pricingSource: "openrouter_pricing_2026_12_17",
  },
  "google/gemini-3.8-flash": {
    cacheReadUsdPerMtok: 0.0825,
    inputUsdPerMtok: 0.825,
    outputUsdPerMtok: 4.125,
    pricingSource: "openrouter_pricing_2026_12_16",
  },
  "google/gemini-4-neon": {
    cacheReadUsdPerMtok: 0.15,
    inputUsdPerMtok: 3,
    outputUsdPerMtok: 15,
    pricingSource: "openrouter_pricing_2026_12_16",
  },
  "meta/muse-ember": {
    cacheReadUsdPerMtok: 0.004,
    inputUsdPerMtok: 0.1,
    outputUsdPerMtok: 0.5,
    pricingSource: "openrouter_pricing_2026_12_16",
  },
  "z-ai/glm-5.4": {
    cacheReadUsdPerMtok: 0.26,
    inputUsdPerMtok: 1.4,
    outputUsdPerMtok: 4.4,
    pricingSource: "openrouter_pricing_2026_12_16",
  },
  "moonshotai/kimi-k3.1-pro": {
    cacheReadUsdPerMtok: 0.18,
    inputUsdPerMtok: 0.21,
    outputUsdPerMtok: 8.1,
    pricingSource: "openrouter_pricing_2026_12_16",
  },
  "qwen/qwen4-max": {
    cacheReadUsdPerMtok: 0.07125,
    cacheWriteUsdPerMtok: 1.78125,
    inputUsdPerMtok: 1.425,
    outputUsdPerMtok: 4.275,
    pricingSource: "openrouter_pricing_2026_12_16",
  },
  "openrouter:z-ai/glm-5.3-flash": {
    cacheReadUsdPerMtok: 0.015,
    effectiveModel: "z-ai/glm-5.3-flash",
    inputUsdPerMtok: 0.075,
    outputUsdPerMtok: 0.25,
    pricingSource: "openrouter_pricing_2026_09_01",
  },
};

const REALTIME_MODEL_PRICING_USD_PER_MTOK: Record<
  string,
  RealtimeModelPricing
> = {
  "gpt-realtime-2": {
    audioCachedInputUsdPerMtok: 0.4,
    audioInputUsdPerMtok: 32,
    audioOutputUsdPerMtok: 64,
    imageCachedInputUsdPerMtok: 0.5,
    imageInputUsdPerMtok: 5,
    pricingSource: "openai_realtime_pricing_2026_09",
    textCachedInputUsdPerMtok: 0.4,
    textInputUsdPerMtok: 4,
    textOutputUsdPerMtok: 24,
  },
  "gpt-realtime-2.1": {
    audioCachedInputUsdPerMtok: 0.4,
    audioInputUsdPerMtok: 32,
    audioOutputUsdPerMtok: 64,
    imageCachedInputUsdPerMtok: 0.5,
    imageInputUsdPerMtok: 5,
    pricingSource: "openai_realtime_pricing_2026_09",
    textCachedInputUsdPerMtok: 0.4,
    textInputUsdPerMtok: 4,
    textOutputUsdPerMtok: 24,
  },
  "gpt-realtime-2.1-mini": {
    audioCachedInputUsdPerMtok: 0.3,
    audioInputUsdPerMtok: 10,
    audioOutputUsdPerMtok: 20,
    imageCachedInputUsdPerMtok: 0.08,
    imageInputUsdPerMtok: 0.8,
    pricingSource: "openai_realtime_pricing_2026_09",
    textCachedInputUsdPerMtok: 0.06,
    textInputUsdPerMtok: 0.6,
    textOutputUsdPerMtok: 2.4,
  },
};

export function getLlmModelPricing(
  model: string,
  _options: { at?: Date } = {}
): LlmModelPricing | null {
  const normalized = model.trim().toLowerCase();
  const exact = STATIC_MODEL_PRICING_USD_PER_MTOK[normalized];
  if (exact) return exact;
  const matchedKey = Object.keys(STATIC_MODEL_PRICING_USD_PER_MTOK)
    .sort((a, b) => b.length - a.length)
    .find((key) => normalized.startsWith(key));
  // Ultrafast is billed at its own rate; without an entry for it the standard rate would understate the cost.
  if (matchedKey && normalized.includes("-ultrafast") && !matchedKey.includes("-ultrafast")) return null;
  return matchedKey ? STATIC_MODEL_PRICING_USD_PER_MTOK[matchedKey] : null;
}

export function getRealtimeModelPricing(
  model: string
): RealtimeModelPricing | null {
  const normalized = model.trim().toLowerCase();
  const exact = REALTIME_MODEL_PRICING_USD_PER_MTOK[normalized];
  if (exact) return exact;
  const matchedKey = Object.keys(REALTIME_MODEL_PRICING_USD_PER_MTOK)
    .sort((a, b) => b.length - a.length)
    .find((key) => normalized.startsWith(key));
  return matchedKey ? REALTIME_MODEL_PRICING_USD_PER_MTOK[matchedKey] : null;
}

export const OPENAI_WEB_SEARCH_USD_PER_CALL = 0.01;
