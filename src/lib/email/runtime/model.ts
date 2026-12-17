import {
  type CareerTextChatModelId,
  isCareerTextChatModelId,
  resolveCareerTextChatModel,
} from "@/lib/career/textChatModelConfig";
import { CLAUDE_HAIKU_MODEL, GPT_61_TERRA_MODEL, OPENROUTER_GEMINI_38_FLASH_MODEL } from "@/lib/llm/modelConfig";
import { isOpsEmailTest } from "./opsTest";
import { asObject, type EmailRow } from "./types";

/** Harper's email replies run on Gemini 3.8 Flash low (2026-12-17; Haiku 5.5 at effort high from 2026-11-27). */
export const EMAIL_ASSISTANT_MODEL: CareerTextChatModelId = `${OPENROUTER_GEMINI_38_FLASH_MODEL}-low`;

export function emailAssistantModel(job?: EmailRow) {
  const override = job && isOpsEmailTest(job)
    ? asObject(asObject(job.metadata).opsEmailTest).model
    : undefined;
  const model = typeof override === "string" && override.trim()
    ? override.trim()
    : EMAIL_ASSISTANT_MODEL;
  // Keep known reasoning defaults, but forward custom IDs to the existing
  // provider router without the Career model selector's default substitution.
  const config = isCareerTextChatModelId(model)
    ? resolveCareerTextChatModel(model)
    : undefined;
  return {
    primaryModel: model,
    // Haiku 5.5's own default effort is medium.
    anthropicEffort: model === CLAUDE_HAIKU_MODEL ? "high" as const : undefined,
    chatCompletionReasoningEffort: config?.chatCompletionReasoningEffort,
    // terra in email ran at medium before the switch; an ops test that picks it keeps that.
    openAIResponsesReasoningEffort: model === GPT_61_TERRA_MODEL
      ? "medium" as const
      : config?.openAIResponsesReasoningEffort,
  };
}

/**
 * Ashley (GTM) runs Harper's chat loop with the model it was tuned on, terra at medium. It was not part of
 * the 2026-11-27 Haiku comparison, so the email switch leaves it as it was.
 */
export function ashleyAssistantModel() {
  return {
    primaryModel: GPT_61_TERRA_MODEL,
    openAIResponsesReasoningEffort: "medium" as const,
  };
}
