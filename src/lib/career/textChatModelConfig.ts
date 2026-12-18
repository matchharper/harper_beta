import {
  ANTHROPIC_CHAT_PRESETS,
  OPENAI_CHAT_PRESETS,
  getAnthropicChatPreset,
  getOpenAIChatPreset,
  CLAUDE_HAIKU_MODEL,
  CLAUDE_MODEL,
  GPT_6_LUNA_MODEL,
  GPT_61_TERRA_MODEL,
  OPENROUTER_CHAT_PRESETS,
  OPENROUTER_DEEPSEEK_V41_FLASH_1214_MODEL,
  OPENROUTER_GEMINI_38_FLASH_MODEL,
  chatApiModel,
  getOpenRouterChatPreset,
} from "@/lib/llm/modelConfig";
import type { ChatCompletionReasoningEffort } from "@/lib/llm/llm";
import type { OpenAIResponsesReasoningEffort } from "@/lib/llm/responsesChatAdapter";
import type { AnthropicEffort } from "./llm";

export const CAREER_TEXT_CHAT_MODEL_IDS = [
  CLAUDE_MODEL,
  ...ANTHROPIC_CHAT_PRESETS.map((preset) => preset.id),
  CLAUDE_HAIKU_MODEL,
  ...OPENROUTER_CHAT_PRESETS.map((preset) => preset.id),
  GPT_6_LUNA_MODEL,
  ...OPENAI_CHAT_PRESETS.map((preset) => preset.id),
  GPT_61_TERRA_MODEL,
] as const;

export type CareerTextChatModelId = (typeof CAREER_TEXT_CHAT_MODEL_IDS)[number];

export const CAREER_TEXT_CHAT_MODEL_HEADER = "x-career-text-chat-model";

/**
 * The chat model for everyone whose request cannot pick one, and the team picker's starting value.
 * Models are chosen here in code, never by environment variables (2026-12-17). The ID also names the
 * effort: `claude-sonnet-5-5` is medium, `claude-sonnet-5-5-high` is high.
 */
export const DEFAULT_CAREER_TEXT_CHAT_MODEL: CareerTextChatModelId = `${OPENROUTER_GEMINI_38_FLASH_MODEL}-low`;

/**
 * The payload fields that record a request's chat model on the person's message. Only a model the team picked
 * (one other than the default) is marked as picked; server events read back only picked models, so a message
 * sent under an older default does not keep that default running after the code changes.
 */
export function careerTextChatModelRecord(model: CareerTextChatModelId) {
  return {
    careerTextChatModel: model,
    ...(model !== DEFAULT_CAREER_TEXT_CHAT_MODEL ? { careerTextChatModelPicked: true } : {}),
  };
}

/**
 * The model a failed call runs on instead. Haiku (scheduled runs, email notices, the nightly memory review)
 * falls back to DeepSeek V4.1 Flash at high, Haiku's effort there, at a price close to Haiku's; every other
 * model to the chat default (2026-12-18, after Haiku's work ran on Gemini while Anthropic credit was out).
 */
export function careerFallbackTextChatModel(primaryModel: string): CareerTextChatModelId {
  return chatApiModel(primaryModel) === CLAUDE_HAIKU_MODEL
    ? OPENROUTER_DEEPSEEK_V41_FLASH_1214_MODEL
    : DEFAULT_CAREER_TEXT_CHAT_MODEL;
}

/** Work Harper hands off to run in the background (delegate, not quick): nobody waits on each step, so medium effort. */
export const CAREER_DELEGATED_TEXT_CHAT_MODEL: CareerTextChatModelId = `${GPT_61_TERRA_MODEL}-medium`;

export function isCareerTextChatModelId(
  value: unknown
): value is CareerTextChatModelId {
  return (
    typeof value === "string" &&
    CAREER_TEXT_CHAT_MODEL_IDS.includes(value as CareerTextChatModelId)
  );
}

export function resolveCareerTextChatModel(value: unknown): {
  anthropicEffort?: AnthropicEffort;
  chatCompletionReasoningEffort?: ChatCompletionReasoningEffort;
  model: CareerTextChatModelId;
  openAIResponsesReasoningEffort?: OpenAIResponsesReasoningEffort;
} {
  const model = isCareerTextChatModelId(value)
    ? value
    : DEFAULT_CAREER_TEXT_CHAT_MODEL;

  const openRouterPreset = getOpenRouterChatPreset(model);
  if (openRouterPreset) {
    return { chatCompletionReasoningEffort: openRouterPreset.effort, model };
  }
  // The plain Sonnet ID keeps the effort each Career call picks (medium for chat, low for re-engagement).
  const anthropicPreset = getAnthropicChatPreset(model);
  if (anthropicPreset && anthropicPreset.id !== anthropicPreset.tierModel) {
    return { anthropicEffort: anthropicPreset.effort, model };
  }
  if (model === GPT_6_LUNA_MODEL) {
    return {
      model,
      openAIResponsesReasoningEffort: "xhigh",
    };
  }
  const preset = getOpenAIChatPreset(model);
  if (preset) return { model, openAIResponsesReasoningEffort: preset.effort };
  if (model === GPT_61_TERRA_MODEL) {
    return {
      model,
      openAIResponsesReasoningEffort: "high",
    };
  }
  return { model };
}

export function resolveCareerTextChatModelForRequest(
  value: unknown,
  canOverride: boolean
) {
  return resolveCareerTextChatModel(
    canOverride && isCareerTextChatModelId(value)
      ? value
      : DEFAULT_CAREER_TEXT_CHAT_MODEL
  );
}

export function careerTextAssistantModelOptions(value: unknown) {
  const { model, ...reasoning } = resolveCareerTextChatModel(value);
  return { primaryModel: model, ...reasoning };
}

/** Whether a message recorded its request's server-resolved choices (model, version, pace, ...). */
export function recordsCareerRequestChoices(payload: unknown) {
  return Boolean(payload && typeof payload === "object" && !Array.isArray(payload) &&
    isCareerTextChatModelId((payload as Record<string, unknown>).careerTextChatModel));
}

/** Read only a model the team picked for the original user turn; any other turn runs on the code default. */
export function readCareerSourceTextChatModel(payload: unknown) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const record = payload as Record<string, unknown>;
  if (record.careerTextChatModelPicked !== true) return undefined;
  return isCareerTextChatModelId(record.careerTextChatModel) ? resolveCareerTextChatModel(record.careerTextChatModel) : undefined;
}
