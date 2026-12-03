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
 * A Career text chat model ID from the env, or Sonnet (medium) when it is unset or not a Career text chat model.
 * The same ID also names the effort: `claude-sonnet-5-5` is medium, `claude-sonnet-5-5-high` is high.
 */
export function careerTextChatModelFromEnv(value: string | undefined): CareerTextChatModelId {
  const configured = value?.trim();
  if (!configured) return CLAUDE_MODEL;
  if (isCareerTextChatModelId(configured)) return configured;
  console.warn("[career-text-chat-model] NEXT_PUBLIC_CAREER_TEXT_CHAT_MODEL is not a Career text chat model ID; using the code default", {
    configured,
    fallback: CLAUDE_MODEL,
  });
  return CLAUDE_MODEL;
}

/**
 * The chat model for everyone whose request cannot pick one, and the team picker's starting value.
 * NEXT_PUBLIC_ so the server and the picker read the same value; Next.js fixes it at build time,
 * so a change in Vercel takes effect from the next deployment.
 */
export const DEFAULT_CAREER_TEXT_CHAT_MODEL: CareerTextChatModelId = careerTextChatModelFromEnv(
  process.env.NEXT_PUBLIC_CAREER_TEXT_CHAT_MODEL
);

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

/** Read only the server-resolved model saved with the original user turn. */
export function readCareerSourceTextChatModel(payload: unknown) {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return undefined;
  const model = (payload as Record<string, unknown>).careerTextChatModel;
  return isCareerTextChatModelId(model) ? resolveCareerTextChatModel(model) : undefined;
}
