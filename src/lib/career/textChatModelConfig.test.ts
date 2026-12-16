import assert from "node:assert/strict";
import test from "node:test";
import {
  CLAUDE_HAIKU_MODEL,
  CLAUDE_MODEL,
  GPT_6_LUNA_MODEL,
  GPT_61_SOL_MODEL,
  GPT_61_SOL_ULTRAFAST_MODEL,
  OPENROUTER_CHAT_PRESETS,
  OPENROUTER_GEMINI_38_FLASH_MODEL,
  OPENROUTER_GLM_53_FLASH_MODEL,
  OPENROUTER_MUSE_SPARK_13_MODEL,
  chatApiModel,
} from "@/lib/llm/modelConfig";
import { getLlmModelPricing } from "@/lib/llm/pricing";
import {
  DEFAULT_CAREER_TEXT_CHAT_MODEL,
  careerTextChatModelFromEnv,
  isCareerTextChatModelId,
  resolveCareerTextChatModel,
  resolveCareerTextChatModelForRequest,
  readCareerSourceTextChatModel,
} from "./textChatModelConfig";

test("allows only the Career dev-control text chat models", () => {
  assert.equal(isCareerTextChatModelId(DEFAULT_CAREER_TEXT_CHAT_MODEL), true);
  assert.equal(isCareerTextChatModelId(OPENROUTER_GEMINI_38_FLASH_MODEL), true);
  assert.equal(isCareerTextChatModelId(OPENROUTER_GLM_53_FLASH_MODEL), true);
  assert.equal(isCareerTextChatModelId(OPENROUTER_MUSE_SPARK_13_MODEL), true);
  assert.equal(isCareerTextChatModelId(GPT_6_LUNA_MODEL), true);
  assert.equal(isCareerTextChatModelId(GPT_61_SOL_MODEL), true);
  assert.equal(isCareerTextChatModelId(GPT_61_SOL_ULTRAFAST_MODEL), true);
  assert.equal(isCareerTextChatModelId("grok-4.3"), false);
});

test("uses Claude Sonnet medium by default and maps model-specific reasoning effort", () => {
  assert.equal(DEFAULT_CAREER_TEXT_CHAT_MODEL, CLAUDE_MODEL);
  // The plain Sonnet ID leaves effort to each call: medium for chat.
  assert.deepEqual(resolveCareerTextChatModel("unsupported"), { model: CLAUDE_MODEL });
  assert.deepEqual(resolveCareerTextChatModel(OPENROUTER_GEMINI_38_FLASH_MODEL), {
    chatCompletionReasoningEffort: "high",
    model: OPENROUTER_GEMINI_38_FLASH_MODEL,
  });
  assert.deepEqual(resolveCareerTextChatModel(OPENROUTER_GLM_53_FLASH_MODEL), {
    chatCompletionReasoningEffort: "high",
    model: OPENROUTER_GLM_53_FLASH_MODEL,
  });
  assert.deepEqual(resolveCareerTextChatModel(OPENROUTER_MUSE_SPARK_13_MODEL), {
    chatCompletionReasoningEffort: "xhigh",
    model: OPENROUTER_MUSE_SPARK_13_MODEL,
  });
  assert.deepEqual(resolveCareerTextChatModel(GPT_6_LUNA_MODEL), {
    model: GPT_6_LUNA_MODEL,
    openAIResponsesReasoningEffort: "xhigh",
  });
  assert.deepEqual(resolveCareerTextChatModel(GPT_61_SOL_MODEL), {
    model: GPT_61_SOL_MODEL,
    openAIResponsesReasoningEffort: "high",
  });
  assert.deepEqual(resolveCareerTextChatModel(GPT_61_SOL_ULTRAFAST_MODEL), {
    model: GPT_61_SOL_ULTRAFAST_MODEL,
    openAIResponsesReasoningEffort: "high",
  });
});

test("OpenRouter effort selections keep the default as the plain model ID", () => {
  assert.equal(isCareerTextChatModelId(`${OPENROUTER_GEMINI_38_FLASH_MODEL}-low`), true);
  assert.equal(isCareerTextChatModelId(`${OPENROUTER_GEMINI_38_FLASH_MODEL}-xhigh`), false);
  assert.equal(isCareerTextChatModelId(`${OPENROUTER_GLM_53_FLASH_MODEL}-high`), false);
  assert.equal(isCareerTextChatModelId(`${OPENROUTER_MUSE_SPARK_13_MODEL}-xhigh`), false);
  assert.deepEqual(resolveCareerTextChatModel(`${OPENROUTER_GEMINI_38_FLASH_MODEL}-medium`), {
    chatCompletionReasoningEffort: "medium",
    model: `${OPENROUTER_GEMINI_38_FLASH_MODEL}-medium`,
  });
  assert.deepEqual(resolveCareerTextChatModel(`${OPENROUTER_GLM_53_FLASH_MODEL}-xhigh`), {
    chatCompletionReasoningEffort: "xhigh",
    model: `${OPENROUTER_GLM_53_FLASH_MODEL}-xhigh`,
  });
  assert.deepEqual(resolveCareerTextChatModel(`${OPENROUTER_MUSE_SPARK_13_MODEL}-low`), {
    chatCompletionReasoningEffort: "low",
    model: `${OPENROUTER_MUSE_SPARK_13_MODEL}-low`,
  });
  assert.deepEqual(
    readCareerSourceTextChatModel({ careerTextChatModel: `${OPENROUTER_GLM_53_FLASH_MODEL}-low` }),
    resolveCareerTextChatModel(`${OPENROUTER_GLM_53_FLASH_MODEL}-low`)
  );
});

test("Sonnet effort selections carry an explicit effort; the plain ID keeps each call's own default", () => {
  assert.deepEqual(resolveCareerTextChatModel(CLAUDE_MODEL), { model: CLAUDE_MODEL });
  assert.equal(isCareerTextChatModelId(`${CLAUDE_MODEL}-medium`), false);
  for (const effort of ["low", "high", "xhigh", "max"] as const) {
    assert.deepEqual(resolveCareerTextChatModel(`${CLAUDE_MODEL}-${effort}`), {
      anthropicEffort: effort,
      model: `${CLAUDE_MODEL}-${effort}`,
    });
  }
  assert.deepEqual(
    readCareerSourceTextChatModel({ careerTextChatModel: `${CLAUDE_MODEL}-max` }),
    { anthropicEffort: "max", model: `${CLAUDE_MODEL}-max` }
  );
});

test("the newer picker models resolve with their own reasoning efforts", () => {
  assert.deepEqual(resolveCareerTextChatModel("gpt-6.2-sol"), {
    model: "gpt-6.2-sol",
    openAIResponsesReasoningEffort: "high",
  });
  assert.deepEqual(resolveCareerTextChatModel("gpt-6.2-sol-ultrafast-low"), {
    model: "gpt-6.2-sol-ultrafast-low",
    openAIResponsesReasoningEffort: "low",
  });
  assert.deepEqual(resolveCareerTextChatModel("google/gemini-4-hydrogen"), {
    chatCompletionReasoningEffort: "high",
    model: "google/gemini-4-hydrogen",
  });
  assert.deepEqual(resolveCareerTextChatModel("google/gemini-4-hydrogen-xhigh"), {
    chatCompletionReasoningEffort: "xhigh",
    model: "google/gemini-4-hydrogen-xhigh",
  });
  assert.deepEqual(resolveCareerTextChatModel("meta/muse-wonder"), {
    chatCompletionReasoningEffort: "xhigh",
    model: "meta/muse-wonder",
  });
  assert.deepEqual(resolveCareerTextChatModel("meta/muse-ember-1.1:free-high"), {
    chatCompletionReasoningEffort: "high",
    model: "meta/muse-ember-1.1:free-high",
  });
  assert.equal(chatApiModel("meta/muse-ember-1.1:free-high"), "meta/muse-ember-1.1:free");
  // Saved turns on the models the picker replaced still replay.
  assert.equal(isCareerTextChatModelId(GPT_61_SOL_MODEL), true);
  assert.equal(isCareerTextChatModelId(OPENROUTER_MUSE_SPARK_13_MODEL), true);
});

test("every OpenRouter chat model has its own price, not a similarly named model's", () => {
  for (const { tierModel } of OPENROUTER_CHAT_PRESETS) {
    assert.ok(getLlmModelPricing(tierModel), tierModel);
  }
  assert.equal(getLlmModelPricing("deepseek/deepseek-v4.1-flash-1214")?.outputUsdPerMtok, 1.2);
  assert.equal(getLlmModelPricing("meta/muse-ember")?.outputUsdPerMtok, 0.5);
  assert.equal(getLlmModelPricing("meta/muse-ember-1.1:free")?.outputUsdPerMtok, 0);
});

test("ignores a per-request model override without dev-control access", () => {
  for (const model of [CLAUDE_HAIKU_MODEL, OPENROUTER_GLM_53_FLASH_MODEL, GPT_61_SOL_ULTRAFAST_MODEL]) {
    assert.deepEqual(resolveCareerTextChatModelForRequest(model, false), { model: CLAUDE_MODEL });
    assert.equal(resolveCareerTextChatModelForRequest(model, true).model, model);
  }
});

test("continuations restore a server-saved model without inferring missing historical choices", () => {
  assert.deepEqual(readCareerSourceTextChatModel({ careerTextChatModel: GPT_61_SOL_ULTRAFAST_MODEL }), resolveCareerTextChatModel(GPT_61_SOL_ULTRAFAST_MODEL));
  assert.deepEqual(readCareerSourceTextChatModel({ careerTextChatModel: GPT_61_SOL_MODEL }), resolveCareerTextChatModel(GPT_61_SOL_MODEL));
  assert.deepEqual(readCareerSourceTextChatModel({ careerTextChatModel: CLAUDE_HAIKU_MODEL }), { model: CLAUDE_HAIKU_MODEL });
  assert.equal(readCareerSourceTextChatModel({}), undefined);
  assert.equal(readCareerSourceTextChatModel({ careerTextChatModel: "unsupported" }), undefined);
});

test("separate effort selections survive saved turns and become canonical provider requests", async () => {
  const { OPENAI_CHAT_PRESETS, ULTRAFAST_BASE_MODELS } = await import("@/lib/llm/modelConfig");
  const { buildOpenAIResponsesRequest } = await import("@/lib/llm/responsesChatAdapter");
  for (const preset of OPENAI_CHAT_PRESETS) {
    assert.equal(isCareerTextChatModelId(preset.id), true);
    const selected = resolveCareerTextChatModelForRequest(preset.id, true);
    const restored = readCareerSourceTextChatModel({ careerTextChatModel: selected.model });
    assert.deepEqual(restored, selected);
    assert.equal(restored?.openAIResponsesReasoningEffort, preset.effort);
    const request = buildOpenAIResponsesRequest({ model: selected.model,
      reasoningEffort: selected.openAIResponsesReasoningEffort!, requestBody: { messages: [{ role: "user", content: "Hello" }] } });
    assert.equal(request.model, ULTRAFAST_BASE_MODELS[preset.tierModel] ?? preset.tierModel);
    assert.equal(request.reasoning.effort, preset.effort);
    assert.equal(resolveCareerTextChatModelForRequest(preset.id, false).model, DEFAULT_CAREER_TEXT_CHAT_MODEL);
  }
});

test("the env picks the default chat model by its picker ID and falls back to Sonnet medium", () => {
  assert.equal(careerTextChatModelFromEnv(undefined), CLAUDE_MODEL);
  assert.equal(careerTextChatModelFromEnv("  "), CLAUDE_MODEL);
  assert.equal(careerTextChatModelFromEnv(" gpt-6.1-terra "), "gpt-6.1-terra");
  assert.equal(careerTextChatModelFromEnv(`${CLAUDE_MODEL}-high`), `${CLAUDE_MODEL}-high`);
  assert.deepEqual(resolveCareerTextChatModel(careerTextChatModelFromEnv(`${CLAUDE_MODEL}-high`)), {
    anthropicEffort: "high",
    model: `${CLAUDE_MODEL}-high`,
  });
  assert.equal(careerTextChatModelFromEnv("claude-sonnet-medium"), CLAUDE_MODEL);
});
