import "server-only";
import "@/lib/llm/registerMarkdownText";

import { createChatCompletionWithFallback } from "@/lib/llm/llm";
import { CLAUDE_MODEL, GPT_6_LUNA_MODEL } from "@/lib/llm/modelConfig";
import { logLlmTokenUsage } from "@/lib/llm/usageLogging";
import ADVICE_PROMPT from "./advice-prompt.md";
import { adviceFacts, adviceFromModel, type ModelAdvice } from "./adviceFacts";
import { readLinkedinJobBoard, saveLinkedinJobBoardAdvice } from "./store.server";

/**
 * 링크드인 공고 현황 · TL;DR, written when someone presses 업데이트 하기 (after the numbers are saved). The facts are the
 * saved board's numbers worked out by code (adviceFacts.ts); the model only says what to do about them. A press is rare
 * (a few a day), so the stronger model writes it. The numbers stay saved if this fails, and the TL;DR there was stays.
 */
const ADVICE_SCHEMA = {
  type: "object",
  properties: {
    items: {
      type: "array",
      items: {
        type: "object",
        properties: {
          lead: { type: "string" },
          body: { type: "string" },
          refs: {
            type: "array",
            items: {
              type: "object",
              properties: { id: { type: "string" }, note: { type: "string" } },
              required: ["id", "note"],
              additionalProperties: false,
            },
          },
        },
        required: ["lead", "body", "refs"],
        additionalProperties: false,
      },
    },
  },
  required: ["items"],
  additionalProperties: false,
} as const;

/** Time the model gets: the Ops route runs for at most 300 seconds. */
const ADVICE_TIMEOUT_MS = 240_000;
const LABEL = "gtm/linkedin-board:advice";

function responseText(response: { choices?: Array<{ message?: { content?: unknown } }> } | null | undefined) {
  const raw = response?.choices?.[0]?.message?.content;
  if (typeof raw === "string") return raw;
  return Array.isArray(raw) ? raw.map((part: { text?: unknown }) => String(part?.text ?? "")).join("") : "";
}
function parse(text: string): ModelAdvice {
  const parsed = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")) as unknown;
  if (!parsed || typeof parsed !== "object" || !Array.isArray((parsed as ModelAdvice).items)) {
    throw new Error("TL;DR 응답 모양이 달라요.");
  }
  return parsed as ModelAdvice;
}

export async function writeLinkedinJobBoardAdvice() {
  const doc = await readLinkedinJobBoard();
  if (!doc.projects.length) throw new Error("현황판에 공고가 없어 TL;DR을 쓰지 않았어요.");
  const facts = adviceFacts(doc);
  const { model, response } = await createChatCompletionWithFallback({
    model: CLAUDE_MODEL,
    anthropicOverloadFallbackModel: GPT_6_LUNA_MODEL,
    fallbackModel: GPT_6_LUNA_MODEL,
    openAIResponses: { reasoningEffort: "high" },
    signal: AbortSignal.timeout(ADVICE_TIMEOUT_MS),
    debugLabel: LABEL,
    structuredOutput: { name: "linkedin_board_advice", schema: ADVICE_SCHEMA },
    buildRequest: () => ({
      max_tokens: 8_000,
      messages: [
        { role: "system", content: ADVICE_PROMPT },
        { role: "user", content: facts.text },
      ],
    }),
    validateResponse: (result) => {
      adviceFromModel(parse(responseText(result)), facts.projectIds, new Date().toISOString(), facts.asOf);
    },
  });
  logLlmTokenUsage({ label: LABEL, meta: { task: LABEL }, model, response });
  const advice = adviceFromModel(parse(responseText(response)), facts.projectIds, new Date().toISOString(), facts.asOf);
  await saveLinkedinJobBoardAdvice(advice);
  return { generatedAt: advice.generatedAt, asOf: advice.asOf ?? null, items: advice.items.length, model };
}
