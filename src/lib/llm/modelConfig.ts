export const CLAUDE_MODEL = "claude-sonnet-5-5";

export const CLAUDE_HAIKU_MODEL = "claude-haiku-5-5" as const;

export const GPT_6_LUNA_MODEL = "gpt-6-luna" as const;

export const OPENROUTER_JEV_MODEL = "typesafe/jev-1.13" as const;

export const GPT_61_SOL_MODEL = "gpt-6.1-sol" as const;

// Application selection ID; the Responses adapter sends the base model and tier.
export const GPT_61_SOL_ULTRAFAST_MODEL = "gpt-6.1-sol-ultrafast" as const;

// Keep the original selection IDs for high so saved preferences and turns replay.
export const SOL_CHAT_PRESETS = [GPT_61_SOL_MODEL, GPT_61_SOL_ULTRAFAST_MODEL].flatMap(
  (tierModel) => (["low", "medium", "high"] as const).map((effort) => ({
    id: effort === "high" ? tierModel : `${tierModel}-${effort}` as const,
    tierModel,
    effort,
    label: `GPT-6.1 Sol · ${tierModel === GPT_61_SOL_ULTRAFAST_MODEL ? "ultrafast · " : ""}${effort}`,
  }))
);

export function getSolChatPreset(selection: string) {
  return SOL_CHAT_PRESETS.find((preset) => preset.id === selection);
}

export const GPT_62_SOL_MODEL = "gpt-6.2-sol" as const;

// Application selection ID; the Responses adapter sends gpt-6.2-sol with the ultrafast tier.
export const GPT_62_SOL_ULTRAFAST_MODEL = "gpt-6.2-sol-ultrafast" as const;

/** Ultrafast selection IDs and the model each one runs on the ultrafast service tier. */
export const ULTRAFAST_BASE_MODELS: Record<string, string> = {
  [GPT_61_SOL_ULTRAFAST_MODEL]: GPT_61_SOL_MODEL,
  [GPT_62_SOL_ULTRAFAST_MODEL]: GPT_62_SOL_MODEL,
};

const SOL_62_CHAT_PRESETS = [GPT_62_SOL_MODEL, GPT_62_SOL_ULTRAFAST_MODEL].flatMap(
  (tierModel) => (["low", "medium", "high"] as const).map((effort) => ({
    id: effort === "high" ? tierModel : `${tierModel}-${effort}` as const,
    tierModel,
    effort,
  }))
);

export const GPT_61_TERRA_MODEL = "gpt-6.1-terra" as const;

export const OPENAI_CHAT_PRESETS = [
  ...SOL_CHAT_PRESETS,
  ...SOL_62_CHAT_PRESETS,
  ...[GPT_6_LUNA_MODEL, GPT_61_TERRA_MODEL].flatMap((tierModel) =>
    (["low", "medium", "high", "xhigh"] as const).map((effort) => ({
      id: effort === (tierModel === GPT_6_LUNA_MODEL ? "xhigh" : "high")
        ? tierModel : `${tierModel}-${effort}` as const,
      tierModel,
      effort,
    }))
  ),
];

export function getOpenAIChatPreset(selection: string) {
  return OPENAI_CHAT_PRESETS.find((preset) => preset.id === selection);
}


export const OPENROUTER_DEEPSEEK_V4_1_FLASH_MODEL =
  "deepseek/deepseek-v4.1-flash" as const;
export const OPENROUTER_DEEPSEEK_V41_FLASH_1214_MODEL = "deepseek/deepseek-v4.1-flash-1214" as const;

export const OPENROUTER_GEMINI_38_FLASH_MODEL = "google/gemini-3.8-flash" as const;
export const OPENROUTER_GEMINI_4_HYDROGEN_MODEL = "google/gemini-4-hydrogen" as const;
export const OPENROUTER_GEMINI_4_NEON_MODEL = "google/gemini-4-neon" as const;
export const OPENROUTER_GLM_53_FLASH_MODEL = "z-ai/glm-5.3-flash" as const;
export const OPENROUTER_GLM_54_MODEL = "z-ai/glm-5.4" as const;
export const OPENROUTER_KIMI_K31_PRO_MODEL = "moonshotai/kimi-k3.1-pro" as const;
export const OPENROUTER_QWEN_4_MAX_MODEL = "qwen/qwen4-max" as const;
export const OPENROUTER_MIMO_V26_PRO_MODEL = "xiaomi/mimo-v2.6-pro" as const;
export const OPENROUTER_MUSE_SPARK_13_MODEL = "meta/muse-spark-1.3" as const;
export const OPENROUTER_MUSE_WONDER_MODEL = "meta/muse-wonder" as const;
export const OPENROUTER_MUSE_EMBER_MODEL = "meta/muse-ember" as const;
// OpenRouter serves Muse Ember 1.1 only as the free variant (no paid provider for meta/muse-ember-1.1, 2026-12-15).
export const OPENROUTER_MUSE_EMBER_11_MODEL = "meta/muse-ember-1.1:free" as const;
export const OPENROUTER_ZAI_PROVIDER_SLUG = "z-ai" as const;

type ChatPresetEffort = "low" | "medium" | "high" | "xhigh" | "max";

// The default effort keeps the plain model ID so saved preferences and turns replay.
function chatEffortPresets<M extends string, E extends ChatPresetEffort>(
  tierModel: M,
  efforts: readonly E[],
  defaultEffort: E
) {
  return efforts.map((effort) => ({
    id: (effort === defaultEffort ? tierModel : `${tierModel}-${effort}`) as
      | M
      | `${M}-${E}`,
    tierModel,
    effort,
  }));
}

// Application selection IDs; the chat request sends tierModel and the effort.
export const OPENROUTER_CHAT_PRESETS = [
  ...chatEffortPresets(OPENROUTER_GEMINI_38_FLASH_MODEL, ["low", "medium", "high"] as const, "high"),
  ...chatEffortPresets(OPENROUTER_GLM_53_FLASH_MODEL, ["low", "medium", "high", "xhigh"] as const, "high"),
  ...chatEffortPresets(OPENROUTER_MUSE_SPARK_13_MODEL, ["low", "medium", "high", "xhigh"] as const, "xhigh"),
  ...chatEffortPresets(OPENROUTER_GEMINI_4_HYDROGEN_MODEL, ["low", "medium", "high", "xhigh"] as const, "high"),
  ...chatEffortPresets(OPENROUTER_MUSE_WONDER_MODEL, ["low", "medium", "high", "xhigh"] as const, "xhigh"),
  ...chatEffortPresets(OPENROUTER_MUSE_EMBER_11_MODEL, ["low", "medium", "high", "xhigh"] as const, "xhigh"),
  ...chatEffortPresets(OPENROUTER_MUSE_EMBER_MODEL, ["low", "medium", "high", "xhigh"] as const, "xhigh"),
  ...chatEffortPresets(OPENROUTER_GEMINI_4_NEON_MODEL, ["low", "medium", "high", "xhigh"] as const, "high"),
  // These take only the efforts their OpenRouter model pages list (2026-12-16).
  ...chatEffortPresets(OPENROUTER_DEEPSEEK_V41_FLASH_1214_MODEL, ["low", "high", "max"] as const, "high"),
  ...chatEffortPresets(OPENROUTER_GLM_54_MODEL, ["low", "high", "max"] as const, "high"),
  ...chatEffortPresets(OPENROUTER_KIMI_K31_PRO_MODEL, ["low", "high", "max"] as const, "high"),
  ...chatEffortPresets(OPENROUTER_QWEN_4_MAX_MODEL, ["low", "high", "xhigh"] as const, "high"),
];

export function getOpenRouterChatPreset(selection: string) {
  return OPENROUTER_CHAT_PRESETS.find((preset) => preset.id === selection);
}

// The plain Sonnet ID stands for medium, the effort Career chat sends by default.
export const ANTHROPIC_CHAT_PRESETS = chatEffortPresets(
  CLAUDE_MODEL,
  ["low", "medium", "high", "xhigh", "max"] as const,
  "medium"
);

export function getAnthropicChatPreset(selection: string) {
  return ANTHROPIC_CHAT_PRESETS.find((preset) => preset.id === selection);
}

/** The model name an OpenRouter or Anthropic request takes for a selection ID that may carry an effort. */
export function chatApiModel(selection: string) {
  return (
    getOpenRouterChatPreset(selection)?.tierModel ??
    getAnthropicChatPreset(selection)?.tierModel ??
    selection
  );
}

export function isOpenRouterModel(model: string) {
  const normalized = model
    .trim()
    .toLowerCase()
    .replace(/^openrouter:/, "");
  return normalized.includes("/");
}

export function isOpenRouterGlm53FlashModel(model: string) {
  const normalized = model
    .trim()
    .toLowerCase()
    .replace(/^openrouter:/, "");
  return (
    normalized === OPENROUTER_GLM_53_FLASH_MODEL ||
    normalized.startsWith(`${OPENROUTER_GLM_53_FLASH_MODEL}:`)
  );
}

/**
 * Maximum input tokens per request, from each provider's model page
 * (checked 2026-11-23). OpenAI: developers.openai.com/api/docs/models/<id>
 * ("Maximum input tokens"). Anthropic: platform.claude.com/docs/en/about-claude/
 * models/overview ("Context window"). Models whose provider page states no
 * limit (the OpenRouter GLM and Muse models) are left out instead of guessed.
 */
export const MODEL_MAX_INPUT_TOKENS: Record<string, number> = {
  [GPT_61_TERRA_MODEL]: 922_000,
  [GPT_61_SOL_MODEL]: 922_000,
  [GPT_6_LUNA_MODEL]: 922_000,
  [CLAUDE_MODEL]: 1_000_000,
  [CLAUDE_HAIKU_MODEL]: 1_000_000,
};

/** The documented input limit of a selection ID, or null when unknown. */
export function modelMaxInputTokens(model: string | null | undefined) {
  if (!model) return null;
  const base = getOpenAIChatPreset(model)?.tierModel ?? model;
  const tier = ULTRAFAST_BASE_MODELS[base] ?? base;
  return MODEL_MAX_INPUT_TOKENS[tier] ?? null;
}
